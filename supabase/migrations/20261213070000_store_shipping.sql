-- US shipping from the store to our warehouse. A listing's own shipping figure (eBay) is used when the page gives one;
-- otherwise the store's rule: free over a threshold, else its fee. The '*' row applies to stores with no rule.
-- Figures are the stores' published standard-shipping terms for signed-in members where membership is free,
-- checked on the date shown; the admin edits them on the Countries & team page.
create table if not exists public.store_shipping (
  host text primary key,                 -- 'nike.com', or '*' for every other store
  name text not null,
  fee_usd numeric,                       -- fee under the threshold; null = the '*' fee
  free_over_usd numeric,                 -- order value for free standard shipping; null = no threshold
  note text,
  source_url text,
  checked_at date,
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.store_shipping enable row level security;
drop policy if exists "Admins manage store shipping" on public.store_shipping;
create policy "Admins manage store shipping" on public.store_shipping for all to authenticated
  using (public.has_role(auth.uid(), 'admin')) with check (public.has_role(auth.uid(), 'admin'));

insert into public.store_shipping (host, name, fee_usd, free_over_usd, note, source_url, checked_at) values
  ('*', 'Other stores', 8, null, 'Initial estimate until the store has its own rule', null, current_date),
  ('nike.com', 'Nike', 5, 50, 'Members: free from $50, $5 below', 'https://www.nike.com/us/help/a/shipping-delivery', current_date),
  ('adidas.com', 'adidas', 0, null, 'adiClub members (free to join): free standard shipping', 'https://www.adidas.com/us/adiClub', current_date),
  ('amazon.com', 'Amazon', null, 35, 'Non-Prime: free from $35 on eligible items; 0 if we buy with Prime', null, current_date),
  ('walmart.com', 'Walmart', null, 35, 'Free from $35; 0 with Walmart+', null, current_date),
  ('target.com', 'Target', null, 35, 'Free from $35', null, current_date),
  ('bestbuy.com', 'Best Buy', null, 35, 'Free from $35', null, current_date),
  ('ebay.com', 'eBay', null, null, 'Each listing sets its own shipping; read from the listing when shown', null, current_date)
on conflict (host) do nothing;

-- the listing's own shipping figure is cached with its price
alter table public.product_cache add column if not exists shipping_usd numeric;
