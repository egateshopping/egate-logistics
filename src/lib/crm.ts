// Customers and their orders, imported from the orders sheet (see supabase/migrations/*_crm_customers.sql).
import { untyped } from '@/lib/supabase';

export type Segment = 'new' | 'active' | 'loyal' | 'dormant' | 'none';
export type PaymentMode = 'cod' | 'deposit' | 'prepaid';

export type CustomerStats = {
  id: string; code: string; display_name: string; phone: string | null; address: string | null; city: string | null;
  channel: string | null; user_id: string | null; notes: string | null; created_at: string;
  orders: number; cancelled_orders: number; items: number; total_usd: number; total_iqd: number;
  first_order: string | null; last_order: string | null; avg_usd: number | null; avg_iqd: number | null;
  due_iqd: number; due_usd: number; segment: Segment; missing_phone: boolean; missing_address: boolean;
  profit_usd: number | null; orders_missing_cost: number; net_profit_usd: number | null;
};

export type OrderProfit = {
  order_id: string; fx_rate: number | null; revenue_usd: number | null; cost_usd: number | null; domestic_usd: number;
  domestic_estimated_usd: number; items_missing_cost: number; profit_usd: number | null;
  intl_cost_usd: number | null; intl_estimated: boolean; net_profit_usd: number | null;
};

export type CrmOrder = {
  id: string; source: 'orders' | 'alibaba' | 'admin'; sheet_no: number | null; order_date: string | null; date_guessed: boolean;
  customer_id: string | null; customer_name: string | null; channel: string | null; sheet_phone: string | null; sheet_address: string | null;
  total_usd: number; total_iqd: number; currency_guessed: boolean; item_count: number; qty_total: number;
  status: 'none' | 'pending' | 'purchased' | 'problem' | 'cancelled' | 'other';
  sheet_notes: string | null; shipping_method: string | null;
  payment_mode: PaymentMode | null; payment_source: 'sheet' | 'staff' | null;
  deposit_amount: number | null; deposit_currency: 'USD' | 'IQD' | null; deposit_date: string | null;
  deposit_method: 'cash' | 'transfer' | 'wallet' | 'other' | null; balance_due: number | null;
  paid_in_full: boolean; paid_at: string | null; payment_note: string | null;
  delivered_at: string | null; delivered_to: string | null; delivered_by: string | null; delivery_note: string | null;
  due_iqd?: number | null; due_usd?: number | null; fx_rate?: number | null;
};

export type CrmItem = {
  id: string; order_id: string; sheet_no: number | null; qty: number | null; price: number | null; line_total: number | null; cost_sheet_line_usd: number | null; cost_line_usd: number | null; domestic_usd: number | null; domestic_sheet_usd: number | null;
  us_tracking: string | null; pe_code: string | null; expected_weight_lb: number | null; actual_weight_lb: number | null;
  arrived_at: string | null; intl_shipment_id: string | null; length_in: number | null; width_in: number | null; height_in: number | null;
  price_basis: 'unit' | 'line' | 'line_guessed'; currency: 'USD' | 'IQD' | null;
  status: string; link: string | null; store_host: string | null; product_name: string | null; product_price: string | null;
  specs: string | null; notes: string | null; extra: string | null; vendor_order_no: string | null;
};

export const crm = untyped;

export const num = (v: number | null | undefined, digits = 0) =>
  v === null || v === undefined ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: digits });

export const money = (usd: number | null | undefined, iqd: number | null | undefined) => {
  const parts: string[] = [];
  if (usd) parts.push(`$${num(usd, 2)}`);
  if (iqd) parts.push(`${num(iqd)} IQD`);
  return parts.length ? parts.join(' + ') : '—';
};

export const L = {
  segment: {
    new: ['New', 'جديد'], active: ['Active', 'نشط'], loyal: ['Loyal', 'دائم'], dormant: ['Dormant', 'خامل'], none: ['No orders', 'بلا طلبات'],
  } as Record<Segment, [string, string]>,
  segmentHint: {
    new: ['One order', 'طلب واحد'], active: ['Ordered in the last 90 days', 'طلب خلال 90 يوماً'],
    loyal: ['Five orders or more', 'خمسة طلبات فأكثر'], dormant: ['No order for 90 days', 'لا طلب منذ 90 يوماً'], none: ['', ''],
  } as Record<Segment, [string, string]>,
  status: {
    none: ['No status', 'بلا حالة'], pending: ['Pending', 'قيد الانتظار'], purchased: ['Purchased', 'تم الشراء'],
    problem: ['Delay or problem', 'تأخير أو مشكلة'], cancelled: ['Cancelled', 'ملغى'], other: ['Other', 'أخرى'],
  } as Record<string, [string, string]>,
  payment: {
    cod: ['Pay on delivery', 'الدفع عند الاستلام'], deposit: ['Deposit paid', 'دفع عربون'], prepaid: ['Paid in full upfront', 'مدفوع بالكامل مسبقاً'],
  } as Record<PaymentMode, [string, string]>,
  method: { cash: ['Cash', 'نقداً'], transfer: ['Bank transfer', 'تحويل'], wallet: ['E-wallet', 'محفظة إلكترونية'], other: ['Other', 'أخرى'] } as Record<string, [string, string]>,
  channel: { facebook: ['Facebook', 'فيسبوك'], whatsapp: ['WhatsApp', 'واتساب'], instagram: ['Instagram', 'إنستغرام'], app: ['App', 'التطبيق'], other: ['Other', 'أخرى'] } as Record<string, [string, string]>,
};

export const tr = (pair: [string, string] | undefined, ar: boolean) => (pair ? (ar ? pair[1] : pair[0]) : '');

export const segmentClass: Record<Segment, string> = {
  new: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200',
  active: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  loyal: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200',
  dormant: 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
  none: 'bg-zinc-100 text-zinc-500',
};

export const statusClass: Record<string, string> = {
  purchased: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  pending: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-200',
  problem: 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200',
  cancelled: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
  other: 'bg-cyan-100 text-cyan-800', none: 'bg-zinc-100 text-zinc-600',
};

// All rows of a view or table, past the 1000-row page size.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- query builder type differs per table
type Query = any;
export async function fetchAll<T>(table: string, select = '*', build?: (q: Query) => Query): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    let q = crm.from(table).select(select).range(from, from + 999);
    if (build) q = build(q);
    const { data, error } = await q;
    if (error) throw error;
    out.push(...((data as T[]) ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export type IntlShipment = {
  id: string; carrier: 'fedex' | 'dhl' | 'other'; tracking_number: string; shipped_at: string | null; destination: string | null;
  status: 'preparing' | 'shipped' | 'arrived' | 'delivered'; notes: string | null; manifest_path: string | null; manifest_name: string | null;
  created_at: string; freight_usd: number | null; pe_fees_usd: number | null; customs_usd: number | null; other_usd: number | null;
  charged_rate_per_lb: number | null;
};

export const trackUrl = (carrier: string, n: string) =>
  carrier === 'fedex' ? `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(n)}`
    : carrier === 'dhl' ? `https://www.dhl.com/global-en/home/tracking/tracking-express.html?submit=1&tracking-id=${encodeURIComponent(n)}`
    : null;

// A US tracking number goes to the carrier's own page when its format is clear.
export const usTrackUrl = (n: string) => {
  const t = n.replace(/\s+/g, '');
  if (/^1Z[0-9A-Z]{16}$/i.test(t)) return `https://www.ups.com/track?tracknum=${t}`;
  if (/^TBA\d+$/i.test(t)) return `https://track.amazon.com/tracking/${t}`;
  if (/^(94|93|92|95)\d{20}$/.test(t)) return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${t}`;
  if (/^\d{12}$|^\d{15}$/.test(t)) return `https://www.fedex.com/fedextrack/?trknbr=${t}`;
  return `https://parcelsapp.com/en/tracking/${encodeURIComponent(t)}`;
};

export type Stage = 'ordered' | 'purchased' | 'shipped_us' | 'at_warehouse' | 'in_transit' | 'arrived' | 'delivered' | 'cancelled';
export type ItemStage = {
  id: string; order_id: string; customer_id: string | null; customer_name: string | null; order_date: string | null;
  source: string; order_no: number | null; sheet_no: number | null; product_name: string | null; store_host: string | null; link: string | null;
  qty: number | null; us_tracking: string | null; pe_code: string | null; expected_weight_lb: number | null; actual_weight_lb: number | null;
  intl_shipment_id: string | null; carrier: string | null; intl_tracking: string | null;
  stage: Stage; stage_since: string | null; days_in_stage: number | null; tracked: boolean; late: boolean;
};

export const STAGES: Stage[] = ['ordered', 'purchased', 'shipped_us', 'at_warehouse', 'in_transit', 'arrived', 'delivered'];

export const stageLabel: Record<Stage, [string, string]> = {
  ordered: ['Ordered', 'مطلوب'], purchased: ['Bought, no tracking', 'اشتُري بلا تتبع'], shipped_us: ['On the way to the warehouse', 'في الطريق للمخزن'],
  at_warehouse: ['At the warehouse', 'في المخزن'], in_transit: ['Flying to the Middle East', 'في الطريق دولياً'],
  arrived: ['Arrived in the Middle East', 'وصل الشرق الأوسط'], delivered: ['Delivered', 'سُلِّم للعميل'], cancelled: ['Cancelled', 'ملغى'],
};

export const stageClass: Record<Stage, string> = {
  ordered: 'bg-zinc-100 text-zinc-600', purchased: 'bg-yellow-100 text-yellow-800', shipped_us: 'bg-sky-100 text-sky-800',
  at_warehouse: 'bg-indigo-100 text-indigo-800', in_transit: 'bg-orange-100 text-orange-800', arrived: 'bg-teal-100 text-teal-800',
  delivered: 'bg-emerald-100 text-emerald-800', cancelled: 'bg-red-100 text-red-800',
};

export const VOLUMETRIC_DIVISOR = 139; // same as the website quote (app_settings.volumetric_divisor)

// A product link as written in the sheet: often without https:// and sometimes wrapped by Facebook
// (l.facebook.com/l.php?u=...). Without a scheme the browser opens it under the admin page, so every
// link goes through here: unwrap Facebook, drop its fbclid, add https://. Anything unsafe gives null.
export const productHref = (raw: string | null | undefined): string | null => {
  let s = (raw || '').trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s.replace(/^\/+/, '');
  try {
    let u = new URL(s);
    if (/(^|\.)facebook\.com$/i.test(u.hostname) && u.pathname === '/l.php' && u.searchParams.get('u')) {
      u = new URL(u.searchParams.get('u')!);
    }
    u.searchParams.delete('fbclid');
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.toString();
  } catch {
    return null;
  }
};
