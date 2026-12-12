// Public landed-price quote for the Egate Shopping site.
//
// Where the weight and box come from, best first (deterministic first, AI only to pick a category):
//   1. confirmed  product_memory: weighed and measured at our warehouse (same link, or same Amazon ASIN)
//   2. cache      product_cache: an earlier reading of this link (30 days)
//   3. store      Amazon link: the provider's Amazon API (Scrape.do or Scrapingdog), package dimensions and weight
//   4. other_store any other link: find the same product on Amazon through a Google search,
//                 then read its package data; failing that, weights and sizes in the search snippets
//   5. category   title keywords against category_defaults (realistic shipping boxes)
//   6. ai         OpenAI only picks one of our categories when no keyword matches; the numbers stay ours
//
// Product price: the store page (per-store handlers), Amazon's API, the page through Scrapingdog's proxy
// when the store blocks direct reads, then a search result from the same store; cached 36 hours.
//
// Price, same rule as AdminOrderCard.calcPricing:
//   chargeable = max(actual, L×W×H ÷ volumetric_divisor) per unit × quantity
//   shipping   = chargeable < 0.5 lb ? min_shipping : chargeable × shipping_rate_per_lb
//   customs    = item × customs_rate %, total = item + shipping + customs + service_fee
// Anything not confirmed is also quoted with a ceiling: chargeable × (1 + quote_safety_margin).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
// Scraping provider: Scrape.do (SCRAPEDO_TOKEN) is used when set, otherwise Scrapingdog (SCRAPINGDOG_API_KEY)
const SCRAPEDO = Deno.env.get("SCRAPEDO_TOKEN") ?? "";
const SCRAPINGDOG = Deno.env.get("SCRAPINGDOG_API_KEY") ?? "";
const HAS_PROVIDER = !!(SCRAPEDO || SCRAPINGDOG);
// Easyparser: Amazon package dimensions and shipping weight by ASIN (Amazon's own logistics figures)
const EASYPARSER = Deno.env.get("EASYPARSER_API_KEY") ?? "";
const errText = async (res: Response | null) => res ? `${res.status}${res.ok ? "" : " " + (await res.clone().text()).slice(0, 200)}` : "no response";
const OPENAI = Deno.env.get("OPENAI_API_KEY") ?? "";
const db = createClient(SUPABASE_URL, SERVICE_KEY);

// Paid calls reserve their credits first; past the day's or month's cap set in the admin page the call is skipped
// and the quote falls back to the next source (a category estimate at worst). Scrape.do: plugin 1, Google 10,
// premium proxy 10 credits. Easyparser: 1 credit a request.
async function reserve(provider: string, credits: number) {
  const { data, error } = await db.rpc("reserve_credits", { p_provider: provider, p_credits: credits });
  if (error) { console.log(`reserve ${provider}: ${error.message}`); return true; }
  if (!data) console.log(`reserve ${provider}: cap reached, skipped`);
  return data === true;
}
const scrapedoPaid = (credits: number) => SCRAPEDO ? reserve("scrapedo", credits) : Promise.resolve(true);
const RATE_LIMIT = 10, RATE_WINDOW_MIN = 10, CACHE_DAYS = 30, ESTIMATE_DAYS = 7, PRICE_HOURS = 36;
// Usually not returnable once bought: hygiene and fragrance items, and most eBay listings
const NON_RETURNABLE_CATEGORIES = new Set(["perfume", "beauty", "underwear"]);
const NON_RETURNABLE_STORE = /(^|\.)ebay\./;

const DEFAULTS: Record<string, number> = {
  shipping_rate_per_lb: 10, min_shipping: 8, customs_rate: 10, service_fee: 2,
  volumetric_divisor: 139, quote_rounding_step_lb: 0, quote_safety_margin: 0.15, market_rate: 1500,
};

type Box = { weight: number | null; dims: [number, number, number] | null };
type Category = { category_name: string; default_weight_lbs: number; default_length: number; default_width: number; default_height: number; keywords: string[] };

// Every quote gets one time budget so a slow store or provider can never keep the visitor waiting
const QUOTE_BUDGET_MS = 28000;
const left = (dl: number) => dl - Date.now();
const within = (dl: number, cap: number) => AbortSignal.timeout(Math.max(500, Math.min(cap, left(dl))));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const r2 = (n: number) => Math.round(n * 100) / 100;

async function sha256(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Same rule as public.product_url_key() in the database
function urlKey(raw: string) {
  const u = new URL(raw);
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const path = u.pathname;
  if (/(^|\.)amazon\./.test(host)) {
    const m = path.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Za-z0-9]{10})/);
    if (m) return `amazon:${m[1].toUpperCase()}`;
  }
  if (/(^|\.)ebay\./.test(host)) {
    const m = path.match(/\/itm\/(?:[^/]+\/)?([0-9]{9,15})/);
    if (m) return `ebay:${m[1]}`;
  }
  return (host + path.replace(/\/+$/, "")).toLowerCase();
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

const toLb = (v: number, unit: string) => {
  const u = unit.toLowerCase();
  if (u.startsWith("k")) return v * 2.20462;
  if (u === "g" || u.startsWith("gram")) return v / 453.592;
  if (u.startsWith("o")) return v / 16;
  return v;
};

// "13.5 x 9.2 x 5 inches; 2.1 Pounds", "35 x 23 x 13 cm; 900 Grams", 'Size: 3.9" x 3.9" x 3.5"', "Weight: 304 g"
function parseBox(text: string): Box {
  const n = String.raw`(\d+(?:\.\d+)?)`;
  const u = String.raw`\s*(?:"|''|in\.?|inch(?:es)?|cm|mm|centimeters)?\s*`;
  const d = text.match(new RegExp(`${n}${u}[x×*]\\s*${n}${u}[x×*]\\s*${n}\\s*("|''|in\\b|inch(?:es)?|cm|mm|centimeters)?`, "i"));
  const w = text.match(/(\d+(?:\.\d+)?)\s*(pounds|pound|lbs|lb|ounces|ounce|oz|kilograms|kg|grams|gram|g)\b/i);
  let dims: [number, number, number] | null = null;
  if (d) {
    const unit = (d[4] ?? text.match(/\b(cm|mm|centimeters|inches|inch)\b/i)?.[1] ?? "in").toLowerCase();
    const k = unit.startsWith("mm") ? 25.4 : unit.startsWith("c") ? 2.54 : 1;
    dims = [+d[1] / k, +d[2] / k, +d[3] / k];
  }
  const weight = w ? toLb(parseFloat(w[1]), w[2]) : null;
  const sane = (weight === null || (weight > 0.02 && weight < 150)) && (!dims || dims.every((x) => x > 0.2 && x < 80));
  return sane ? { weight, dims } : { weight: null, dims: null };
}

// Amazon product: prefer the package rows (what actually ships) over the product rows
async function amazonPackage(asin: string, dl: number) {
  if (!HAS_PROVIDER || left(dl) < 3000 || !(await scrapedoPaid(1))) return null;
  const endpoint = SCRAPEDO
    ? `https://api.scrape.do/plugin/amazon/pdp?token=${SCRAPEDO}&asin=${asin}&geocode=US&include_html=true`
    : `https://api.scrapingdog.com/amazon/product?api_key=${SCRAPINGDOG}&domain=com&asin=${asin}&country=us`;
  const res = await fetch(endpoint, { signal: within(dl, 20000) }).catch(() => null);
  console.log(`amazon ${asin}: ${await errText(res)}`);
  if (!res || !res.ok) return null;
  const p = await res.json().catch(() => null);
  if (!p) return null;
  const rows: [string, string][] = [];
  // tables come as {"Item Weight": "1.1 Pounds"} or as [{name: "Item Weight", value: "1.1 Pounds"}]
  const collect = (o: unknown, depth = 0) => {
    if (!o || typeof o !== "object" || depth > 4) return;
    if (Array.isArray(o)) { for (const x of o) collect(x, depth + 1); return; }
    const r = o as Record<string, unknown>;
    const label = r.name ?? r.key ?? r.label ?? r.title;
    const value = r.value ?? r.val ?? r.text;
    if (typeof label === "string" && (typeof value === "string" || typeof value === "number")) {
      rows.push([label.toLowerCase(), String(value)]);
      return;
    }
    for (const [k, v] of Object.entries(r)) {
      if (typeof v === "string" || typeof v === "number") rows.push([k.toLowerCase().replace(/_/g, " "), String(v)]);
      else if (v && typeof v === "object") collect(v, depth + 1);
    }
  };
  console.log(`amazon ${asin} keys: ${Object.keys(p).join(",").slice(0, 300)}`);
  for (const k of ["product_information", "product_details", "technical_details", "specifications", "additional_details",
                   "details", "product_overview", "item_details", "attributes", "dimensions", "weight", "item_weight"]) {
    if (p[k] !== undefined) collect(typeof p[k] === "object" ? p[k] : { [k]: p[k] });
  }
  // Not every product has a parsed spec table: read the spec rows from the page HTML when it came along
  if (!rows.some(([k]) => /dimension|weight|^size$/.test(k))) {
    const html = Object.values(p).find((v) => typeof v === "string" && v.length > 20000) as string | undefined;
    if (html) {
      const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#8206;|&#8207;|&lrm;|&rlm;|\u200e|\u200f/g, " ").replace(/\s+/g, " ");
      const re = /(Package Dimensions|Product Dimensions|Item Dimensions(?: L x W x H)?|Item Package Dimensions(?: L x W x H)?|Item Weight|Package Weight|Shipping Weight|Size|Weight)\s*:?\s*(\d[^:]{2,60}?)(?=\s+(?:Package|Product|Item|Size|Weight|Shipping|Color|Colour|Brand|Model|Manufacturer|ASIN|Batteries|Customer|Best|Date|Material|Style|Department|Is Discontinued|Country)\b|\s*$)/gi;
      for (const m of text.matchAll(re)) rows.push([m[1].toLowerCase(), m[2].trim()]);
    }
  }
  const pick = (re: RegExp) => rows.filter(([k]) => re.test(k)).map(([, v]) => v).join(" ; ");
  console.log(`amazon ${asin} size rows: ${rows.filter(([k]) => /dimension|weight|size/.test(k)).map(([k, v]) => `${k}=${v}`).join(" | ").slice(0, 400) || "none"}`);
  const pkg = parseBox(pick(/package dimensions|package weight|shipping weight/));
  const item = parseBox([pick(/dimensions|^size$|item size/), pick(/weight/)].join(" ; "));
  const box: Box = { weight: pkg.weight ?? item.weight, dims: pkg.dims ?? item.dims };
  const firstImage = Array.isArray(p.images) ? (typeof p.images[0] === "string" ? p.images[0] : p.images[0]?.url) : null;
  return {
    title: (p.name ?? p.title ?? null) as string | null,
    price: num(p.price) ?? num(p.final_price) ?? num(p.list_price),
    image: (firstImage ?? p.thumbnail ?? p.main_image ?? null) as string | null,
    box,
    from_package: !!(pkg.weight || pkg.dims),
  };
}

// Amazon package box from Easyparser's PACKAGE_DIMENSION operation. The result's exact shape is read defensively:
// strings like "13.5 x 9.2 x 5 inches; 2.1 Pounds", or objects {length,width,height,unit} and {value,unit}.
async function easyparserPackage(asin: string, dl: number): Promise<Box | null> {
  if (!EASYPARSER || left(dl) < 3000 || !(await reserve("easyparser", 1))) return null;
  const endpoint = `https://realtime.easyparser.com/v1/request?api_key=${EASYPARSER}&platform=AMZ&operation=PACKAGE_DIMENSION&domain=.com&asin=${asin}`;
  const res = await fetch(endpoint, { signal: within(dl, 15000) }).catch(() => null);
  console.log(`easyparser ${asin}: ${await errText(res)}`);
  if (!res || !res.ok) return null;
  const j = await res.json().catch(() => null);
  const r = j?.result ?? j;
  if (!r || typeof r !== "object") return null;
  console.log(`easyparser ${asin} result: ${JSON.stringify(r).slice(0, 400)}`);
  let dims: [number, number, number] | null = null, weight: number | null = null;
  const unitK = (u: unknown) => { const x = String(u ?? "in").toLowerCase(); return x.startsWith("mm") || x.startsWith("milli") ? 25.4 : x.startsWith("c") ? 2.54 : 1; };
  const visit = (o: unknown, path: string, depth = 0) => {
    if (!o || depth > 5) return;
    if (typeof o === "string") {
      const pkg = /package|shipping|logistic/.test(path);
      const b = parseBox(o);
      if (b.dims && (pkg || !dims)) dims = b.dims;
      // "13.5 x 9.2 x 5 inches; 2.1 Pounds" carries the weight beside the size
      if (b.weight && (/weight/.test(path) || b.dims) && (pkg || weight === null)) weight = b.weight;
      return;
    }
    if (typeof o !== "object") return;
    const x = o as Record<string, unknown>;
    if (num(x.length) && num(x.width) && num(x.height)) {
      const k = unitK(x.unit ?? x.units ?? x.dimension_unit);
      const d: [number, number, number] = [num(x.length)! / k, num(x.width)! / k, num(x.height)! / k];
      if (/package|shipping/.test(path) || !dims) dims = d;
    }
    if (/weight/.test(path) && num(x.value) && x.unit) {
      const w = toLb(num(x.value)!, String(x.unit));
      if (/package|shipping/.test(path) || weight === null) weight = w;
    }
    for (const [k, v] of Object.entries(x)) {
      if (typeof v === "number" && /weight/.test(k)) {
        const unit = String(x[`${k}_unit`] ?? x.weight_unit ?? x.unit ?? "lb");
        if (/package|shipping/.test(path + k) || weight === null) weight = toLb(v, unit);
      } else visit(v, `${path}.${k.toLowerCase()}`, depth + 1);
    }
  };
  visit(r, "result");
  const sane = weight !== null && weight > 0.02 && weight < 150 && dims !== null && (dims as number[]).every((n) => n > 0.2 && n < 80);
  return sane ? { weight, dims } : null;
}

async function google(query: string, dl: number) {
  if (!HAS_PROVIDER || left(dl) < 3000 || !(await scrapedoPaid(10))) return [];
  const endpoint = SCRAPEDO
    ? `https://api.scrape.do/plugin/google/search?token=${SCRAPEDO}&q=${encodeURIComponent(query)}&gl=us&hl=en`
    : `https://api.scrapingdog.com/google?api_key=${SCRAPINGDOG}&country=us&query=${encodeURIComponent(query)}`;
  const res = await fetch(endpoint, { signal: within(dl, 15000) }).catch(() => null);
  console.log(`google: ${await errText(res)}`);
  if (!res || !res.ok) return [];
  const j = await res.json().catch(() => null);
  const results = ((j?.organic_results ?? []) as Record<string, string>[])
    .map((r) => ({ title: r.title, link: r.link ?? r.url, snippet: r.snippet ?? r.description }));
  console.log(`google results: ${results.length}`);
  return results as { title?: string; link?: string; snippet?: string }[];
}

// The same product elsewhere: Amazon's package data first, then numbers in search snippets
async function otherStores(title: string, skipAsin: string | null, dl: number): Promise<{ box: Box; asin: string | null; via: string } | null> {
  const clean = title.replace(/\s*[|–-]\s*(nike|adidas|macy'?s|walmart|target|ebay|amazon)[^|]*$/i, "").slice(0, 120);
  const results = await google(`${clean} site:amazon.com`, dl);
  for (const r of results.slice(0, 3)) {
    const asin = r.link?.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i)?.[1]?.toUpperCase();
    if (!asin || asin === skipAsin) continue;
    const { data: known } = await db.from("product_memory").select("weight, length_in, width_in, height_in").eq("asin", asin).maybeSingle();
    if (known?.weight && known.length_in) {
      return { box: { weight: Number(known.weight), dims: [Number(known.length_in), Number(known.width_in), Number(known.height_in)] }, asin, via: "warehouse" };
    }
    const e = await easyparserPackage(asin, dl);
    if (e) return { box: e, asin, via: "amazon_logistics" };
    const a = await amazonPackage(asin, dl);
    if (a && a.box.weight && a.box.dims) return { box: a.box, asin, via: "amazon" };
  }
  const snippets = await google(`${clean} shipping weight dimensions`, dl);
  for (const r of snippets) {
    const box = parseBox(`${r.title ?? ""} ${r.snippet ?? ""}`);
    if (box.weight && box.dims) return { box, asin: null, via: "snippet" };
  }
  return null;
}

// Price, title and picture from a product page's own markup: JSON-LD offers, then price meta tags
function readPage(html: string) {
  let price: number | null = null, title: string | null = null, image: string | null = null, shipping: number | null = null;
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(m[1]);
      const items = (Array.isArray(data) ? data : data["@graph"] ?? [data]).flat();
      for (const it of items) {
        if (!/Product/i.test(String(it?.["@type"] ?? ""))) continue;
        title ??= it.name ?? null;
        image ??= Array.isArray(it.image) ? it.image[0] : (typeof it.image === "string" ? it.image : it.image?.url ?? null);
        const offers = Array.isArray(it.offers) ? it.offers : it.offers?.offers ?? [it.offers];
        for (const o of offers) {
          if (!o) continue;
          const cur = o.priceCurrency ?? o.priceSpecification?.priceCurrency ?? "USD";
          const p = num(o.price ?? o.lowPrice ?? o.priceSpecification?.price);
          // the listing's shipping to the US (schema.org OfferShippingDetails), cheapest option, e.g. eBay
          for (const sd of [o.shippingDetails].flat()) {
            const country = String(sd?.shippingDestination?.addressCountry ?? "").toUpperCase();
            const v = Number(sd?.shippingRate?.value ?? sd?.shippingRate?.price);
            if ((country === "US" || country === "USA") && (sd?.shippingRate?.currency ?? "USD") === "USD" && Number.isFinite(v)) {
              shipping = shipping === null ? v : Math.min(shipping, v);
            }
          }
          if (p && cur === "USD") { price ??= p; break; }
        }
      }
    } catch { /* not every block parses */ }
  }
  price ??= num(html.match(/<meta[^>]+(?:property|name|itemprop)=["'](?:product:price:amount|og:price:amount|price)["'][^>]+content=["']([\d.,]+)/i)?.[1]);
  price ??= num(html.match(/itemprop=["']price["'][^>]+content=["']([\d.,]+)/i)?.[1]);
  title ??= html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)?.[1] ?? null;
  image ??= html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i)?.[1] ?? null;
  return { price, title, image, shipping };
}

// When a store blocks direct reads: the page through the proxy, ordinary first, then premium. A store that has
// asked for premium once is remembered in store_fetch_rules, and later quotes go straight to premium.
async function pageViaProxy(url: string, dl: number) {
  if (!HAS_PROVIDER || left(dl) < 3000) return null;
  const host = new URL(url).hostname.replace(/^www\./, "");
  const { data: rule } = await db.from("store_fetch_rules").select("needs_premium").eq("host", host).maybeSingle();
  const attempts = (SCRAPEDO
    ? [{ premium: false, credits: 1, endpoint: `https://api.scrape.do/?token=${SCRAPEDO}&url=${encodeURIComponent(url)}` },
       { premium: true, credits: 10, endpoint: `https://api.scrape.do/?token=${SCRAPEDO}&url=${encodeURIComponent(url)}&super=true` }]
    : [{ premium: false, credits: 0, endpoint: `https://api.scrapingdog.com/scrape?api_key=${SCRAPINGDOG}&url=${encodeURIComponent(url)}&dynamic=false` },
       { premium: true, credits: 0, endpoint: `https://api.scrapingdog.com/scrape?api_key=${SCRAPINGDOG}&url=${encodeURIComponent(url)}&dynamic=false&premium=true` }])
    .filter((a) => a.premium || !rule?.needs_premium);
  for (const a of attempts) {
    const label = a.premium ? "premium" : "basic";
    if (left(dl) < 3000 || !(await scrapedoPaid(a.credits))) break;
    const res = await fetch(a.endpoint, { signal: within(dl, 20000) }).catch(() => null);
    if (!res || !res.ok) {
      const err = await errText(res);
      console.log(`proxy ${label}: ${err}`);
      if (!a.premium && /super=true|premium/i.test(err)) {
        await db.from("store_fetch_rules").upsert({ host, needs_premium: true, updated_at: new Date().toISOString() });
      }
      continue;
    }
    const html = await res.text();
    const page = readPage(html);
    console.log(`proxy ${label}: ${res.status}, ${html.length} chars, price ${page.price}`);
    if (page.price) return page;
  }
  return null;
}

// Last resort for the price: a search result from the same store that shows it
async function priceFromSearch(title: string, url: string, dl: number) {
  const host = new URL(url).hostname.replace(/^www\./, "");
  const results = await google(`${title} site:${host}`, dl);
  for (const r of results) {
    if (!r.link || !r.link.includes(host)) continue;
    const m = `${r.title ?? ""} ${r.snippet ?? ""}`.match(/\$\s?(\d{1,5}(?:,\d{3})*(?:\.\d{2})?)/);
    const p = num(m?.[1]);
    if (p) return p;
  }
  return null;
}

function matchCategory(title: string, cats: Category[]) {
  // "Monitor for MacBook", "Case compatible with iPhone": the product is what comes before "for"
  const head = title.toLowerCase().split(/\s(?:for|compatible with|fits|designed for)\s/)[0];
  const t = ` ${head.replace(/[^a-z0-9'\- ]/g, " ")} `;
  let best: Category | null = null, len = 0;
  for (const c of cats) for (const k of c.keywords ?? []) {
    if (t.includes(` ${k} `) && k.length > len) { best = c; len = k.length; }
  }
  return best;
}

// Only when no keyword matched: the model picks one of our category names, nothing else
async function aiCategory(title: string, cats: Category[], dl: number) {
  if (!OPENAI || !title || left(dl) < 2000) return null;
  const names = cats.map((c) => c.category_name);
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${OPENAI}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: Deno.env.get("OPENAI_MODEL") ?? "gpt-4o-mini",
      temperature: 0,
      messages: [
        { role: "system", content: "Classify a retail product into exactly one of the given categories for shipping. Answer with the JSON schema only." },
        { role: "user", content: `Product: ${title}` },
      ],
      response_format: { type: "json_schema", json_schema: { name: "category", strict: true, schema: {
        type: "object", additionalProperties: false, required: ["category"],
        properties: { category: { type: "string", enum: names } } } } },
    }),
    signal: within(dl, 8000),
  }).catch(() => null);
  if (!res || !res.ok) return null;
  try {
    const name = JSON.parse((await res.json()).choices[0].message.content).category;
    return cats.find((c) => c.category_name === name) ?? null;
  } catch { return null; }
}

async function callFunction(name: string, body: unknown, dl: number) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: within(dl, 12000),
  }).catch(() => null);
  if (!res || !res.ok) return null;
  return await res.json().catch(() => null);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let url: string, quantity: number, country: string | null = null;
  try {
    const body = await req.json();
    url = String(body.url ?? "").trim();
    quantity = Math.min(20, Math.max(1, parseInt(body.quantity ?? 1) || 1));
    country = /^[A-Za-z]{2}$/.test(String(body.country ?? "")) ? String(body.country).toUpperCase() : null;
    if (!/^https?:$/.test(new URL(url).protocol)) throw new Error();
  } catch {
    return json({ error: "invalid_link" }, 400);
  }

  const dl = Date.now() + QUOTE_BUDGET_MS;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
  const clientHash = await sha256(`${Deno.env.get("RATE_SALT") ?? "egate"}:${ip}`);
  const since = new Date(Date.now() - RATE_WINDOW_MIN * 60_000).toISOString();
  const { count } = await db.from("quote_requests").select("id", { count: "exact", head: true })
    .eq("client_hash", clientHash).gte("created_at", since);
  if ((count ?? 0) >= RATE_LIMIT) return json({ error: "too_many_requests" }, 429);

  const key = urlKey(url);
  const asin = key.startsWith("amazon:") ? key.slice(7) : null;
  const [{ data: rows }, { data: cats }, { data: dest }] = await Promise.all([
    db.from("app_settings").select("key, value"),
    db.from("category_defaults").select("category_name, default_weight_lbs, default_length, default_width, default_height, keywords"),
    country ? db.from("countries").select("*").eq("code", country).eq("is_active", true).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const s = { ...DEFAULTS };
  for (const r of rows ?? []) { const n = parseFloat(r.value); if (r.key in s && Number.isFinite(n)) s[r.key] = n; }
  // a market can override the global prices; null means the global value
  for (const k of ["shipping_rate_per_lb", "min_shipping", "customs_rate", "service_fee"]) {
    if (dest && dest[k] !== null && dest[k] !== undefined) s[k] = Number(dest[k]);
  }

  let title: string | null = null, price: number | null = null, image: string | null = null;
  let box: Box = { weight: null, dims: null };
  let source = "", category: string | null = null, fromCache = false, priceSource = "", priceCached = false, logistics = false;
  let pageShipping: number | null = null;
  const done = () => box.weight !== null && box.dims !== null;

  // 1. measured at our warehouse
  let mem = (await db.from("product_memory").select("*").eq("url_key", key).maybeSingle()).data;
  if (!mem && asin) mem = (await db.from("product_memory").select("*").eq("asin", asin).maybeSingle()).data;
  if (mem?.weight) {
    box = { weight: Number(mem.weight), dims: mem.length_in ? [Number(mem.length_in), Number(mem.width_in), Number(mem.height_in)] : null };
    if (done()) source = "confirmed";
    title = mem.product_title; image = mem.image_url;
  }

  // 2. an earlier reading of this link (weights for 30 days, prices for 36 hours)
  {
    const { data: c } = await db.from("product_cache").select("*").eq("url_key", key).maybeSingle();
    if (c?.price_usd && c.price_at && Date.now() - new Date(c.price_at).getTime() < PRICE_HOURS * 3_600_000) {
      price ??= num(c.price_usd); priceSource = c.price_source ?? "cache"; priceCached = true;
      if (c.shipping_usd !== null && c.shipping_usd !== undefined) pageShipping = Number(c.shipping_usd);
    }
    // real readings are kept 30 days; an estimate 7 days, so the paid search is not repeated for every visitor
    const real = c && (c.source === "store" || c.source === "other_store");
    const maxAge = (real ? CACHE_DAYS : ESTIMATE_DAYS) * 86_400_000;
    if (!done() && c && c.source && Date.now() - new Date(c.updated_at).getTime() < maxAge && c.weight_lbs && c.length_in) {
      box = { weight: Number(c.weight_lbs), dims: [Number(c.length_in), Number(c.width_in), Number(c.height_in)] };
      source = c.source ?? "cache"; fromCache = true; category = c.category ?? null; title ??= c.product_name ?? null; image ??= c.image_url ?? null;
    }
  }

  // title, price and picture from the store page (free, per-store handlers)
  if (!title || price === null) {
    const meta = await callFunction("fetch-metadata", { url }, dl);
    if (meta && meta.title !== "Manual Entry Required") {
      title ??= meta.title ?? null; image ??= meta.image ?? null;
      if (price === null && num(meta.price)) { price = num(meta.price); priceSource = "store"; }
      if (pageShipping === null && meta.shipping !== undefined && meta.shipping !== null && Number.isFinite(Number(meta.shipping))) pageShipping = Number(meta.shipping);
    }
  }

  // 3. Amazon link: Amazon's package figures through Easyparser, then the product page
  if (!done() && asin) {
    const e = await easyparserPackage(asin, dl);
    if (e) { box = e; source = "store"; logistics = true; }
  }
  if (asin && (!done() || price === null || !title)) {
    const a = await amazonPackage(asin, dl);
    if (a) {
      title ??= a.title; image ??= a.image;
      if (price === null && a.price) { price = a.price; priceSource = "store"; }
      if (!done() && a.box.weight && a.box.dims) { box = a.box; source = "store"; }
    }
  }

  // store blocked the direct read: through the proxy, then a search result from the same store
  if (price === null) {
    const p = await pageViaProxy(url, dl);
    if (p) { price = p.price; priceSource = "store_proxy"; title ??= p.title; image ??= p.image; if (pageShipping === null) pageShipping = p.shipping; }
  }
  title = decode(title);
  if (price === null && title) {
    const p = await priceFromSearch(title, url, dl);
    if (p) { price = p; priceSource = "search"; }
  }
  if (price === null && mem?.price) { price = num(mem.price); priceSource = "warehouse_record"; }

  // 4. the same product on other stores
  if (!done() && title) {
    const o = await otherStores(title, asin, dl);
    if (o) { box = o.box; source = o.via === "warehouse" ? "confirmed" : "other_store"; logistics = o.via === "amazon_logistics"; }
  }

  // 5-6. our category boxes, picked by keyword, else by the model
  if (!done() && title) {
    const catList = (cats ?? []) as Category[];
    let c = matchCategory(title, catList);
    let how = "category";
    if (!c) { c = await aiCategory(title, catList, dl); how = "ai"; }
    c ??= catList.find((x) => x.category_name === "other") ?? null;
    if (c) {
      box = { weight: box.weight ?? Number(c.default_weight_lbs), dims: box.dims ?? [Number(c.default_length), Number(c.default_width), Number(c.default_height)] };
      source = how; category = c.category_name;
    }
  }

  if (done() && source && source !== "confirmed" && !fromCache) {
    await db.from("product_cache").upsert({
      url, url_key: key, product_name: title, category, source, image_url: image,
      weight_lbs: box.weight, length_in: box.dims![0], width_in: box.dims![1], height_in: box.dims![2],
      updated_at: new Date().toISOString(),
    }, { onConflict: "url" });
  }

  if (price !== null && !priceCached && priceSource && priceSource !== "warehouse_record") {
    await db.from("product_cache").upsert({ url, url_key: key, price_usd: price, price_source: priceSource, price_at: new Date().toISOString(), shipping_usd: pageShipping },
      { onConflict: "url" });
  }

  // ---- plausibility of store figures (no AI): against the product's category and the box's density
  const list = (cats ?? []) as Category[];
  const typical = title ? matchCategory(title, list) : null;
  category ??= typical?.category_name ?? null;
  let suspect = false;
  if (done() && (source === "store" || source === "other_store")) {
    const w = box.weight!, vol = box.dims![0] * box.dims![1] * box.dims![2];
    const density = w / vol; // pounds per cubic inch: a pillow ~0.0005, a dumbbell ~0.08
    if (density < 0.0003 || density > 0.1) suspect = true;
    // Amazon's own logistics figures (Easyparser) are trusted against the category; page and search figures are not
    if (!logistics && typical && typical.category_name !== "other") {
      const ratio = w / Number(typical.default_weight_lbs);
      if (ratio > 3 || ratio < 0.2) suspect = true;
    }
    if (suspect) console.log(`suspect figures for ${key}: ${w} lb, ${box.dims!.join("x")} in, category ${typical?.category_name ?? "-"}`);
  }
  const returnable = !(category && NON_RETURNABLE_CATEGORIES.has(category)) && !NON_RETURNABLE_STORE.test(new URL(url).hostname);

  // ---- US shipping from the store to our warehouse: the listing's own figure, else the store's rule, else the default
  const host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  const { data: shipRules } = await db.from("store_shipping").select("host, name, fee_usd, free_over_usd").eq("is_active", true);
  const anyRule = (shipRules ?? []).find((r) => r.host === "*");
  const storeRule = (shipRules ?? []).find((r) => r.host !== "*" && (host === r.host || host.endsWith("." + r.host)));
  const domesticFor = (itemTotal: number) => {
    if (pageShipping !== null) return { usd: pageShipping, source: "listing", free_over_usd: null as number | null };
    const rule = storeRule ?? anyRule;
    const freeOver = rule?.free_over_usd !== null && rule?.free_over_usd !== undefined ? Number(rule.free_over_usd) : null;
    if (freeOver !== null && itemTotal >= freeOver) return { usd: 0, source: storeRule ? "store_rule" : "default", free_over_usd: freeOver };
    const fee = rule?.fee_usd ?? anyRule?.fee_usd ?? 0;
    return { usd: Number(fee), source: storeRule ? "store_rule" : "default", free_over_usd: freeOver };
  };

  // ---- price
  const needsReview = price === null || !done();
  let out: Record<string, unknown> = { title, image, quantity, needs_review: needsReview, price_source: priceSource || null };
  if (!needsReview) {
    const priceFor = (chargeable: number) => {
      const shipping = chargeable < 0.5 ? s.min_shipping : chargeable * s.shipping_rate_per_lb;
      const item = price! * quantity;
      const customs = item * s.customs_rate / 100;
      const domestic = domesticFor(item).usd;
      return { shipping, item, customs, domestic, total: item + domestic + shipping + customs + s.service_fee };
    };
    const volumetric = box.dims![0] * box.dims![1] * box.dims![2] / s.volumetric_divisor;
    let chargeable = Math.max(box.weight!, volumetric) * quantity;
    if (s.quote_rounding_step_lb > 0) chargeable = Math.ceil(chargeable / s.quote_rounding_step_lb - 1e-9) * s.quote_rounding_step_lb;
    const confirmed = source === "confirmed";
    const margin = confirmed ? 0 : s.quote_safety_margin * (suspect ? 2 : 1);
    const expected = priceFor(chargeable);
    const ceiling = priceFor(chargeable * (1 + margin));
    out = {
      ...out,
      weight: {
        actual_lb: r2(box.weight! * quantity), volumetric_lb: r2(volumetric * quantity), chargeable_lb: r2(chargeable),
        dims_in: box.dims!.map(r2), source, category, estimated: !confirmed || suspect, suspect, margin,
      },
      // policy: lighter -> refund the difference; heavier than the ceiling -> the customer chooses to pay the
      // difference or get a refund, decided at the US warehouse before the flight. Not offered for non-returnables.
      returnable,
      lines: { product_usd: r2(expected.item), domestic_usd: r2(expected.domestic), shipping_usd: r2(expected.shipping), customs_usd: r2(expected.customs), fee_usd: r2(s.service_fee) },
      domestic: { ...domesticFor(expected.item), store: storeRule?.name ?? null },
      total_usd: r2(expected.total),
      max_total_usd: r2(ceiling.total),
      ...(dest ? (() => {
        const local = (usd: number) => {
          const v = usd * Number(dest.usd_rate);
          if (dest.round_to) return Math.round(v / Number(dest.round_to)) * Number(dest.round_to);
          const f = 10 ** Number(dest.decimals ?? 2);
          return Math.round(v * f) / f;
        };
        return {
          country: dest.code,
          currency: { code: dest.currency, en: dest.currency_en, ar: dest.currency_ar, decimals: dest.round_to ? 0 : Number(dest.decimals ?? 2), usd_rate: Number(dest.usd_rate) },
          total_local: local(expected.total),
          max_total_local: local(ceiling.total),
        };
      })() : {}),
    };
  }
  const { data: q } = await db.from("quote_requests").insert({
    url, url_key: key, quantity, weight_source: source || null, breakdown: out, client_hash: clientHash,
  }).select("id").single();
  return json({ quote_id: q?.id ?? null, ...out });
});
