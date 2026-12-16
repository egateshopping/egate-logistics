-- Packages: US tracking, Planet Express code, expected and actual weight and arrival date per line;
-- US shipping read from the sheet's new column R; international FedEx/DHL shipments with their
-- manifest, which files packages by their Planet Express codes.

alter table public.crm_order_items add column if not exists domestic_sheet_usd numeric(14,2);
alter table public.crm_order_items add column if not exists us_tracking text;
alter table public.crm_order_items add column if not exists pe_code text;
alter table public.crm_order_items add column if not exists expected_weight_lb numeric(8,2);
alter table public.crm_order_items add column if not exists actual_weight_lb numeric(8,2);
alter table public.crm_order_items add column if not exists arrived_at date;
alter table public.crm_order_items add column if not exists intl_shipment_id uuid;

create or replace function public.crm_apply_sheet(p_source text, p_token text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  rec record;
  v_cid uuid;
  k text;
  v_new int := 0;
  v_orders int;
  v_items int;
  v_removed int;
  v_rate numeric := coalesce((select usd_rate from public.countries where code = 'IQ'), 1);
begin
  if not (public.has_role(auth.uid(), 'admin') or public.crm_token_ok(p_token)
          or (auth.uid() is null and session_user in ('postgres', 'supabase_admin'))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform set_config('crm.applying', '1', true);

  drop table if exists _crm_rows;
  create temp table _crm_rows on commit drop as
  with base as (
    select s.sheet_no,
           s.bg,
           nullif(trim(s.cells[2]), '') as date_raw,
           public.crm_clean_name(s.cells[3]) as name_raw,
           nullif(trim(s.cells[4]), '') as phone_raw,
           nullif(trim(s.cells[5]), '') as address_raw,
           nullif(trim(s.cells[6]), '') as app_raw,
           nullif(trim(s.cells[7]), '') as qty_raw,
           nullif(trim(s.cells[8]), '') as price_raw,
           nullif(trim(s.cells[9]), '') as cur_raw,
           nullif(nullif(trim(s.cells[11]), ''), '-') as notes,
           nullif(trim(s.cells[12]), '') as page_name,
           nullif(trim(s.cells[13]), '') as link,
           nullif(trim(s.cells[14]), '') as product_name,
           nullif(trim(s.cells[16]), '') as product_price,
           nullif(trim(s.cells[17]), '') as specs,
           (select string_agg(trim(x), ' | ')
              from unnest(case when p_source = 'alibaba' then s.cells[18:19] else s.cells[19:26] end) x
             where nullif(nullif(trim(x), ''), '-') is not null) as extra_raw,
           case when p_source = 'alibaba' then nullif(trim(s.cells[20]), '') end as vendor_order_no,
           -- column R "US Shipping $": what the store charged to ship this line to our warehouse
           case when p_source = 'orders' then public.crm_amount(s.cells[18]) end as domestic_sheet_usd
      from public.crm_sheet_rows s
     where s.source = p_source
       and exists (select 1 from generate_subscripts(s.cells, 1) i
                    where i > 1 and nullif(trim(s.cells[i]), '') is not null)
  ), heads as (
    select b.*,
           (b.date_raw is not null or b.name_raw is not null) as has_head,
           public.crm_name_key(b.name_raw) as name_key
      from base b
  ), marked as (
    select h.*,
           lag(h.date_raw) over w as prev_date,
           lag(h.name_key) over w as prev_name
      from heads h
     window w as (partition by h.has_head order by h.sheet_no)
  ), starts as (
    select m.*,
           case
             when row_number() over (order by m.sheet_no) = 1 then true
             when not m.has_head then false
             when m.name_key is not null and m.name_key = m.prev_name
                  and m.date_raw is not distinct from m.prev_date then false
             when m.name_key is null and m.date_raw is null then false
             else true
           end as is_start
      from marked m
  ), grouped as (
    select st.*, sum(case when st.is_start then 1 else 0 end) over (order by st.sheet_no) as grp
      from starts st
  )
  select g.*,
         min(g.sheet_no) over (partition by g.grp) as head_no,
         c.price,
         -- the marked currency, unless the amount cannot be in it: $136,000 is dinars, 95 D is dollars
         case
           when c.marked = 'USD' and c.price >= 10000 then 'IQD'
           when c.marked = 'IQD' and c.price > 0 and c.price < 1000 then 'USD'
           when c.marked is not null then c.marked
           when c.price >= 1000 then 'IQD'
           when c.price is not null then 'USD'
         end as currency,
         (c.price is not null and (c.marked is null
            or (c.marked = 'USD' and c.price >= 10000)
            or (c.marked = 'IQD' and c.price > 0 and c.price < 1000))) as currency_guessed,
         c.qty,
         -- Pricing is the price of one piece, so a line costs price x quantity. Two exceptions keep the
         -- written amount as the whole line: the Alibaba tab, which records wholesale orders as totals,
         -- and a large quantity whose per-piece price would be five times the store price or more.
         case
           when c.price is null then null
           when p_source = 'alibaba' or c.qty is null or c.qty <= 1 then c.price
           when c.qty >= 50 then c.price
           when c.qty >= 5 and c.pp > 0 and c.price > 5 * c.pp * case when c.marked = 'IQD' or (c.marked is null and c.price >= 1000) then v_rate else 1 end then c.price
           else c.price * c.qty
         end as line_total,
         case
           when c.price is null or c.qty is null or c.qty <= 1 then 'unit'
           when p_source = 'alibaba' then 'line'
           when c.qty >= 50 then 'line_guessed'
           when c.qty >= 5 and c.pp > 0 and c.price > 5 * c.pp * case when c.marked = 'IQD' or (c.marked is null and c.price >= 1000) then v_rate else 1 end then 'line_guessed'
           else 'unit'
         end as price_basis,
         -- Product Price (column P) is what the store charges; the line cost is that times the quantity,
         -- unless the line was written as a whole and the per-piece reading would cost more than it sold for.
         case
           when c.pp_usd is null or c.pp_usd = 0 then null
           when coalesce(c.qty, 1) <= 1 then c.pp_usd
           when p_source <> 'alibaba' and c.qty < 50 and not (c.qty >= 5 and c.price > 5 * c.pp * case when c.marked = 'IQD' or (c.marked is null and c.price >= 1000) then v_rate else 1 end)
             then c.pp_usd * c.qty
           when c.pp_usd * c.qty <= c.price / case when c.marked = 'IQD' or (c.marked is null and c.price >= 1000) then v_rate else 1 end
             then c.pp_usd * c.qty
           else c.pp_usd
         end as cost_sheet_line_usd,
         public.crm_status_from_bg(g.bg) as status,
         -- short share links count under their store
         regexp_replace(regexp_replace(lower(coalesce(
           -- a link shared through Facebook carries the store address inside it
           substring(g.link from 'l\.facebook\.com/l\.php\?u=https?%3A%2F%2F(?:www\.|m\.|ar\.|smile\.)?([^%&/]+)'),
           substring(g.link from '^https?://(?:www\.|m\.|ar\.|smile\.)?([^/:?#]+)'))),
           '^(a\.co|amzn\.to|amzn\.eu|amzn\.com)$', 'amazon.com'), '^(ebay\.us|ebay\.to)$', 'ebay.com') as host
    from grouped g
    cross join lateral (select public.crm_amount(g.price_raw) as price, public.crm_currency(g.cur_raw) as marked,
                               nullif(regexp_replace(public.crm_digits(g.qty_raw), '[^0-9]', '', 'g'), '')::int as qty,
                               public.crm_amount(g.product_price) as pp,
                               case
                                 when public.crm_amount(g.product_price) is null then null
                                 when g.product_price ~ '\$' or public.crm_amount(g.product_price) < 1000 then public.crm_amount(g.product_price)
                                 else round(public.crm_amount(g.product_price) / v_rate, 2)
                               end as pp_usd) c;

  drop table if exists _crm_heads;
  create temp table _crm_heads on commit drop as
  select x.head_no,
         x.order_date,
         x.order_date is null as date_missing,
         x.customer_name, x.channel, x.phone_raw, x.address_raw, x.shipping_method,
         x.total_usd, x.total_iqd, x.currency_guessed, x.item_count, x.qty_total,
         case
           when x.n_live = 0 and x.n_cancel > 0 then 'cancelled'
           when x.n_problem > 0 then 'problem'
           when x.n_pending > 0 then 'pending'
           when x.n_purchased > 0 then 'purchased'
           when x.n_other > 0 then 'other'
           else 'none'
         end as status,
         x.notes_all,
         (public.crm_parse_payment(x.notes_all)).*
    from (
      select r.head_no,
             (array_agg(public.crm_date(r.date_raw) order by r.sheet_no)
                filter (where public.crm_date(r.date_raw) is not null))[1] as order_date,
             (array_agg(r.name_raw order by r.sheet_no) filter (where r.name_raw is not null))[1] as customer_name,
             (array_agg(public.crm_channel(r.app_raw) order by r.sheet_no)
                filter (where public.crm_channel(r.app_raw) is not null))[1] as channel,
             string_agg(distinct r.phone_raw, ' / ') as phone_raw,
             (array_agg(r.address_raw order by r.sheet_no) filter (where r.address_raw is not null))[1] as address_raw,
             case when p_source = 'alibaba' then
               (array_agg(r.page_name order by r.sheet_no) filter (where r.page_name is not null))[1] end as shipping_method,
             coalesce(sum(r.line_total) filter (where r.currency = 'USD' and r.status <> 'cancelled'), 0) as total_usd,
             coalesce(sum(r.line_total) filter (where r.currency = 'IQD' and r.status <> 'cancelled'), 0) as total_iqd,
             bool_or(r.currency_guessed) as currency_guessed,
             count(*) as item_count,
             coalesce(sum(r.qty), 0) as qty_total,
             count(*) filter (where r.status <> 'cancelled') as n_live,
             count(*) filter (where r.status = 'cancelled') as n_cancel,
             count(*) filter (where r.status = 'problem') as n_problem,
             count(*) filter (where r.status = 'pending') as n_pending,
             count(*) filter (where r.status = 'purchased') as n_purchased,
             count(*) filter (where r.status = 'other') as n_other,
             nullif(concat_ws(E'\n', string_agg(r.notes, E'\n' order by r.sheet_no),
                                     string_agg(r.extra_raw, E'\n' order by r.sheet_no)), '') as notes_all
        from _crm_rows r
       group by r.head_no
    ) x;

  -- The sheet runs in date order. A date in the future, or one far from both the order above
  -- and the order below it, is a typo.
  update _crm_heads set order_date = null, date_missing = true
   where order_date > current_date + 1;
  update _crm_heads h
     set order_date = null, date_missing = true
    from (
      select x.head_no, x.order_date,
             lag(x.order_date) over (order by x.head_no) as prev_d,
             lead(x.order_date) over (order by x.head_no) as next_d
        from _crm_heads x
       where x.order_date is not null
    ) w
   where w.head_no = h.head_no
     and (w.prev_d is not null or w.next_d is not null)
     and (w.prev_d is null or abs(w.order_date - w.prev_d) > 60)
     and (w.next_d is null or abs(w.order_date - w.next_d) > 60);

  -- An order with no readable date takes the date of the order before it.
  update _crm_heads h
     set order_date = (select max(p.order_date) from _crm_heads p where p.head_no < h.head_no)
   where h.order_date is null;

  insert into public.crm_orders as o (
    source, sheet_no, order_date, date_guessed, customer_name, channel, sheet_phone, sheet_address,
    total_usd, total_iqd, currency_guessed, item_count, qty_total, status, sheet_notes, shipping_method,
    payment_mode, payment_source, deposit_amount, deposit_currency, balance_due, fx_rate)
  select p_source, h.head_no, h.order_date, h.date_missing, h.customer_name, h.channel, h.phone_raw, h.address_raw,
         h.total_usd, h.total_iqd, h.currency_guessed, h.item_count, h.qty_total, h.status, h.notes_all, h.shipping_method,
         h.mode, case when h.mode is not null then 'sheet' end, h.deposit,
         h.dep_currency,
         h.balance, v_rate
    from _crm_heads h
  on conflict (source, sheet_no) do update set
    order_date = excluded.order_date,
    date_guessed = excluded.date_guessed,
    customer_name = excluded.customer_name,
    channel = excluded.channel,
    sheet_phone = excluded.sheet_phone,
    sheet_address = excluded.sheet_address,
    total_usd = excluded.total_usd,
    total_iqd = excluded.total_iqd,
    currency_guessed = excluded.currency_guessed,
    item_count = excluded.item_count,
    qty_total = excluded.qty_total,
    status = excluded.status,
    sheet_notes = excluded.sheet_notes,
    shipping_method = excluded.shipping_method,
    fx_rate = coalesce(o.fx_rate, excluded.fx_rate),
    payment_mode = case when o.payment_source = 'staff' then o.payment_mode else excluded.payment_mode end,
    payment_source = case when o.payment_source = 'staff' then o.payment_source else excluded.payment_source end,
    deposit_amount = case when o.payment_source = 'staff' then o.deposit_amount else excluded.deposit_amount end,
    deposit_currency = case when o.payment_source = 'staff' then o.deposit_currency else excluded.deposit_currency end,
    balance_due = case when o.payment_source = 'staff' then o.balance_due else excluded.balance_due end,
    -- a customer typed into the sheet later replaces "unknown"; a filed customer is never moved by the sync
    customer_id = case when o.customer_name is distinct from excluded.customer_name and o.customer_id is not null
                        and not exists (select 1 from public.crm_customer_aliases a
                                         where a.customer_id = o.customer_id and a.kind = 'name'
                                           and a.key = public.crm_name_key(excluded.customer_name))
                       then null else o.customer_id end;
  get diagnostics v_orders = row_count;

  insert into public.crm_order_items as i (
    order_id, source, sheet_no, qty, price, line_total, price_basis, cost_sheet_line_usd, domestic_sheet_usd, currency, currency_guessed, status, link, store_host,
    product_name, product_price, specs, notes, extra, vendor_order_no, updated_at)
  select o.id, p_source, r.sheet_no, r.qty, r.price, r.line_total, r.price_basis, r.cost_sheet_line_usd, r.domestic_sheet_usd, r.currency, r.currency_guessed, r.status, r.link, r.host,
         r.product_name, r.product_price, r.specs, r.notes, r.extra_raw, r.vendor_order_no, now()
    from _crm_rows r
    join public.crm_orders o on o.source = p_source and o.sheet_no = r.head_no
  on conflict (source, sheet_no) do update set
    order_id = excluded.order_id, qty = excluded.qty, price = excluded.price, line_total = excluded.line_total,
    price_basis = excluded.price_basis, cost_sheet_line_usd = excluded.cost_sheet_line_usd,
    domestic_sheet_usd = excluded.domestic_sheet_usd, currency = excluded.currency,
    currency_guessed = excluded.currency_guessed, status = excluded.status, link = excluded.link,
    store_host = excluded.store_host, product_name = excluded.product_name,
    product_price = excluded.product_price, specs = excluded.specs, notes = excluded.notes,
    extra = excluded.extra, vendor_order_no = excluded.vendor_order_no, updated_at = now();
  get diagnostics v_items = row_count;

  delete from public.crm_order_items i
   where i.source = p_source and not exists (select 1 from _crm_rows r where r.sheet_no = i.sheet_no);

  -- Orders that no longer start a group in the sheet go, unless staff recorded payment or delivery on them.
  delete from public.crm_orders o
   where o.source = p_source
     and not exists (select 1 from _crm_heads h where h.head_no = o.sheet_no)
     and o.payment_source is distinct from 'staff'
     and o.delivered_at is null
     and not exists (select 1 from public.crm_order_items i where i.order_id = o.id);
  get diagnostics v_removed = row_count;

  -- File every order that has no customer yet: by phone, then by name.
  for rec in
    select o.id, o.customer_name, public.crm_name_key(o.customer_name) as nk,
           public.crm_phone_keys(o.sheet_phone) as phones, o.sheet_address, o.channel
      from public.crm_orders o
     where o.source = p_source and o.customer_id is null and o.customer_name is not null
     order by o.order_date, o.sheet_no
  loop
    v_cid := null;
    foreach k in array rec.phones loop
      select a.customer_id into v_cid from public.crm_customer_aliases a where a.kind = 'phone' and a.key = k;
      exit when v_cid is not null;
    end loop;
    if v_cid is null and rec.nk is not null then
      select a.customer_id into v_cid from public.crm_customer_aliases a where a.kind = 'name' and a.key = rec.nk;
      -- same name but a different known phone: a different person until staff merge them
      if v_cid is not null and cardinality(rec.phones) > 0
         and exists (select 1 from public.crm_customer_aliases a where a.customer_id = v_cid and a.kind = 'phone') then
        v_cid := null;
      end if;
    end if;
    if v_cid is null then
      insert into public.crm_customers(display_name, channel)
      values (rec.customer_name, rec.channel) returning id into v_cid;
      v_new := v_new + 1;
    end if;
    if rec.nk is not null then
      insert into public.crm_customer_aliases(customer_id, kind, key) values (v_cid, 'name', rec.nk) on conflict do nothing;
    end if;
    update public.crm_orders set customer_id = v_cid where id = rec.id;
  end loop;

  -- Phones and addresses from the sheet fill blanks only; what staff typed stays.
  insert into public.crm_customer_aliases(customer_id, kind, key)
  select distinct o.customer_id, 'phone', pk.key
    from public.crm_orders o, unnest(public.crm_phone_keys(o.sheet_phone)) as pk(key)
   where o.source = p_source and o.customer_id is not null
  on conflict do nothing;

  update public.crm_customers c
     set phone = coalesce(c.phone, x.phone),
         address = coalesce(c.address, x.address),
         channel = coalesce(c.channel, x.channel)
    from (
      select o.customer_id,
             (array_agg(public.crm_phone_display((public.crm_phone_keys(o.sheet_phone))[1])
                order by o.order_date desc, o.sheet_no desc)
                filter (where cardinality(public.crm_phone_keys(o.sheet_phone)) > 0))[1] as phone,
             (array_agg(o.sheet_address order by o.order_date desc, o.sheet_no desc)
                filter (where o.sheet_address is not null))[1] as address,
             (array_agg(o.channel order by o.order_date desc) filter (where o.channel is not null))[1] as channel
        from public.crm_orders o
       where o.customer_id is not null
       group by o.customer_id
    ) x
   where x.customer_id = c.id
     and ((c.phone is null and x.phone is not null)
       or (c.address is null and x.address is not null)
       or (c.channel is null and x.channel is not null));

  -- A customer who signs up in the app with the same phone is linked to their file.
  update public.crm_customers c
     set user_id = p.user_id
    from public.profiles p, public.crm_customer_aliases a
   where c.user_id is null and a.customer_id = c.id and a.kind = 'phone'
     and a.key = any(public.crm_phone_keys(p.phone))
     and not exists (select 1 from public.crm_customers c2 where c2.user_id = p.user_id);

  perform set_config('crm.applying', '', true);
  return jsonb_build_object('source', p_source, 'orders', v_orders, 'items', v_items,
                            'new_customers', v_new, 'removed_orders', v_removed);
end $$;
revoke all on function public.crm_apply_sheet(text, text) from public;
grant execute on function public.crm_apply_sheet(text, text) to anon, authenticated;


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
                       - a.cost_usd - coalesce(a.domestic_usd, 0), 2) end as profit_usd
  from public.crm_orders o
  left join agg a on a.order_id = o.id;


-- ------------------------------------------------------------------ international shipments
-- A FedEx or DHL shipment from Planet Express to the Middle East. Its manifest lists the Planet
-- Express package codes it carries; linking the manifest files each package under the shipment.
create table if not exists public.crm_intl_shipments (
  id uuid primary key default gen_random_uuid(),
  carrier text not null check (carrier in ('fedex', 'dhl', 'other')),
  tracking_number text not null unique,
  shipped_at date,
  destination text,
  status text not null default 'shipped' check (status in ('preparing', 'shipped', 'arrived', 'delivered')),
  notes text,
  manifest_text text,
  manifest_path text,
  manifest_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.crm_intl_shipments enable row level security;
revoke all on public.crm_intl_shipments from anon;
drop policy if exists crm_admin_all on public.crm_intl_shipments;
create policy crm_admin_all on public.crm_intl_shipments for all to authenticated
  using (public.has_role(auth.uid(), 'admin')) with check (public.has_role(auth.uid(), 'admin'));

do $$ begin
  alter table public.crm_order_items
    add constraint crm_order_items_intl_shipment_fk foreign key (intl_shipment_id)
    references public.crm_intl_shipments(id) on delete set null;
exception when duplicate_object then null; end $$;
create index if not exists crm_order_items_pe_code on public.crm_order_items (upper(pe_code));
create index if not exists crm_order_items_intl on public.crm_order_items (intl_shipment_id);

-- The shape of a code: letters become A, digits become 9 (EG12345 -> AA99999).
create or replace function public.crm_code_shape(t text)
returns text language sql immutable as $$
  select regexp_replace(regexp_replace(upper(t), '[A-Z]', 'A', 'g'), '[0-9]', '9', 'g')
$$;

-- Reads the codes out of a manifest's text and files every matching package under the shipment.
-- Returns the codes it matched, and the words that look like package codes but match nothing.
create or replace function public.crm_link_manifest(p_shipment uuid, p_text text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_matched text[];
  v_unmatched text[];
  v_items int;
begin
  if not public.has_role(auth.uid(), 'admin') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.crm_intl_shipments set manifest_text = p_text, updated_at = now() where id = p_shipment;

  with words as (
    select distinct upper(w[1]) as w
      from regexp_matches(coalesce(p_text, ''), '([A-Za-z0-9][A-Za-z0-9-]{3,})', 'g') as w
  ), known as (
    select distinct upper(pe_code) as code from public.crm_order_items where pe_code is not null
  ), shapes as (
    select distinct public.crm_code_shape(code) as shape from known
  )
  select array(select w from words where w in (select code from known) order by w),
         array(select w from words
                where w not in (select code from known)
                  and public.crm_code_shape(w) in (select shape from shapes)
                  and w ~ '[0-9]'
                order by w)
    into v_matched, v_unmatched;

  update public.crm_order_items set intl_shipment_id = p_shipment
   where pe_code is not null and upper(pe_code) = any(v_matched);
  get diagnostics v_items = row_count;

  return jsonb_build_object('matched', v_matched, 'unmatched', v_unmatched, 'items', v_items);
end $$;
revoke all on function public.crm_link_manifest(uuid, text) from public, anon;
grant execute on function public.crm_link_manifest(uuid, text) to authenticated;

create or replace view public.crm_intl_shipment_stats with (security_invoker = true) as
select s.id,
       count(i.id) as items,
       count(distinct upper(i.pe_code)) as packages,
       count(distinct o.customer_id) as customers,
       coalesce(sum(i.actual_weight_lb), 0) as actual_weight_lb,
       coalesce(sum(i.expected_weight_lb), 0) as expected_weight_lb
  from public.crm_intl_shipments s
  left join public.crm_order_items i on i.intl_shipment_id = s.id
  left join public.crm_orders o on o.id = i.order_id
 group by s.id;
revoke all on public.crm_intl_shipment_stats from anon;

select public.crm_apply_sheet('orders'), public.crm_apply_sheet('alibaba');
