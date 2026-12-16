-- Customers and their orders, built from the "Egate Customers Orders" Google Sheet.
--
-- The sheet stays the place where staff enter orders for now. Its rows land raw in
-- crm_sheet_rows (one row per sheet line, keyed by the sheet's own "No." column) and
-- crm_apply_sheet() turns them into customers, orders and order lines.
--
-- Ownership of columns:
--   * sheet-owned: everything read from the sheet; a sync overwrites these.
--   * staff-owned: customer phone/address/city/notes once set, payment and delivery
--     fields set by staff, customer links and merges. A sync never overwrites these.
--
-- No customer data lives in this file.

-- ------------------------------------------------------------------ helpers

create or replace function public.crm_digits(t text)
returns text language sql immutable as $$
  select translate(coalesce(t, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')
$$;

-- All phone numbers in a cell, as 10-digit Iraqi keys (7XXXXXXXXX) where possible.
create or replace function public.crm_phone_keys(t text)
returns text[] language plpgsql immutable as $$
declare
  s text := regexp_replace(public.crm_digits(t), '[^0-9+ \n\r-]', ' ', 'g');
  m text[];
  d text;
  keys text[] := '{}';
begin
  for m in select regexp_matches(s, '(?:\+?964[ -]?|0)?7[0-9]{2}[ -]?[0-9]{3}[ -]?[0-9]{4}', 'g') loop
    d := right(regexp_replace(m[1], '[^0-9]', '', 'g'), 10);
    if not d = any(keys) then keys := keys || d; end if;
  end loop;
  if cardinality(keys) = 0 then
    for m in select regexp_matches(regexp_replace(s, '[ -]', '', 'g'), '([0-9]{9,15})', 'g') loop
      d := m[1];
      if d ~ '^(00964|964)' then d := regexp_replace(d, '^(00964|964)', ''); end if;
      if d ~ '^0' then d := substr(d, 2); end if;
      if not d = any(keys) then keys := keys || d; end if;
    end loop;
  end if;
  return keys;
end $$;

create or replace function public.crm_phone_display(k text)
returns text language sql immutable as $$
  select case when k ~ '^7[0-9]{9}$' then '0' || k else k end
$$;

-- Name key: case, Arabic letter forms, diacritics, punctuation and spacing ignored.
create or replace function public.crm_name_key(t text)
returns text language sql immutable as $$
  select nullif(trim(regexp_replace(
    regexp_replace(
      translate(lower(coalesce(t, '')), 'أإآٱةىیکـ', 'ااااهييك'),
      '[\u064B-\u065F\u0670]', '', 'g'),
    '[^0-9a-z\u00C0-\u024F\u0621-\u064A ]+', ' ', 'g')), '')
$$;

create or replace function public.crm_clean_name(t text)
returns text language sql immutable as $$
  select nullif(trim(regexp_replace(coalesce(t, ''), '\s*[\r\n]+\s*', ' / ', 'g')), '')
$$;

create or replace function public.crm_amount(t text)
returns numeric language sql immutable as $$
  select case
    when lower(trim(coalesce(t, ''))) = 'free' then 0
    else (select replace(m[1], ',', '')::numeric
            from regexp_matches(public.crm_digits(t), '([0-9][0-9,]*(?:\.[0-9]+)?)') m
           limit 1)
  end
$$;

-- d/m/yyyy as staff type it, including a missing slash (29/92026) or a 3-digit year (14/12/025).
create or replace function public.crm_date(t text)
returns date language plpgsql immutable as $$
declare
  s text := trim(public.crm_digits(t));
  m text[];
  y int;
begin
  m := regexp_match(s, '^([0-9]{1,2})/([0-9]{1,2})/([0-9]{4})$');
  if m is null then m := regexp_match(s, '^([0-9]{1,2})/([0-9]{1,2})([0-9]{4})$'); end if;
  if m is null then m := regexp_match(s, '^([0-9]{1,2})/([0-9]{1,2})/([0-9]{3})$'); end if;
  if m is null then return null; end if;
  y := m[3]::int;
  if y < 1000 then y := 2000 + y % 100; end if;
  return make_date(y, m[2]::int, m[1]::int);
exception when others then
  return null;
end $$;

create or replace function public.crm_status_from_bg(bg text)
returns text language sql immutable as $$
  select case lower(coalesce(bg, ''))
    when '00ff00' then 'purchased'
    when 'ffff00' then 'pending'
    when 'ff9900' then 'problem'
    when 'ff0000' then 'cancelled'
    when '' then 'none'
    when 'ffffff' then 'none'
    else 'other'
  end
$$;

create or replace function public.crm_channel(t text)
returns text language sql immutable as $$
  select case lower(left(trim(coalesce(t, '')), 1))
    when 'f' then 'facebook'
    when 'w' then 'whatsapp'
    when 'i' then 'instagram'
  end
$$;

create or replace function public.crm_currency(t text)
returns text language sql immutable as $$
  select case
    when trim(coalesce(t, '')) in ('$', 'USD', 'usd') then 'USD'
    when lower(trim(coalesce(t, ''))) in ('d', 'iqd', 'د', 'د.ع') then 'IQD'
  end
$$;

-- Deposit or cash-on-delivery written in the sheet's notes.
create or replace function public.crm_parse_payment(t text, out mode text, out deposit numeric, out balance numeric, out dep_currency text)
language plpgsql immutable as $$
declare
  s text := public.crm_digits(coalesce(t, ''));
  num constant text := '([0-9][0-9,]*(?:\.[0-9]+)?)';
  m text[];
  b numeric;
  b_cur text;
begin
  if s ~ 'عربون'
     or (s ~ ('دفعت?[^0-9\n]{0,10}' || num) and s ~ '(الباقي|باقي|المتبقي|متبقي|تبقى)') then
    mode := 'deposit';
    m := regexp_match(s, 'عربون[^0-9\n]{0,15}' || num || '(?![0-9,]*%)');
    if m is null then m := regexp_match(s, num || '[^0-9\n%]{0,15}عربون'); end if;
    if m is null then m := regexp_match(s, 'دفعت?[^0-9\n]{0,10}' || num || '(?![0-9,]*%)'); end if;
    if m is not null then
      deposit := replace(m[1], ',', '')::numeric;
      dep_currency := case
        when strpos(s, m[1] || '$') > 0 or strpos(s, m[1] || ' $') > 0 or strpos(s, '$' || m[1]) > 0 then 'USD'
        when deposit >= 1000 then 'IQD'
        else 'USD'
      end;
    end if;
    m := regexp_match(s, '(?:الباقي|باقي|المتبقي|متبقي|تبقى|يتبقى)[^0-9]{0,30}' || num);
    if m is not null then
      b := replace(m[1], ',', '')::numeric;
      b_cur := case
        when strpos(s, m[1] || '$') > 0 or strpos(s, m[1] || ' $') > 0 or strpos(s, '$' || m[1]) > 0 then 'USD'
        when b >= 1000 then 'IQD'
        else 'USD'
      end;
      -- a balance in another currency than the deposit is left for staff to read
      if dep_currency is null or b_cur = dep_currency then balance := b; end if;
    end if;
  elsif s ~ 'عند الاستلام' then
    mode := 'cod';
  end if;
end $$;

-- ------------------------------------------------------------------ tables

create table if not exists public.crm_sheet_rows (
  source text not null check (source in ('orders', 'alibaba')),
  sheet_no int not null,
  cells text[] not null default '{}',
  bg text,
  received_at timestamptz not null default now(),
  primary key (source, sheet_no)
);

create sequence if not exists public.crm_customer_code_seq;

create table if not exists public.crm_customers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default ('EG-C-' || lpad(nextval('public.crm_customer_code_seq')::text, 4, '0')),
  display_name text not null,
  phone text,
  address text,
  city text,
  channel text check (channel in ('facebook', 'whatsapp', 'instagram', 'app', 'other')),
  user_id uuid references auth.users(id) on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Every name and phone a customer goes by. A phone or name belongs to one customer,
-- so the sync files a new order under the right person, and merges keep working.
create table if not exists public.crm_customer_aliases (
  customer_id uuid not null references public.crm_customers(id) on delete cascade,
  kind text not null check (kind in ('name', 'phone')),
  key text not null,
  primary key (kind, key)
);
create index if not exists crm_customer_aliases_customer on public.crm_customer_aliases(customer_id);

-- Pairs staff marked as two different people, so they leave the duplicate list.
create table if not exists public.crm_not_duplicates (
  a uuid not null references public.crm_customers(id) on delete cascade,
  b uuid not null references public.crm_customers(id) on delete cascade,
  primary key (a, b),
  check (a < b)
);

create table if not exists public.crm_orders (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('orders', 'alibaba', 'admin')),
  sheet_no int,
  order_date date,
  date_guessed boolean not null default false,
  customer_id uuid references public.crm_customers(id) on delete set null,
  customer_name text,
  channel text,
  sheet_phone text,
  sheet_address text,
  total_usd numeric(14,2) not null default 0,
  total_iqd numeric(14,0) not null default 0,
  currency_guessed boolean not null default false,
  item_count int not null default 0,
  qty_total int not null default 0,
  status text not null default 'none'
    check (status in ('none', 'pending', 'purchased', 'problem', 'cancelled', 'other')),
  sheet_notes text,
  shipping_method text,
  fx_rate numeric(12,4),
  -- payment: cod = paid in full on delivery, deposit = part paid up front, prepaid = paid in full up front
  payment_mode text check (payment_mode in ('cod', 'deposit', 'prepaid')),
  payment_source text check (payment_source in ('sheet', 'staff')),
  deposit_amount numeric(14,2),
  deposit_currency text check (deposit_currency in ('USD', 'IQD')),
  deposit_date date,
  deposit_method text check (deposit_method in ('cash', 'transfer', 'wallet', 'other')),
  balance_due numeric(14,2),
  paid_in_full boolean not null default false,
  paid_at timestamptz,
  payment_note text,
  -- delivery
  delivered_at timestamptz,
  delivered_to text,
  delivered_by text,
  delivery_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source, sheet_no)
);
create index if not exists crm_orders_customer on public.crm_orders(customer_id);
create index if not exists crm_orders_date on public.crm_orders(order_date);

create table if not exists public.crm_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.crm_orders(id) on delete cascade,
  source text not null,
  sheet_no int,
  qty int,
  price numeric(14,2),
  line_total numeric(14,2),
  cost_sheet_line_usd numeric(14,2),
  cost_line_usd numeric(14,2),
  domestic_usd numeric(14,2),
  domestic_sheet_usd numeric(14,2),
  us_tracking text,
  pe_code text,
  expected_weight_lb numeric(8,2),
  actual_weight_lb numeric(8,2),
  arrived_at date,
  intl_shipment_id uuid,
  price_basis text not null default 'unit' check (price_basis in ('unit', 'line', 'line_guessed')),
  currency text check (currency in ('USD', 'IQD')),
  currency_guessed boolean not null default false,
  status text not null default 'none',
  link text,
  store_host text,
  product_name text,
  product_price text,
  specs text,
  notes text,
  extra text,
  vendor_order_no text,
  updated_at timestamptz not null default now(),
  unique (source, sheet_no)
);
create index if not exists crm_order_items_order on public.crm_order_items(order_id);

create table if not exists public.crm_ingest_tokens (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  token_hash text not null unique,
  expires_at timestamptz,
  revoked boolean not null default false,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

-- ------------------------------------------------------------------ access: admins only

alter table public.crm_sheet_rows enable row level security;
alter table public.crm_customers enable row level security;
alter table public.crm_customer_aliases enable row level security;
alter table public.crm_not_duplicates enable row level security;
alter table public.crm_orders enable row level security;
alter table public.crm_order_items enable row level security;
alter table public.crm_ingest_tokens enable row level security;

revoke all on public.crm_sheet_rows, public.crm_customers, public.crm_customer_aliases,
  public.crm_not_duplicates, public.crm_orders, public.crm_order_items, public.crm_ingest_tokens from anon;

drop policy if exists crm_admin_all on public.crm_customers;
create policy crm_admin_all on public.crm_customers for all to authenticated
  using (public.has_role(auth.uid(), 'admin')) with check (public.has_role(auth.uid(), 'admin'));
drop policy if exists crm_admin_all on public.crm_customer_aliases;
create policy crm_admin_all on public.crm_customer_aliases for all to authenticated
  using (public.has_role(auth.uid(), 'admin')) with check (public.has_role(auth.uid(), 'admin'));
drop policy if exists crm_admin_all on public.crm_not_duplicates;
create policy crm_admin_all on public.crm_not_duplicates for all to authenticated
  using (public.has_role(auth.uid(), 'admin')) with check (public.has_role(auth.uid(), 'admin'));
drop policy if exists crm_admin_all on public.crm_orders;
create policy crm_admin_all on public.crm_orders for all to authenticated
  using (public.has_role(auth.uid(), 'admin')) with check (public.has_role(auth.uid(), 'admin'));
drop policy if exists crm_admin_all on public.crm_order_items;
create policy crm_admin_all on public.crm_order_items for all to authenticated
  using (public.has_role(auth.uid(), 'admin')) with check (public.has_role(auth.uid(), 'admin'));
drop policy if exists crm_admin_read on public.crm_sheet_rows;
create policy crm_admin_read on public.crm_sheet_rows for select to authenticated
  using (public.has_role(auth.uid(), 'admin'));
drop policy if exists crm_admin_read on public.crm_ingest_tokens;
create policy crm_admin_read on public.crm_ingest_tokens for select to authenticated
  using (public.has_role(auth.uid(), 'admin'));

-- Staff edits to an order's payment fields mark them staff-owned; the sync then leaves them alone.
create or replace function public.crm_orders_touch()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if auth.uid() is not null and coalesce(current_setting('crm.applying', true), '') <> '1' and (
       new.payment_mode is distinct from old.payment_mode
    or new.deposit_amount is distinct from old.deposit_amount
    or new.deposit_currency is distinct from old.deposit_currency
    or new.balance_due is distinct from old.balance_due
    or new.paid_in_full is distinct from old.paid_in_full) then
    new.payment_source := 'staff';
  end if;
  if new.paid_in_full and not old.paid_in_full and new.paid_at is null then
    new.paid_at := now();
  end if;
  return new;
end $$;
drop trigger if exists crm_orders_touch on public.crm_orders;
create trigger crm_orders_touch before update on public.crm_orders
  for each row execute function public.crm_orders_touch();

create or replace function public.crm_customers_touch()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists crm_customers_touch on public.crm_customers;
create trigger crm_customers_touch before update on public.crm_customers
  for each row execute function public.crm_customers_touch();

-- A phone typed by staff becomes an alias too, so the next sheet order with it finds this customer.
create or replace function public.crm_customers_phone_alias()
returns trigger language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if new.phone is distinct from coalesce(old.phone, '') or tg_op = 'INSERT' then
    foreach k in array public.crm_phone_keys(new.phone) loop
      insert into public.crm_customer_aliases(customer_id, kind, key)
      values (new.id, 'phone', k) on conflict do nothing;
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists crm_customers_phone_alias on public.crm_customers;
create trigger crm_customers_phone_alias after insert or update of phone on public.crm_customers
  for each row execute function public.crm_customers_phone_alias();

-- ------------------------------------------------------------------ ingest

create or replace function public.crm_token_ok(p_token text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.crm_ingest_tokens
     where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
       and not revoked
       and (expires_at is null or expires_at > now()))
$$;

-- Admins, or the SQL editor, create a token for the sheet sync. The plain token is shown once.
create or replace function public.crm_create_ingest_token(p_label text, p_hours int default null)
returns text language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if not (public.has_role(auth.uid(), 'admin') or (auth.uid() is null and session_user in ('postgres', 'supabase_admin'))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.crm_ingest_tokens(label, token_hash, expires_at)
  values (p_label, encode(sha256(convert_to(v, 'UTF8')), 'hex'),
          case when p_hours is null then null else now() + make_interval(hours => p_hours) end);
  return v;
end $$;
revoke all on function public.crm_create_ingest_token(text, int) from public, anon;
grant execute on function public.crm_create_ingest_token(text, int) to authenticated;

-- Rows arrive as [[sheet No., status colour hex, [cell A, cell B, ...]], ...].
create or replace function public.crm_ingest(p_token text, p_source text, p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare v int;
begin
  if not (public.has_role(auth.uid(), 'admin') or public.crm_token_ok(p_token)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_source not in ('orders', 'alibaba') then
    raise exception 'unknown source %', p_source;
  end if;
  insert into public.crm_sheet_rows(source, sheet_no, cells, bg, received_at)
  select p_source, (e->>0)::int,
         array(select jsonb_array_elements_text(e->2)),
         nullif(lower(e->>1), ''), now()
    from jsonb_array_elements(p_rows) e
   where (e->>0) ~ '^[0-9]+$'
  on conflict (source, sheet_no) do update
     set cells = excluded.cells,
         bg = coalesce(excluded.bg, public.crm_sheet_rows.bg),
         received_at = now()
   where public.crm_sheet_rows.cells is distinct from excluded.cells
      or public.crm_sheet_rows.bg is distinct from coalesce(excluded.bg, public.crm_sheet_rows.bg);
  get diagnostics v = row_count;
  update public.crm_ingest_tokens set last_used_at = now()
   where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  return v;
end $$;
revoke all on function public.crm_ingest(text, text, jsonb) from public;
grant execute on function public.crm_ingest(text, text, jsonb) to anon, authenticated;

-- ------------------------------------------------------------------ apply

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

-- ------------------------------------------------------------------ staff actions

create or replace function public.crm_merge_customers(p_keep uuid, p_drop uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role(auth.uid(), 'admin') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_keep = p_drop then return; end if;
  update public.crm_orders set customer_id = p_keep where customer_id = p_drop;
  update public.crm_customer_aliases set customer_id = p_keep where customer_id = p_drop;
  update public.crm_customers k
     set phone = coalesce(k.phone, d.phone),
         address = coalesce(k.address, d.address),
         city = coalesce(k.city, d.city),
         channel = coalesce(k.channel, d.channel),
         user_id = coalesce(k.user_id, d.user_id),
         notes = nullif(concat_ws(E'\n', k.notes, d.notes), '')
    from public.crm_customers d
   where k.id = p_keep and d.id = p_drop;
  delete from public.crm_customers where id = p_drop;
end $$;
revoke all on function public.crm_merge_customers(uuid, uuid) from public, anon;
grant execute on function public.crm_merge_customers(uuid, uuid) to authenticated;

-- ------------------------------------------------------------------ statistics

create or replace view public.crm_order_money with (security_invoker = true) as
select o.*,
       case
         when o.status = 'cancelled' or o.paid_in_full or o.payment_mode = 'prepaid' then 0
         when o.payment_mode = 'deposit' and o.deposit_currency = 'IQD'
           then coalesce(o.balance_due, greatest(o.total_iqd - coalesce(o.deposit_amount, 0), 0))
         when o.payment_mode = 'cod' then o.total_iqd
       end as due_iqd,
       case
         when o.status = 'cancelled' or o.paid_in_full or o.payment_mode = 'prepaid' then 0
         when o.payment_mode = 'deposit' and o.deposit_currency = 'USD'
           then coalesce(o.balance_due, greatest(o.total_usd - coalesce(o.deposit_amount, 0), 0))
         when o.payment_mode = 'cod' then o.total_usd
       end as due_usd
  from public.crm_orders o;


-- ------------------------------------------------------------------ profit
-- Gross margin before international freight and customs: what the customer pays, less what the
-- store charged and US shipping to our warehouse. Dinars convert at the order's rate.
-- US shipping: what staff entered for a store in the order; otherwise the same store rule the
-- website quote uses (fee under the free-shipping threshold), marked as an estimate.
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
       coalesce(p.orders_missing_cost, 0) as orders_missing_cost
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
           count(*) filter (where status <> 'cancelled' and profit_usd is null) as orders_missing_cost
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
       count(*) filter (where o.status <> 'cancelled' and p.profit_usd is null) as orders_missing_cost
  from public.crm_orders o
  left join firsts f on f.customer_id = o.customer_id
  left join public.crm_order_profit p on p.order_id = o.id
 where o.order_date is not null
 group by 1;

create or replace view public.crm_store_stats with (security_invoker = true) as
select coalesce(i.store_host, 'unknown') as store_host,
       count(*) as items,
       count(distinct i.order_id) as orders,
       count(distinct o.customer_id) as customers,
       coalesce(sum(i.line_total) filter (where i.currency = 'USD'), 0) as total_usd,
       coalesce(sum(i.line_total) filter (where i.currency = 'IQD'), 0) as total_iqd
  from public.crm_order_items i
  join public.crm_orders o on o.id = i.order_id
 where i.status <> 'cancelled'
 group by 1;

-- Customers that may be the same person: same name written another way, or the same words in another order.
create or replace view public.crm_duplicate_candidates with (security_invoker = true) as
with k as (
  select c.id, c.code, c.display_name, c.phone,
         public.crm_name_key(c.display_name) as nk,
         (select string_agg(w, ' ' order by w) from regexp_split_to_table(public.crm_name_key(c.display_name), ' ') w) as sorted_key
    from public.crm_customers c
)
select a.id as a_id, a.code as a_code, a.display_name as a_name, a.phone as a_phone,
       b.id as b_id, b.code as b_code, b.display_name as b_name, b.phone as b_phone,
       case when a.nk = b.nk then 'same_name'
            when a.sorted_key = b.sorted_key then 'same_words'
            else 'same_letters' end as reason
  from k a
  join k b on a.id < b.id and (a.nk = b.nk or a.sorted_key = b.sorted_key
                              or replace(a.nk, ' ', '') = replace(b.nk, ' ', ''))
 where not exists (select 1 from public.crm_not_duplicates n where n.a = a.id and n.b = b.id);

revoke all on public.crm_order_money, public.crm_order_profit, public.crm_customer_stats, public.crm_monthly,
  public.crm_store_stats, public.crm_duplicate_candidates from anon;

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

-- ------------------------------------------------------------------ international costs (see 20261217100000_crm_intl_costs.sql)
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
