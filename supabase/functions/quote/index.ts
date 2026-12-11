// Public landed-price quote for the Egate Shopping site.
// Uses the platform's own engines, in this order (deterministic first, AI never needed here):
//   1. product_memory: a weight the team confirmed for this link
//   2. product_cache: an earlier reading of this link (14 days)
//   3. extract-product-weight: Scrapingdog for Amazon, page text elsewhere, category defaults last
//   4. fetch-metadata: title, picture and price from the per-store handlers
// The price uses the same rule as AdminOrderCard.calcPricing, so the site and the invoice agree:
//   chargeable = max(actual, L×W×H ÷ volumetric_divisor) per unit × quantity
//   shipping = chargeable < 0.5 lb ? min_shipping : chargeable × shipping_rate_per_lb
//   customs = item cost × customs_rate%, total = item + shipping + customs + service_fee
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SUPABASE_URL, SERVICE_KEY);
const RATE_LIMIT = 10, RATE_WINDOW_MIN = 10, CACHE_DAYS = 14;
const DEFAULTS: Record<string, number> = {
  shipping_rate_per_lb: 10, min_shipping: 8, customs_rate: 10, service_fee: 2,
  volumetric_divisor: 139, quote_rounding_step_lb: 0, market_rate: 1500,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const r2 = (n: number) => Math.round(n * 100) / 100;

async function sha256(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function callFunction(name: string, body: unknown) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  }).catch(() => null);
  if (!res || !res.ok) return null;
  return await res.json().catch(() => null);
}

// store pages often return HTML entities in titles (&#x27; &amp; ...)
const decode = (t: string | null) => t && t
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

const num = (v: unknown) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let url: string, quantity: number;
  try {
    const body = await req.json();
    url = String(body.url ?? "").trim();
    quantity = Math.min(20, Math.max(1, parseInt(body.quantity ?? 1) || 1));
    if (!/^https?:$/.test(new URL(url).protocol)) throw new Error();
  } catch {
    return json({ error: "invalid_link" }, 400);
  }

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
  const clientHash = await sha256(`${Deno.env.get("RATE_SALT") ?? "egate"}:${ip}`);
  const since = new Date(Date.now() - RATE_WINDOW_MIN * 60_000).toISOString();
  const { count } = await db.from("quote_requests").select("id", { count: "exact", head: true })
    .eq("client_hash", clientHash).gte("created_at", since);
  if ((count ?? 0) >= RATE_LIMIT) return json({ error: "too_many_requests" }, 429);

  const { data: rows } = await db.from("app_settings").select("key, value");
  const s = { ...DEFAULTS };
  for (const r of rows ?? []) { const n = parseFloat(r.value); if (r.key in s && Number.isFinite(n)) s[r.key] = n; }

  // ---- weight and box
  let weight: number | null = null, dims: [number, number, number] | null = null;
  let source = "", category: string | null = null, title: string | null = null;
  let price: number | null = null, image: string | null = null;

  const { data: memory } = await db.from("product_memory").select("product_title, weight, price, image_url").eq("url", url).maybeSingle();
  if (memory?.weight) {
    weight = Number(memory.weight); source = "confirmed";
    title = memory.product_title; price = num(memory.price); image = memory.image_url;
  }
  const { data: cached } = await db.from("product_cache").select("*").eq("url", url).maybeSingle();
  const fresh = cached && Date.now() - new Date(cached.updated_at).getTime() < CACHE_DAYS * 86_400_000;
  if (fresh && cached.length_in) dims = [Number(cached.length_in), Number(cached.width_in), Number(cached.height_in)];
  if (fresh && weight === null && cached.weight_lbs) { weight = Number(cached.weight_lbs); source = "cache"; image ??= cached.image_url; }

  const [meta, est] = await Promise.all([
    title && price ? null : callFunction("fetch-metadata", { url }),
    weight !== null && dims ? null : callFunction("extract-product-weight", { url, productName: title ?? "" }),
  ]);
  if (meta && meta.title !== "Manual Entry Required") {
    title ??= meta.title ?? null; price ??= num(meta.price); image ??= meta.image ?? null;
  }
  if (est && !est.error) {
    if (weight === null && est.weightLbs) { weight = Number(est.weightLbs); source = est.confidence === "high" ? "store" : "category"; }
    if (!dims && est.lengthInch) dims = [Number(est.lengthInch), Number(est.widthInch), Number(est.heightInch)];
    category = est.category ?? null; price ??= num(est.price); title ??= est.productName ?? null;
    if (!fresh) {
      await db.from("product_cache").upsert({
        url, weight_lbs: est.weightLbs ?? null, length_in: est.lengthInch ?? null, width_in: est.widthInch ?? null,
        height_in: est.heightInch ?? null, image_url: image, updated_at: new Date().toISOString(),
      }, { onConflict: "url" });
    }
  }

  // ---- price, same rule as the order card
  const needsReview = price === null || weight === null || !dims;
  title = decode(title);
  let out: Record<string, unknown> = { title, image, quantity, needs_review: needsReview };
  if (!needsReview) {
    const volumetric = dims![0] * dims![1] * dims![2] / s.volumetric_divisor;
    let chargeable = Math.max(weight!, volumetric) * quantity;
    if (s.quote_rounding_step_lb > 0) chargeable = Math.ceil(chargeable / s.quote_rounding_step_lb - 1e-9) * s.quote_rounding_step_lb;
    const shipping = chargeable < 0.5 ? s.min_shipping : chargeable * s.shipping_rate_per_lb;
    const item = price! * quantity;
    const customs = item * s.customs_rate / 100;
    const total = item + shipping + customs + s.service_fee;
    out = {
      ...out,
      weight: { actual_lb: r2(weight! * quantity), volumetric_lb: r2(volumetric * quantity), chargeable_lb: r2(chargeable),
                source, category, estimated: source !== "confirmed" && source !== "store" },
      lines: { product_usd: r2(item), shipping_usd: r2(shipping), customs_usd: r2(customs), fee_usd: r2(s.service_fee) },
      total_usd: r2(total),
      total_iqd: Math.round(total * s.market_rate / 250) * 250,
    };
  }
  const { data: q } = await db.from("quote_requests").insert({ url, quantity, weight_source: source || null, breakdown: out, client_hash: clientHash }).select("id").single();
  return json({ quote_id: q?.id ?? null, ...out });
});
