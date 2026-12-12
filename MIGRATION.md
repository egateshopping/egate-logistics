# Moving Egate off Lovable Cloud

Target: GitHub (this repo) → Cloudflare Pages (the app) + Supabase project `bmyrmlsqlxdmpiznjqbb` (egate.org account).

## What changed on this branch (`own-backend`)
- `supabase/functions/identify-product-image`: calls OpenAI directly (`OPENAI_API_KEY`, optional `OPENAI_MODEL`, default gpt-4o-mini) instead of the Lovable AI gateway.
- `supabase/functions/quote` + migration `20261212010000_public_quote.sql`: public landed-price quote for the marketing site, priced with the same rule as the admin order card (volumetric ÷ 139, $10/lb, $8 under 0.5 lb, 10% customs, $2 fee), all read from `app_settings`; 10 quotes per visitor per 10 minutes.
- `supabase/config.toml` points at `bmyrmlsqlxdmpiznjqbb`.
- `.env` is no longer committed; `.env.example` lists the two public values the build needs.
- `public/_redirects` makes deep links work on Cloudflare Pages.
- `package-lock.json` brought back in sync with `package.json` (`npm ci` failed before).

## Steps
1. **Database:** apply every file in `supabase/migrations/` in order to `bmyrmlsqlxdmpiznjqbb`
   (`supabase link --project-ref bmyrmlsqlxdmpiznjqbb && supabase db push`).
2. **Secrets** (Dashboard > Edge Functions > Secrets, typed by the owner):
   `SCRAPEDO_TOKEN` (or `SCRAPINGDOG_API_KEY`), `EASYPARSER_API_KEY` (Amazon package size), `TRACK17_API_KEY`, `OPENAI_API_KEY`, `RATE_SALT`.
3. **Functions:** `supabase functions deploy` (auto-ship, extract-product-weight, fetch-metadata,
   identify-product-image, quote, track-shipment).
4. **Auth:** Dashboard > Authentication > URL configuration: site URL and redirect URLs of the new domain.
5. **Data:** export users, orders, profiles, wallets and shipments from Lovable Cloud, or start fresh.
6. **App hosting:** Cloudflare Pages > connect this repo, build `npm run build`, output `dist`,
   env vars `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.
7. **First admin:** after signing up, insert a row in `user_roles` with role `admin` for that user.

## Still to decide
- `src/hooks/useAppSettings.ts` prices in IQD from actual weight only, while the admin order card
  uses volumetric weight; the two should become one rule.

## Weights v2 (`20261213000000_weights_v2.sql`)
- `product_memory` is the warehouse's record: the admin order card has a "Weighed and measured at the warehouse"
  box; ticking it saves weight and box to `product_memory` under the link's key (`product_url_key()`:
  amazon:ASIN, ebay:ITEM, else host+path). The quote uses it first, also for the same Amazon ASIN reached from another link.
- The quote then tries: cached reading, the Amazon link's package data, the same product found on Amazon through a
  Google search (Scrapingdog), sizes in search snippets, keyword categories in `category_defaults`, and only then
  asks OpenAI to pick one of those categories.
- Estimates carry a ceiling: chargeable weight × (1 + `quote_safety_margin`, default 0.15).
- `weight_estimate_accuracy` (SQL editor) compares each estimate with the weight later measured.
- Adds `orders.deposit_paid`, `orders.remaining_amount`, `orders.payment_notes`, `profiles.is_loyal`,
  `profiles.customer_notes`, which the app used but no migration created.
