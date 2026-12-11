-- Lock down what a signed-in customer can change through the public API.
-- Rules apply only to requests made as the `authenticated` role by a non-admin;
-- admins, the service role (edge functions) and the SQL editor are unaffected.

create or replace function public.is_customer_request()
returns boolean
language sql
stable
set search_path = public
as $$
  select current_user = 'authenticated'
     and not coalesce(public.has_role(auth.uid(), 'admin'), false)
$$;

-- 1. Orders: a customer creates an order with no price fields of their own,
--    and afterwards may only flag it for investigation (OrderCard disputes).
create or replace function public.guard_customer_orders()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  promo_ok boolean;
begin
  if not public.is_customer_request() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.status := 'pending_payment';
    new.is_paid := false;
    new.base_item_cost := 0;
    new.domestic_shipping := 0;
    new.tax := 0;
    new.international_shipping := 0;
    new.customs := 0;
    new.other_fees := 0;
    new.other_fees_note := null;
    new.total_amount := 0;
    new.chargeable_weight := null;
    new.volumetric_weight := null;
    new.shipment_id := null;
    new.payment_receipt_url := null;
    new.warehouse_photos := '[]'::jsonb;
    new.domestic_tracking := null;
    new.international_tracking := null;
    new.package_code := null;
    -- a discount is kept only when it matches an active promo code's value
    if coalesce(new.discount, 0) <> 0 then
      select exists (
        select 1 from public.promo_codes
        where is_active and (expires_at is null or expires_at > now())
          and discount_value = new.discount
      ) into promo_ok;
      if not promo_ok then
        new.discount := 0;
      end if;
    end if;
    return new;
  end if;

  -- UPDATE: only status may change, and only to under_investigation
  if (to_jsonb(new) - 'status' - 'updated_at') is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
    raise exception 'Customers can only report an issue on an order' using errcode = '42501';
  end if;
  if new.status is distinct from old.status and new.status <> 'under_investigation' then
    raise exception 'Customers can only report an issue on an order' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_customer_orders on public.orders;
create trigger guard_customer_orders
  before insert or update on public.orders
  for each row execute function public.guard_customer_orders();

-- 2. Profiles: a customer edits their own details, never their wallet or verification.
create or replace function public.guard_customer_profiles()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not public.is_customer_request() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.wallet_balance := 0;
    new.is_verified := false;
    return new;
  end if;
  if new.wallet_balance is distinct from old.wallet_balance
     or new.is_verified is distinct from old.is_verified
     or new.user_id is distinct from old.user_id then
    raise exception 'This field is managed by Egate' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_customer_profiles on public.profiles;
create trigger guard_customer_profiles
  before insert or update on public.profiles
  for each row execute function public.guard_customer_profiles();

-- 3. Disputes: a customer opens one; status and notes belong to the team.
create or replace function public.guard_customer_disputes()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if public.is_customer_request() then
    new.status := 'open';
    new.admin_notes := null;
    new.resolved_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_customer_disputes on public.disputes;
create trigger guard_customer_disputes
  before insert on public.disputes
  for each row execute function public.guard_customer_disputes();

-- 4. Product memory: confirmed weights and prices are written by the team only.
drop policy if exists "Enable all access for authenticated users" on public.product_memory;
drop policy if exists "Admins can manage product memory" on public.product_memory;
drop policy if exists "Signed-in users can read product memory" on public.product_memory;
create policy "Admins can manage product memory"
  on public.product_memory for all to authenticated
  using (public.has_role(auth.uid(), 'admin'))
  with check (public.has_role(auth.uid(), 'admin'));
create policy "Signed-in users can read product memory"
  on public.product_memory for select to authenticated
  using (true);

-- 5. Wallet functions: callable by the service role only (auto-ship), never through the public API.
revoke execute on function public.increment_wallet(uuid, numeric) from public, anon, authenticated;
revoke execute on function public.decrement_wallet(uuid, numeric) from public, anon, authenticated;
grant execute on function public.increment_wallet(uuid, numeric) to service_role;
grant execute on function public.decrement_wallet(uuid, numeric) to service_role;

-- helper functions are internal too
revoke execute on function public.guard_customer_orders() from public, anon, authenticated;
revoke execute on function public.guard_customer_profiles() from public, anon, authenticated;
revoke execute on function public.guard_customer_disputes() from public, anon, authenticated;
