-- Destination countries: currency and exchange rate per country, and optional price overrides per market.
-- A null override means the global value in app_settings applies (the same price everywhere to start).
create table if not exists public.countries (
  code text primary key check (code ~ '^[A-Z]{2}$'),
  name_en text not null,
  name_ar text not null,
  currency text not null,
  currency_en text not null,
  currency_ar text not null,
  usd_rate numeric not null check (usd_rate > 0),   -- units of local currency per 1 US dollar
  decimals integer not null default 2,
  round_to numeric,                                -- e.g. 250 for Iraqi dinars
  shipping_rate_per_lb numeric,
  min_shipping numeric,
  customs_rate numeric,                            -- percent, customs and import taxes together
  service_fee numeric,
  is_active boolean not null default true,
  sort integer not null default 100,
  rate_note text,
  updated_at timestamptz not null default now()
);
alter table public.countries enable row level security;
drop policy if exists "Anyone can read active countries" on public.countries;
create policy "Anyone can read active countries" on public.countries for select using (is_active);
drop policy if exists "Admins can manage countries" on public.countries;
create policy "Admins can manage countries" on public.countries for all to authenticated
  using (public.has_role(auth.uid(), 'admin')) with check (public.has_role(auth.uid(), 'admin'));

insert into public.countries (code, name_en, name_ar, currency, currency_en, currency_ar, usd_rate, decimals, round_to, sort, rate_note) values
  ('AE', 'United Arab Emirates', 'الإمارات', 'AED', 'AED', 'درهم', 3.6725, 2, null, 10, 'pegged to the US dollar'),
  ('SA', 'Saudi Arabia',         'السعودية', 'SAR', 'SAR', 'ريال', 3.75,   2, null, 20, 'pegged to the US dollar'),
  ('QA', 'Qatar',                'قطر',      'QAR', 'QAR', 'ريال', 3.64,   2, null, 30, 'pegged to the US dollar'),
  ('IQ', 'Iraq',                 'العراق',   'IQD', 'IQD', 'دينار', 1500,  0, 250,  40, 'market rate, set by the admin'),
  ('KW', 'Kuwait',               'الكويت',   'KWD', 'KWD', 'دينار', 0.307, 3, null, 50, 'basket peg, check before use'),
  ('BH', 'Bahrain',              'البحرين',  'BHD', 'BHD', 'دينار', 0.376, 3, null, 60, 'pegged to the US dollar'),
  ('OM', 'Oman',                 'عُمان',    'OMR', 'OMR', 'ريال', 0.3845, 3, null, 70, 'pegged to the US dollar')
on conflict (code) do nothing;
