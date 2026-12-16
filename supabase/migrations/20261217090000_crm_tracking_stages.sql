-- Where every purchased line is, worked out from what staff already enter: no carrier API.
--   ordered      -> in the sheet, not yet bought
--   purchased    -> bought (green in the sheet), no US tracking yet
--   shipped_us   -> US tracking entered: on its way to Planet Express
--   at_warehouse -> Planet Express code, weight or arrival date entered
--   in_transit   -> filed under a FedEx/DHL international shipment
--   arrived      -> that shipment marked arrived in the Middle East
--   delivered    -> the order is marked delivered to the customer
-- Each stage has a "since" date; a line that stays too long in a stage shows as late.
-- Limits and the start date of tracking are admin settings in app_settings.

alter table public.crm_order_items add column if not exists us_tracking_at timestamptz;
alter table public.crm_intl_shipments add column if not exists arrived_at timestamptz;

create or replace function public.crm_items_track_times()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.us_tracking is not null and (tg_op = 'INSERT' or old.us_tracking is null or old.us_tracking <> new.us_tracking) then
    new.us_tracking_at := now();
  elsif new.us_tracking is null then
    new.us_tracking_at := null;
  end if;
  -- a code or a weight means the package has reached the warehouse
  if new.arrived_at is null and (new.pe_code is not null or new.actual_weight_lb is not null)
     and (tg_op = 'INSERT' or (old.pe_code is null and old.actual_weight_lb is null)) then
    new.arrived_at := (now() at time zone 'Asia/Baghdad')::date;
  end if;
  return new;
end $$;
drop trigger if exists crm_items_track_times on public.crm_order_items;
create trigger crm_items_track_times before insert or update of us_tracking, pe_code, actual_weight_lb, arrived_at
  on public.crm_order_items for each row execute function public.crm_items_track_times();

create or replace function public.crm_shipments_arrival()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if new.status in ('arrived', 'delivered') and new.arrived_at is null then
    new.arrived_at := now();
  elsif new.status in ('preparing', 'shipped') then
    new.arrived_at := null;
  end if;
  return new;
end $$;
drop trigger if exists crm_shipments_arrival on public.crm_intl_shipments;
create trigger crm_shipments_arrival before insert or update on public.crm_intl_shipments
  for each row execute function public.crm_shipments_arrival();

-- lines entered before these dates were kept
update public.crm_order_items set arrived_at = updated_at::date
 where arrived_at is null and (pe_code is not null or actual_weight_lb is not null);
update public.crm_order_items set us_tracking_at = updated_at
 where us_tracking_at is null and us_tracking is not null;

insert into public.app_settings (key, value) values
  ('crm_tracking_from', to_char((now() at time zone 'Asia/Baghdad')::date, 'YYYY-MM-DD')),
  ('crm_late_purchased_days', '5'),
  ('crm_late_shipped_us_days', '10'),
  ('crm_late_at_warehouse_days', '14'),
  ('crm_late_in_transit_days', '10'),
  ('crm_late_arrived_days', '7')
on conflict (key) do nothing;

create or replace view public.crm_item_stage with (security_invoker = true) as
with cfg as (
  select
    coalesce((select value::date from public.app_settings where key = 'crm_tracking_from'), date '2000-01-01') as since,
    coalesce((select value::int from public.app_settings where key = 'crm_late_purchased_days'), 5) as l_purchased,
    coalesce((select value::int from public.app_settings where key = 'crm_late_shipped_us_days'), 10) as l_shipped,
    coalesce((select value::int from public.app_settings where key = 'crm_late_at_warehouse_days'), 14) as l_wh,
    coalesce((select value::int from public.app_settings where key = 'crm_late_in_transit_days'), 10) as l_transit,
    coalesce((select value::int from public.app_settings where key = 'crm_late_arrived_days'), 7) as l_arrived
), base as (
  select i.id, i.order_id, o.customer_id, o.customer_name, o.order_date, o.source, o.sheet_no as order_no, i.sheet_no,
         i.product_name, i.store_host, i.link, i.qty, i.us_tracking, i.pe_code, i.expected_weight_lb, i.actual_weight_lb,
         i.intl_shipment_id, s.carrier, s.tracking_number as intl_tracking,
         case
           when i.status = 'cancelled' then 'cancelled'
           when o.delivered_at is not null then 'delivered'
           when s.status in ('arrived', 'delivered') then 'arrived'
           when i.intl_shipment_id is not null then 'in_transit'
           when i.pe_code is not null or i.actual_weight_lb is not null or i.arrived_at is not null then 'at_warehouse'
           when i.us_tracking is not null then 'shipped_us'
           when i.status in ('purchased', 'other') then 'purchased'
           else 'ordered'
         end as stage,
         case
           when i.status = 'cancelled' then null
           when o.delivered_at is not null then o.delivered_at::date
           when s.status in ('arrived', 'delivered') then coalesce(s.arrived_at::date, s.shipped_at)
           when i.intl_shipment_id is not null then coalesce(s.shipped_at, s.created_at::date)
           when i.pe_code is not null or i.actual_weight_lb is not null or i.arrived_at is not null then i.arrived_at
           when i.us_tracking is not null then i.us_tracking_at::date
           else o.order_date
         end as stage_since
    from public.crm_order_items i
    join public.crm_orders o on o.id = i.order_id
    left join public.crm_intl_shipments s on s.id = i.intl_shipment_id
)
select b.*,
       (current_date - b.stage_since) as days_in_stage,
       (b.order_date >= c.since) as tracked,
       coalesce(b.order_date >= c.since and (current_date - b.stage_since) > case b.stage
          when 'purchased' then c.l_purchased
          when 'shipped_us' then c.l_shipped
          when 'at_warehouse' then c.l_wh
          when 'in_transit' then c.l_transit
          when 'arrived' then c.l_arrived
          else 100000 end, false) as late
  from base b cross join cfg c;
revoke all on public.crm_item_stage from anon;
