-- International shipping as a cost. Each FedEx/DHL shipment carries its invoice: freight, Planet Express
-- fees, customs in Iraq and anything else. The system spreads it over the packages it carried:
--   * freight, fees and other costs by chargeable weight: max(actual, L x W x H / volumetric divisor)
--     per Planet Express package; inside a package, by the purchase cost of its lines
--   * customs by the value of the goods (purchase cost)
-- A line not yet on a costed shipment gets an estimate from the last three costed shipments
-- (cost per chargeable lb, customs as a share of value), marked as an estimate.
-- Net profit = sale - purchase - US shipping - international cost.

alter table public.crm_order_items add column if not exists length_in numeric(7,2);
alter table public.crm_order_items add column if not exists width_in numeric(7,2);
alter table public.crm_order_items add column if not exists height_in numeric(7,2);

alter table public.crm_intl_shipments add column if not exists freight_usd numeric(12,2);
alter table public.crm_intl_shipments add column if not exists pe_fees_usd numeric(12,2);
alter table public.crm_intl_shipments add column if not exists customs_usd numeric(12,2);
alter table public.crm_intl_shipments add column if not exists other_usd numeric(12,2);
-- what we charged customers per lb when this shipment went out (it changes with carrier prices)
alter table public.crm_intl_shipments add column if not exists charged_rate_per_lb numeric(8,2);
create or replace function public.crm_current_rate_per_lb()
returns numeric language sql stable as $$
  select coalesce((select value::numeric from public.app_settings where key = 'shipping_rate_per_lb'), 10)
$$;
alter table public.crm_intl_shipments alter column charged_rate_per_lb set default public.crm_current_rate_per_lb();

create or replace view public.crm_item_intl_cost with (security_invoker = true) as
with cfg as (
  select coalesce((select value::numeric from public.app_settings where key = 'volumetric_divisor'), 139) as divisor
), lines as (
  select i.id, i.order_id, i.intl_shipment_id as sid,
         upper(coalesce(i.pe_code, i.id::text)) as pkg,
         coalesce(i.cost_line_usd, i.cost_sheet_line_usd) as cost,
         nullif(greatest(coalesce(i.actual_weight_lb, 0),
                         coalesce(i.length_in * i.width_in * i.height_in / c.divisor, 0)), 0) as chg_line,
         i.expected_weight_lb as exp
    from public.crm_order_items i cross join cfg c
   where i.status <> 'cancelled'
), pkgs as (
  -- one Planet Express package can hold several lines: its weight is entered once, on any of them
  select sid, pkg, max(chg_line) as chg, sum(exp) as exp_sum, sum(coalesce(cost, 0)) as pkg_cost, count(*) as n
    from lines group by 1, 2
), pk2 as (
  select pkgs.*, coalesce(chg, exp_sum) as w, chg is null as w_estimated from pkgs
), ship as (
  select s.id as sid, coalesce(s.shipped_at, s.created_at::date) as shipped,
         coalesce(s.freight_usd, 0) + coalesce(s.pe_fees_usd, 0) + coalesce(s.other_usd, 0) as weight_cost,
         coalesce(s.customs_usd, 0) as customs,
         (s.freight_usd is not null or s.pe_fees_usd is not null or s.other_usd is not null or s.customs_usd is not null) as has_cost
    from public.crm_intl_shipments s
), tot as (
  select sid, sum(w) as w_total from pk2 where sid is not null group by 1
), val as (
  select sid, sum(coalesce(cost, 0)) as v_total from lines where sid is not null group by 1
), recent as (
  select avg(x.weight_cost / nullif(t.w_total, 0)) as per_lb,
         avg(x.customs / nullif(v.v_total, 0)) as customs_ratio
    from (select * from ship where has_cost order by shipped desc limit 3) x
    join tot t on t.sid = x.sid
    join val v on v.sid = x.sid
)
select l.id as item_id, l.order_id, l.sid as intl_shipment_id,
       round(case
         when s.has_cost then
           s.weight_cost * p.w / nullif(t.w_total, 0)
             * case when p.pkg_cost > 0 then coalesce(l.cost, 0) / p.pkg_cost else 1.0 / p.n end
           + s.customs * coalesce(l.cost, 0) / nullif(v.v_total, 0)
         else
           r.per_lb * p.w * case when p.pkg_cost > 0 then coalesce(l.cost, 0) / p.pkg_cost else 1.0 / p.n end
           + coalesce(r.customs_ratio, 0) * coalesce(l.cost, 0)
       end, 2) as intl_cost_usd,
       not coalesce(s.has_cost, false) as estimated,
       (p.w is null or p.w_estimated) as weight_estimated,
       round(l.chg_line, 2) as chargeable_lb
  from lines l
  join pk2 p on p.sid is not distinct from l.sid and p.pkg = l.pkg
  left join ship s on s.sid = l.sid
  left join tot t on t.sid = l.sid
  left join val v on v.sid = l.sid
  cross join recent r;
revoke all on public.crm_item_intl_cost from anon;

create or replace view public.crm_order_profit with (security_invoker = true) as
with it as (
  select i.order_id, coalesce(i.store_host, '') as store_host,
         -- a line counts only when both its sale price and its purchase cost are known
         case when i.price is not null then coalesce(i.cost_line_usd, i.cost_sheet_line_usd) end as cost,
         coalesce(i.domestic_usd, i.domestic_sheet_usd) as domestic_usd
    from public.crm_order_items i
   where i.status <> 'cancelled'
), st as (
  select it.order_id, it.store_host,
         sum(it.cost) as store_cost, count(*) as n, count(it.cost) as n_cost,
         sum(it.domestic_usd) as dom_entered, bool_or(it.domestic_usd is not null) as has_dom
    from it group by 1, 2
), st2 as (
  select st.*,
         case
           when st.has_dom then st.dom_entered
           when r.host is not null and r.fee_usd is null and r.free_over_usd is null then 0  -- set by each listing (eBay)
           when coalesce(r.free_over_usd, case when r.host is null then d.free_over_usd end) is not null
                and coalesce(st.store_cost, 0) >= coalesce(r.free_over_usd, d.free_over_usd) then 0
           else coalesce(r.fee_usd, d.fee_usd, 0)
         end as dom,
         not st.has_dom as dom_estimated
    from st
    left join public.store_shipping r on r.host = st.store_host
    left join public.store_shipping d on d.host = '*'
), agg as (
  select order_id, sum(store_cost) as cost_usd, sum(n) as n, sum(n_cost) as n_cost,
         sum(dom) as domestic_usd, sum(dom) filter (where dom_estimated) as domestic_estimated_usd
    from st2 group by 1
)
select o.id as order_id, o.customer_id, o.order_date, o.status,
       coalesce(o.fx_rate, (select usd_rate from public.countries where code = 'IQ')) as fx_rate,
       round(o.total_usd + o.total_iqd / nullif(coalesce(o.fx_rate, (select usd_rate from public.countries where code = 'IQ')), 0), 2) as revenue_usd,
       round(a.cost_usd, 2) as cost_usd,
       round(coalesce(a.domestic_usd, 0), 2) as domestic_usd,
       round(coalesce(a.domestic_estimated_usd, 0), 2) as domestic_estimated_usd,
       coalesce(a.n, 0) - coalesce(a.n_cost, 0) as items_missing_cost,
       case when o.status = 'cancelled' or coalesce(a.n, 0) = 0 or a.n_cost < a.n then null
            else round(o.total_usd + o.total_iqd / nullif(coalesce(o.fx_rate, (select usd_rate from public.countries where code = 'IQ')), 0)
                       - a.cost_usd - coalesce(a.domestic_usd, 0), 2) end as profit_usd,
       round(ic.intl_cost_usd, 2) as intl_cost_usd,
       coalesce(ic.any_estimated, false) as intl_estimated,
       case when o.status = 'cancelled' or coalesce(a.n, 0) = 0 or a.n_cost < a.n or ic.missing > 0 or ic.intl_cost_usd is null then null
            else round(o.total_usd + o.total_iqd / nullif(coalesce(o.fx_rate, (select usd_rate from public.countries where code = 'IQ')), 0)
                       - a.cost_usd - coalesce(a.domestic_usd, 0) - ic.intl_cost_usd, 2) end as net_profit_usd
  from public.crm_orders o
  left join agg a on a.order_id = o.id
  left join (
    select order_id, sum(intl_cost_usd) as intl_cost_usd, bool_or(estimated) as any_estimated,
           count(*) filter (where intl_cost_usd is null) as missing
      from public.crm_item_intl_cost group by 1
  ) ic on ic.order_id = o.id;


create or replace view public.crm_customer_stats with (security_invoker = true) as
select c.id, c.code, c.display_name, c.phone, c.address, c.city, c.channel, c.user_id, c.notes, c.created_at,
       coalesce(s.orders, 0) as orders,
       coalesce(s.cancelled_orders, 0) as cancelled_orders,
       coalesce(s.items, 0) as items,
       coalesce(s.total_usd, 0) as total_usd,
       coalesce(s.total_iqd, 0) as total_iqd,
       s.first_order, s.last_order,
       case when coalesce(s.usd_orders, 0) > 0 then round(s.total_usd / s.usd_orders, 2) end as avg_usd,
       case when coalesce(s.iqd_orders, 0) > 0 then round(s.total_iqd / s.iqd_orders, 0) end as avg_iqd,
       coalesce(s.due_iqd, 0) as due_iqd,
       coalesce(s.due_usd, 0) as due_usd,
       case
         when coalesce(s.orders, 0) = 0 then 'none'
         when s.last_order < current_date - 90 then 'dormant'
         when s.orders >= 5 then 'loyal'
         when s.orders = 1 then 'new'
         else 'active'
       end as segment,
       (c.phone is null) as missing_phone,
       (c.address is null and c.city is null) as missing_address,
       p.profit_usd,
       coalesce(p.orders_missing_cost, 0) as orders_missing_cost,
       p.net_profit_usd
  from public.crm_customers c
  left join (
    select m.customer_id,
           count(*) filter (where m.status <> 'cancelled') as orders,
           count(*) filter (where m.status = 'cancelled') as cancelled_orders,
           sum(m.item_count) filter (where m.status <> 'cancelled') as items,
           sum(m.total_usd) filter (where m.status <> 'cancelled') as total_usd,
           sum(m.total_iqd) filter (where m.status <> 'cancelled') as total_iqd,
           count(*) filter (where m.status <> 'cancelled' and m.total_usd > 0) as usd_orders,
           count(*) filter (where m.status <> 'cancelled' and m.total_iqd > 0) as iqd_orders,
           min(m.order_date) filter (where m.status <> 'cancelled') as first_order,
           max(m.order_date) filter (where m.status <> 'cancelled') as last_order,
           sum(m.due_iqd) as due_iqd,
           sum(m.due_usd) as due_usd
      from public.crm_order_money m
     where m.customer_id is not null
     group by m.customer_id
  ) s on s.customer_id = c.id
  left join (
    select customer_id, sum(profit_usd) as profit_usd,
           count(*) filter (where status <> 'cancelled' and profit_usd is null) as orders_missing_cost,
           sum(net_profit_usd) as net_profit_usd
      from public.crm_order_profit where customer_id is not null group by 1
  ) p on p.customer_id = c.id;

create or replace view public.crm_monthly with (security_invoker = true) as
with firsts as (
  select customer_id, min(order_date) as first_order
    from public.crm_orders where status <> 'cancelled' and customer_id is not null
   group by customer_id
)
select date_trunc('month', o.order_date)::date as month,
       count(*) filter (where o.status <> 'cancelled') as orders,
       count(*) filter (where o.status = 'cancelled') as cancelled,
       count(distinct o.customer_id) filter (where o.status <> 'cancelled') as customers,
       count(distinct o.customer_id) filter (where o.status <> 'cancelled'
         and date_trunc('month', f.first_order) = date_trunc('month', o.order_date)) as new_customers,
       coalesce(sum(o.item_count) filter (where o.status <> 'cancelled'), 0) as items,
       coalesce(sum(o.total_usd) filter (where o.status <> 'cancelled'), 0) as total_usd,
       coalesce(sum(o.total_iqd) filter (where o.status <> 'cancelled'), 0) as total_iqd,
       count(*) filter (where o.status <> 'cancelled' and o.channel = 'facebook') as facebook,
       count(*) filter (where o.status <> 'cancelled' and o.channel = 'whatsapp') as whatsapp,
       coalesce(sum(p.revenue_usd) filter (where p.profit_usd is not null), 0) as revenue_known_usd,
       coalesce(sum(p.profit_usd), 0) as profit_usd,
       coalesce(sum(p.domestic_usd) filter (where p.profit_usd is not null), 0) as domestic_usd,
       count(*) filter (where o.status <> 'cancelled' and p.profit_usd is null) as orders_missing_cost,
       coalesce(sum(p.net_profit_usd), 0) as net_profit_usd,
       count(p.net_profit_usd) as orders_with_net,
       coalesce(sum(p.intl_cost_usd) filter (where not p.intl_estimated), 0) as intl_cost_usd
  from public.crm_orders o
  left join firsts f on f.customer_id = o.customer_id
  left join public.crm_order_profit p on p.order_id = o.id
 where o.order_date is not null
 group by 1;

create or replace view public.crm_intl_shipment_stats with (security_invoker = true) as
select s.id,
       count(i.id) as items,
       count(distinct upper(i.pe_code)) as packages,
       count(distinct o.customer_id) as customers,
       coalesce(sum(i.actual_weight_lb), 0) as actual_weight_lb,
       coalesce(sum(i.expected_weight_lb), 0) as expected_weight_lb,
       round(w.chargeable_lb, 2) as chargeable_lb,
       coalesce(s.freight_usd, 0) + coalesce(s.pe_fees_usd, 0) + coalesce(s.other_usd, 0) + coalesce(s.customs_usd, 0) as cost_usd,
       round((coalesce(s.freight_usd, 0) + coalesce(s.pe_fees_usd, 0) + coalesce(s.other_usd, 0)) / nullif(w.chargeable_lb, 0), 2) as cost_per_lb,
       w.goods_value_usd,
       round(100 * s.customs_usd / nullif(w.goods_value_usd, 0), 1) as customs_pct,
       w.weight_missing
  from public.crm_intl_shipments s
  left join public.crm_order_items i on i.intl_shipment_id = s.id
  left join public.crm_orders o on o.id = i.order_id
  left join lateral (
    select sum(p.w) as chargeable_lb, sum(p.v) as goods_value_usd, count(*) filter (where p.w is null or p.w_est) as weight_missing
      from (
        select max(nullif(greatest(coalesce(x.actual_weight_lb, 0),
                   coalesce(x.length_in * x.width_in * x.height_in / coalesce((select value::numeric from public.app_settings where key = 'volumetric_divisor'), 139), 0)), 0)) as w0,
               sum(x.expected_weight_lb) as e,
               sum(coalesce(x.cost_line_usd, x.cost_sheet_line_usd)) as v
          from public.crm_order_items x
         where x.intl_shipment_id = s.id and x.status <> 'cancelled'
         group by upper(coalesce(x.pe_code, x.id::text))
      ) q
      cross join lateral (select coalesce(q.w0, q.e) as w, q.w0 is null as w_est, q.v) p
  ) w on true
 group by s.id, w.chargeable_lb, w.goods_value_usd, w.weight_missing;
revoke all on public.crm_order_profit, public.crm_customer_stats, public.crm_monthly, public.crm_intl_shipment_stats from anon;
