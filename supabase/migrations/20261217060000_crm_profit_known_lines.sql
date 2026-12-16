-- A line with no sale price in the sheet no longer counts its purchase cost as a loss: the order's
-- profit waits until both the price and the cost of every line are known.

create or replace view public.crm_order_profit with (security_invoker = true) as
with it as (
  select i.order_id, coalesce(i.store_host, '') as store_host,
         -- a line counts only when both its sale price and its purchase cost are known
         case when i.price is not null then coalesce(i.cost_line_usd, i.cost_sheet_line_usd) end as cost,
         i.domestic_usd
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
                       - a.cost_usd - coalesce(a.domestic_usd, 0), 2) end as profit_usd
  from public.crm_orders o
  left join agg a on a.order_id = o.id;
