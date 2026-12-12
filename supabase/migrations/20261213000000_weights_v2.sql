-- Weights v2: the warehouse's real measurements become the source of truth,
-- finer product categories with realistic boxes, and a safety margin for estimates.

-- 0. Columns the app already uses that were never in a migration (they lived only in the old database)
alter table public.orders add column if not exists deposit_paid numeric default 0;
alter table public.orders add column if not exists remaining_amount numeric default 0;
alter table public.orders add column if not exists payment_notes text;
alter table public.profiles add column if not exists is_loyal boolean default false;
alter table public.profiles add column if not exists customer_notes text;

-- 1. One key per product link, the same rule in SQL and in the quote function:
--    Amazon -> amazon:ASIN, eBay -> ebay:ITEM, otherwise host + path (no www, query or trailing slash)
create or replace function public.product_url_key(u text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  host text;
  path text;
  m text[];
begin
  if u is null or u = '' then return null; end if;
  host := lower(substring(u from '^[a-zA-Z]+://([^/?#]+)'));
  path := coalesce(substring(u from '^[a-zA-Z]+://[^/?#]+([^?#]*)'), '');
  host := regexp_replace(coalesce(host, ''), '^www\.', '');
  if host like 'amazon.%' or host like '%.amazon.%' then
    m := regexp_match(path, '/(?:dp|gp/product|gp/aw/d)/([A-Za-z0-9]{10})');
    if m is not null then return 'amazon:' || upper(m[1]); end if;
  end if;
  if host like 'ebay.%' or host like '%.ebay.%' then
    m := regexp_match(path, '/itm/(?:[^/]+/)?([0-9]{9,15})');
    if m is not null then return 'ebay:' || m[1]; end if;
  end if;
  return lower(host || regexp_replace(path, '/+$', ''));
end;
$$;

-- 2. Product memory: measured at the warehouse, reused when the same product is ordered again
alter table public.product_memory add column if not exists url_key text;
alter table public.product_memory add column if not exists asin text;
alter table public.product_memory add column if not exists store text;
alter table public.product_memory add column if not exists source text not null default 'warehouse';
alter table public.product_memory add column if not exists measured_at timestamptz default now();
alter table public.product_memory add column if not exists measured_by uuid;
alter table public.product_memory add column if not exists order_id uuid;
update public.product_memory set url_key = public.product_url_key(url) where url_key is null;
create unique index if not exists product_memory_url_key on public.product_memory (url_key);
create index if not exists product_memory_asin on public.product_memory (asin) where asin is not null;

create or replace function public.fill_product_memory_keys()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.url_key := coalesce(new.url_key, public.product_url_key(new.url));
  if new.asin is null and new.url_key like 'amazon:%' then
    new.asin := substring(new.url_key from 8);
  end if;
  new.store := coalesce(new.store, regexp_replace(lower(substring(new.url from '^[a-zA-Z]+://([^/?#]+)')), '^www\.', ''));
  return new;
end;
$$;
drop trigger if exists fill_product_memory_keys on public.product_memory;
create trigger fill_product_memory_keys
  before insert or update on public.product_memory
  for each row execute function public.fill_product_memory_keys();

-- 3. Reading cache for store pages and cross-store lookups
alter table public.product_cache add column if not exists url_key text;
create index if not exists product_cache_url_key on public.product_cache (url_key);
alter table public.quote_requests add column if not exists url_key text;

-- 4. Finer categories with the box they usually ship in (inches, pounds) and title keywords
alter table public.category_defaults add column if not exists keywords text[] not null default '{}';
alter table public.category_defaults add column if not exists label_en text;
alter table public.category_defaults add column if not exists label_ar text;

insert into public.category_defaults (category_name, label_en, label_ar, default_weight_lbs, default_length, default_width, default_height, keywords) values
  ('sneakers',      'Sneakers',              'حذاء رياضي',        2.8, 14, 10, 5,  '{sneaker,sneakers,running shoe,running shoes,trainer,trainers,air force,air max,jordan,ultraboost,basketball shoe,tennis shoe}'),
  ('shoes',         'Shoes',                 'حذاء',              2.6, 13, 9, 5,   '{shoe,shoes,loafer,loafers,oxford,derby,moccasin,clog,clogs}'),
  ('heels',         'Heels',                 'كعب عالٍ',          2.0, 12, 8, 5,   '{heel,heels,pump,pumps,stiletto}'),
  ('boots',         'Boots',                 'جزمة',              4.5, 15, 12, 6,  '{boot,boots,chelsea}'),
  ('sandals',       'Sandals and slides',    'صندل',              1.2, 12, 8, 4,   '{sandal,sandals,slide,slides,flip flop,flip-flop,slipper,slippers}'),
  ('tshirt',        'T-shirt or polo',       'تيشيرت',            0.5, 12, 10, 1.5,'{t-shirt,tshirt,tee,polo,tank top,camisole}'),
  ('shirt',         'Shirt or blouse',       'قميص',              0.7, 12, 10, 2,  '{shirt,blouse,button-down,button down}'),
  ('pants',         'Jeans or trousers',     'بنطلون',            1.6, 13, 11, 2.5,'{jeans,jean,pants,trousers,chinos,leggings,joggers}'),
  ('shorts',        'Shorts',                'شورت',              0.6, 11, 9, 2,   '{shorts,short}'),
  ('hoodie',        'Hoodie or sweater',     'هودي أو كنزة',      1.6, 14, 12, 3,  '{hoodie,sweatshirt,sweater,cardigan,pullover,fleece}'),
  ('jacket',        'Jacket or coat',        'جاكيت أو معطف',     3.0, 16, 13, 4,  '{jacket,coat,parka,puffer,blazer,windbreaker,vest}'),
  ('dress',         'Dress',                 'فستان',             1.0, 13, 10, 2,  '{dress,gown,abaya,jumpsuit}'),
  ('underwear',     'Underwear and socks',   'ملابس داخلية وجوارب', 0.4, 9, 7, 2,  '{bra,bralette,panty,panties,underwear,boxer,boxers,brief,briefs,socks,lingerie,pajama,pajamas}'),
  ('handbag',       'Handbag',               'حقيبة يد',          2.2, 16, 12, 7,  '{handbag,tote,purse,crossbody,clutch,satchel,shoulder bag}'),
  ('backpack',      'Backpack',              'حقيبة ظهر',         2.5, 18, 13, 6,  '{backpack,rucksack,duffel,luggage}'),
  ('wallet',        'Wallet',                'محفظة',             0.5, 7, 5, 2,    '{wallet,card holder,cardholder,belt}'),
  ('perfume',       'Perfume',               'عطر',               1.1, 7, 5, 4,    '{perfume,eau de parfum,eau de toilette,edp,edt,cologne,fragrance,parfum,body mist}'),
  ('beauty',        'Makeup and skincare',   'مكياج وعناية',      0.6, 7, 5, 4,    '{lipstick,foundation,serum,cream,moisturizer,mascara,makeup,concealer,cleanser,sunscreen,lotion,shampoo,conditioner}'),
  ('vitamins',      'Vitamins',              'فيتامينات',         0.9, 7, 5, 5,    '{vitamin,vitamins,supplement,capsules,softgels,gummies,tablets,omega,collagen,probiotic}'),
  ('protein',       'Protein powder',        'بروتين',            5.5, 12, 9, 9,   '{protein,whey,mass gainer,isolate,casein}'),
  ('phone',         'Phone',                 'هاتف',              1.3, 8, 5, 3,    '{iphone,smartphone,phone,galaxy s,pixel}'),
  ('earbuds',       'Earbuds',               'سماعات أذن',        0.6, 6, 5, 3,    '{earbuds,airpods,earphones,in-ear}'),
  ('headphones',    'Headphones',            'سماعات رأس',        1.6, 10, 8, 4,   '{headphones,headset,over-ear}'),
  ('laptop',        'Laptop',                'لابتوب',            6.5, 19, 13, 4,  '{laptop,macbook,notebook,chromebook}'),
  ('tablet',        'Tablet',                'جهاز لوحي',         2.2, 13, 9, 3,   '{ipad,tablet,kindle,e-reader}'),
  ('watch',         'Watch',                 'ساعة',              0.9, 6, 5, 4,    '{watch,smartwatch,apple watch,timepiece}'),
  ('sunglasses',    'Sunglasses',            'نظارة',             0.5, 8, 4, 3,    '{sunglasses,eyeglasses,glasses,eyewear}'),
  ('jewelry',       'Jewelry',               'مجوهرات',           0.3, 5, 4, 2,    '{ring,necklace,bracelet,earrings,earring,pendant,jewelry}'),
  ('toy',           'Toy',                   'لعبة',              2.0, 12, 10, 6,  '{toy,toys,lego,doll,puzzle,action figure}'),
  ('auto_part',     'Car part (small)',      'قطعة سيارة صغيرة',  4.0, 10, 8, 5,   '{filter,spark plug,brake pad,brake pads,sensor,wiper,headlight,bulb}'),
  ('other',         'Other',                 'أخرى',              2.0, 12, 10, 6,  '{}')
on conflict (category_name) do update set
  label_en = excluded.label_en, label_ar = excluded.label_ar,
  default_weight_lbs = excluded.default_weight_lbs, default_length = excluded.default_length,
  default_width = excluded.default_width, default_height = excluded.default_height, keywords = excluded.keywords;

-- 5. Estimates are quoted with a guaranteed ceiling: chargeable weight × (1 + margin)
insert into public.app_settings (key, value) values ('quote_safety_margin', '0.15')
on conflict (key) do nothing;

-- 6. Customers cannot set their own loyalty flag or the team's notes about them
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
    new.is_loyal := false;
    new.customer_notes := null;
    return new;
  end if;
  if new.wallet_balance is distinct from old.wallet_balance
     or new.is_verified is distinct from old.is_verified
     or new.is_loyal is distinct from old.is_loyal
     or new.customer_notes is distinct from old.customer_notes
     or new.user_id is distinct from old.user_id then
    raise exception 'This field is managed by Egate' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- 7. How good the estimates are: each estimated quote against the weight later measured at the warehouse
create or replace view public.weight_estimate_accuracy
with (security_invoker = true) as
select distinct on (q.url_key)
  q.url_key,
  q.weight_source as estimated_from,
  (q.breakdown -> 'weight' ->> 'chargeable_lb')::numeric / nullif(q.quantity, 0) as estimated_chargeable_lb,
  greatest(m.weight, coalesce(m.length_in * m.width_in * m.height_in, 0)
           / coalesce((select value::numeric from public.app_settings where key = 'volumetric_divisor'), 139)) as measured_chargeable_lb,
  round(100 * ((q.breakdown -> 'weight' ->> 'chargeable_lb')::numeric / nullif(q.quantity, 0)
        / nullif(greatest(m.weight, coalesce(m.length_in * m.width_in * m.height_in, 0)
           / coalesce((select value::numeric from public.app_settings where key = 'volumetric_divisor'), 139)), 0) - 1), 1) as error_pct,
  q.created_at as quoted_at,
  m.measured_at
from public.quote_requests q
join public.product_memory m on m.url_key = q.url_key and m.source = 'warehouse'
where q.weight_source is distinct from 'confirmed' and q.breakdown ? 'weight'
order by q.url_key, q.created_at desc;

revoke all on public.weight_estimate_accuracy from anon, authenticated;
revoke execute on function public.fill_product_memory_keys() from public, anon, authenticated;
