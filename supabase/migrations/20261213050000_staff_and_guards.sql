-- Warehouse team role, team management, pricing editable per country, and scraping cost guards.
--
-- The warehouse team never reads or writes the orders and shipments tables directly. It works through
-- the functions below, which return and change only the logistics fields: no prices, payments, wallet,
-- customer phone or settings. Admins keep their direct access unchanged.

-- 1. Roles ---------------------------------------------------------------------------------------------
alter type public.app_role add value if not exists 'warehouse';

-- the new enum value is compared as text so this file also runs inside one transaction
create or replace function public.is_warehouse()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role::text = 'warehouse')
$$;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role::text in ('admin', 'warehouse'))
$$;

create or replace function public.my_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select role::text from public.user_roles where user_id = auth.uid()
      order by case role::text when 'admin' then 0 when 'warehouse' then 1 else 2 end limit 1),
    'user')
$$;

-- 2. Warehouse: orders -----------------------------------------------------------------------------------
create or replace function public.warehouse_orders(p_status text default null)
returns table (
  id uuid, package_code text, product_title text, product_url text, product_image text,
  color text, size text, quantity integer, special_notes text, status text,
  domestic_carrier text, domestic_tracking text, international_carrier text, international_tracking text,
  weight_lbs numeric, length_in numeric, width_in numeric, height_in numeric,
  volumetric_weight numeric, chargeable_weight numeric, warehouse_photos jsonb,
  shipment_id uuid, customer_name text, customer_city text, customer_country text,
  created_at timestamptz, updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select o.id, o.package_code::text, o.product_title::text, o.product_url::text, o.product_image::text,
           o.color::text, o.size::text, o.quantity::integer, o.special_notes::text, o.status::text,
           o.domestic_carrier::text, o.domestic_tracking::text, o.international_carrier::text, o.international_tracking::text,
           o.weight_lbs::numeric, o.length_in::numeric, o.width_in::numeric, o.height_in::numeric,
           o.volumetric_weight::numeric, o.chargeable_weight::numeric, o.warehouse_photos,
           o.shipment_id, p.full_name::text, p.city::text, p.country::text,
           o.created_at, o.updated_at
      from public.orders o
      left join public.profiles p on p.user_id = o.user_id
     where (p_status is null and o.status::text in ('purchased', 'domestic_shipping', 'at_warehouse', 'international_shipping', 'customs', 'out_for_delivery', 'under_investigation'))
        or o.status::text = p_status
     order by o.updated_at desc
     limit 300;
end;
$$;

create or replace function public.warehouse_update_order(
  p_order_id uuid,
  p_status text default null,
  p_weight_lbs numeric default null,
  p_length_in numeric default null,
  p_width_in numeric default null,
  p_height_in numeric default null,
  p_domestic_tracking text default null,
  p_international_tracking text default null,
  p_photos jsonb default null,
  p_save_to_memory boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders%rowtype;
  divisor numeric;
  vol numeric;
begin
  if not public.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in
     ('domestic_shipping', 'at_warehouse', 'international_shipping', 'customs', 'out_for_delivery', 'delivered', 'under_investigation') then
    raise exception 'status not allowed for the warehouse team' using errcode = '22023';
  end if;
  if (p_weight_lbs is not null and (p_weight_lbs <= 0 or p_weight_lbs > 500))
     or (p_length_in is not null and (p_length_in <= 0 or p_length_in > 120))
     or (p_width_in  is not null and (p_width_in  <= 0 or p_width_in  > 120))
     or (p_height_in is not null and (p_height_in <= 0 or p_height_in > 120)) then
    raise exception 'weight or size out of range' using errcode = '22023';
  end if;

  select * into o from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  select coalesce(nullif(value, '')::numeric, 139) into divisor from public.app_settings where key = 'volumetric_divisor';
  divisor := coalesce(divisor, 139);

  update public.orders set
    status = coalesce(p_status::public.order_status, status),
    weight_lbs = coalesce(p_weight_lbs, weight_lbs),
    length_in = coalesce(p_length_in, length_in),
    width_in = coalesce(p_width_in, width_in),
    height_in = coalesce(p_height_in, height_in),
    domestic_tracking = coalesce(nullif(trim(p_domestic_tracking), ''), domestic_tracking),
    international_tracking = coalesce(nullif(trim(p_international_tracking), ''), international_tracking),
    warehouse_photos = coalesce(p_photos, warehouse_photos),
    updated_at = now()
  where id = p_order_id
  returning * into o;

  if o.length_in is not null and o.width_in is not null and o.height_in is not null then
    vol := round(o.length_in * o.width_in * o.height_in / divisor, 2);
    update public.orders set
      volumetric_weight = vol,
      chargeable_weight = round(greatest(coalesce(o.weight_lbs, 0), vol) * coalesce(o.quantity, 1), 2)
    where id = p_order_id;
  end if;

  -- a single-item order measured at the warehouse becomes the confirmed weight for this product
  if p_save_to_memory and coalesce(o.quantity, 1) = 1 and o.product_url is not null
     and o.weight_lbs is not null and o.length_in is not null and o.width_in is not null and o.height_in is not null then
    insert into public.product_memory (url, product_title, image_url, weight, length_in, width_in, height_in,
                                       source, measured_at, measured_by, order_id, updated_at)
    values (o.product_url, o.product_title, o.product_image, o.weight_lbs, o.length_in, o.width_in, o.height_in,
            'warehouse', now(), auth.uid(), o.id, now())
    on conflict (url_key) do update set
      weight = excluded.weight, length_in = excluded.length_in, width_in = excluded.width_in, height_in = excluded.height_in,
      source = 'warehouse', measured_at = now(), measured_by = auth.uid(), order_id = excluded.order_id, updated_at = now();
  end if;
end;
$$;

-- 3. Warehouse: shipments --------------------------------------------------------------------------------
create or replace function public.warehouse_shipments()
returns table (
  id uuid, carrier text, master_tracking_number text, status text, last_status text, last_location text,
  total_weight numeric, total_volumetric_weight numeric, chargeable_weight numeric, notes text,
  customer_name text, customer_city text, customer_country text, order_count bigint,
  created_at timestamptz, updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select s.id, s.carrier, s.master_tracking_number, s.status, s.last_status, s.last_location,
           s.total_weight, s.total_volumetric_weight, s.chargeable_weight, s.notes,
           p.full_name::text, p.city::text, p.country::text,
           (select count(*) from public.orders o where o.shipment_id = s.id),
           s.created_at, s.updated_at
      from public.shipments s
      left join public.profiles p on p.user_id = s.user_id
     where s.status is distinct from 'Delivered' and s.status is distinct from 'Cancelled'
        or s.updated_at > now() - interval '14 days'
     order by s.updated_at desc
     limit 200;
end;
$$;

create or replace function public.warehouse_update_shipment(
  p_shipment_id uuid,
  p_status text default null,
  p_master_tracking_number text default null,
  p_total_weight numeric default null,
  p_notes text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('Ready for Pickup', 'Picked Up', 'In Transit', 'Out for Delivery', 'Delivered') then
    raise exception 'status not allowed for the warehouse team' using errcode = '22023';
  end if;
  if p_total_weight is not null and (p_total_weight <= 0 or p_total_weight > 2000) then
    raise exception 'weight out of range' using errcode = '22023';
  end if;
  update public.shipments set
    status = coalesce(p_status, status),
    master_tracking_number = coalesce(nullif(trim(p_master_tracking_number), ''), master_tracking_number),
    total_weight = coalesce(p_total_weight, total_weight),
    notes = coalesce(nullif(trim(p_notes), ''), notes),
    updated_at = now()
  where id = p_shipment_id;
  if not found then
    raise exception 'shipment not found' using errcode = 'P0002';
  end if;
end;
$$;

-- 4. Team management by the admin (no SQL needed to add or remove staff) --------------------------------
create or replace function public.admin_team()
returns table (user_id uuid, email text, full_name text, role text)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.has_role(auth.uid(), 'admin') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select r.user_id, u.email::text, p.full_name::text, r.role::text
      from public.user_roles r
      join auth.users u on u.id = r.user_id
      left join public.profiles p on p.user_id = r.user_id
     where r.role::text in ('admin', 'warehouse')
     order by r.role::text, u.email;
end;
$$;

create or replace function public.admin_set_role(p_email text, p_role text)
returns text
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid;
begin
  if not public.has_role(auth.uid(), 'admin') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_role not in ('admin', 'warehouse', 'user') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then
    return 'no_account';
  end if;
  if uid = auth.uid() and p_role <> 'admin' then
    raise exception 'an admin cannot remove their own admin role' using errcode = '22023';
  end if;
  delete from public.user_roles where user_id = uid and role::text in ('admin', 'warehouse', 'user');
  insert into public.user_roles (user_id, role) values (uid, p_role::public.app_role);
  return 'ok';
end;
$$;

revoke all on function public.warehouse_orders(text) from public, anon;
revoke all on function public.warehouse_update_order(uuid, text, numeric, numeric, numeric, numeric, text, text, jsonb, boolean) from public, anon;
revoke all on function public.warehouse_shipments() from public, anon;
revoke all on function public.warehouse_update_shipment(uuid, text, text, numeric, text) from public, anon;
revoke all on function public.admin_team() from public, anon;
revoke all on function public.admin_set_role(text, text) from public, anon;
grant execute on function public.warehouse_orders(text) to authenticated;
grant execute on function public.warehouse_update_order(uuid, text, numeric, numeric, numeric, numeric, text, text, jsonb, boolean) to authenticated;
grant execute on function public.warehouse_shipments() to authenticated;
grant execute on function public.warehouse_update_shipment(uuid, text, text, numeric, text) to authenticated;
grant execute on function public.admin_team() to authenticated;
grant execute on function public.admin_set_role(text, text) to authenticated;
grant execute on function public.my_role() to authenticated;

-- 5. One Iraqi rate: the app's market_rate and the countries table stay the same number ---------------
create or replace function public.sync_iq_rate_from_countries()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.code = 'IQ' and new.usd_rate is distinct from old.usd_rate then
    insert into public.app_settings (key, value) values ('market_rate', new.usd_rate::text)
    on conflict (key) do update set value = excluded.value
     where public.app_settings.value is distinct from excluded.value;
  end if;
  return new;
end;
$$;
drop trigger if exists sync_iq_rate on public.countries;
create trigger sync_iq_rate after update of usd_rate on public.countries
  for each row execute function public.sync_iq_rate_from_countries();

create or replace function public.sync_iq_rate_from_settings()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.key = 'market_rate' and new.value ~ '^[0-9]+(\.[0-9]+)?$' then
    update public.countries set usd_rate = new.value::numeric, updated_at = now()
     where code = 'IQ' and usd_rate is distinct from new.value::numeric;
  end if;
  return new;
end;
$$;
drop trigger if exists sync_iq_rate on public.app_settings;
create trigger sync_iq_rate after insert or update of value on public.app_settings
  for each row execute function public.sync_iq_rate_from_settings();

update public.countries c set usd_rate = s.value::numeric
  from public.app_settings s
 where c.code = 'IQ' and s.key = 'market_rate' and s.value ~ '^[0-9]+(\.[0-9]+)?$';

-- 6. Saudi Arabia: 15% VAT applies to every import, so the global 10% would under-quote it ---------------
update public.countries set customs_rate = 15, updated_at = now() where code = 'SA' and customs_rate is null;

-- 7. Scraping cost guards ---------------------------------------------------------------------------------
create table if not exists public.provider_usage (
  provider text not null,
  day date not null default current_date,
  credits integer not null default 0,
  calls integer not null default 0,
  primary key (provider, day)
);
alter table public.provider_usage enable row level security;
drop policy if exists "Admins read provider usage" on public.provider_usage;
create policy "Admins read provider usage" on public.provider_usage
  for select using (public.has_role(auth.uid(), 'admin'));

-- reserve credits before a paid call; returns false when the day's or month's cap would be passed
create or replace function public.reserve_credits(p_provider text, p_credits integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  day_cap numeric;
  month_cap numeric;
  used_day integer;
  used_month integer;
begin
  select nullif(value, '')::numeric into day_cap from public.app_settings where key = p_provider || '_daily_credit_cap';
  select nullif(value, '')::numeric into month_cap from public.app_settings where key = p_provider || '_monthly_credit_cap';
  select coalesce(sum(credits), 0) into used_day from public.provider_usage where provider = p_provider and day = current_date;
  select coalesce(sum(credits), 0) into used_month from public.provider_usage
   where provider = p_provider and day >= date_trunc('month', current_date)::date;
  if (day_cap is not null and used_day + p_credits > day_cap)
     or (month_cap is not null and used_month + p_credits > month_cap) then
    return false;
  end if;
  insert into public.provider_usage (provider, day, credits, calls) values (p_provider, current_date, p_credits, 1)
  on conflict (provider, day) do update set credits = provider_usage.credits + excluded.credits, calls = provider_usage.calls + 1;
  return true;
end;
$$;
revoke all on function public.reserve_credits(text, integer) from public, anon, authenticated;
grant execute on function public.reserve_credits(text, integer) to service_role;

-- stores learned to need the premium proxy, so the cheaper attempt is not paid for again
create table if not exists public.store_fetch_rules (
  host text primary key,
  needs_premium boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.store_fetch_rules enable row level security;
drop policy if exists "Admins manage store fetch rules" on public.store_fetch_rules;
create policy "Admins manage store fetch rules" on public.store_fetch_rules
  for all using (public.has_role(auth.uid(), 'admin')) with check (public.has_role(auth.uid(), 'admin'));
insert into public.store_fetch_rules (host) values ('adidas.com') on conflict do nothing;

-- caps start conservative and are edited from the admin pricing page
insert into public.app_settings (key, value) values
  ('scrapedo_daily_credit_cap', '1000'),
  ('easyparser_monthly_credit_cap', '100')
on conflict (key) do nothing;
