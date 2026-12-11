-- Public landed-price quotes for the marketing site (egate v5).
-- Read and written only by the `quote` edge function with the service role.
create table if not exists public.quote_requests (
  id uuid primary key default gen_random_uuid(),
  url text not null,
  quantity integer not null default 1 check (quantity between 1 and 20),
  weight_source text,
  breakdown jsonb not null default '{}'::jsonb,
  client_hash text not null,
  created_at timestamptz not null default now()
);
create index if not exists quote_requests_client_time on public.quote_requests (client_hash, created_at desc);
alter table public.quote_requests enable row level security;
-- no policies: only the service role reaches this table

-- Settings the quote reads; the order card's current constants are the defaults.
insert into public.app_settings (key, value) values
  ('volumetric_divisor', '139'),
  ('quote_rounding_step_lb', '0')
on conflict (key) do nothing;
