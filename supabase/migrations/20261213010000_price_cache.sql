-- Prices change often, so they are cached separately from weights (the quote keeps them about a day and a half)
alter table public.product_cache add column if not exists price_usd numeric;
alter table public.product_cache add column if not exists price_source text;
alter table public.product_cache add column if not exists price_at timestamptz;
