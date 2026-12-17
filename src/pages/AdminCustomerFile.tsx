import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ChevronDown, ExternalLink, Loader2, MessageCircle, PackageCheck, Plane, Save, Wallet } from 'lucide-react';
import { StaffShell, StaffLoading } from '@/components/staff/StaffShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { toast } from 'sonner';
import { CrmItem, CrmOrder, CustomerStats, IntlShipment, ItemStage, L, VOLUMETRIC_DIVISOR, OrderProfit, PaymentMode, crm, fetchAll, money, num, segmentClass, stageClass, stageLabel, statusClass, tr, trackUrl, usTrackUrl, productHref } from '@/lib/crm';

const field = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

// Payment and delivery for one order. What staff save here is never overwritten by the sheet sync.
type ItemForm = { cost: string; dom: string; track: string; pe: string; exp: string; act: string; arr: string; l: string; w: string; h: string };
const itemForm = (i: CrmItem): ItemForm => {
  const v = (x: number | string | null) => (x === null || x === undefined ? '' : String(x));
  return { cost: v(i.cost_line_usd), dom: v(i.domestic_usd), track: v(i.us_tracking), pe: v(i.pe_code), exp: v(i.expected_weight_lb), act: v(i.actual_weight_lb), arr: v(i.arrived_at), l: v(i.length_in), w: v(i.width_in), h: v(i.height_in) };
};

export function OrderCard({ o, items, ar, onSaved, showCustomer, profit, intl, stages }: {
  o: CrmOrder; items: CrmItem[]; ar: boolean; onSaved?: () => void; showCustomer?: boolean; profit?: OrderProfit;
  intl?: Record<string, IntlShipment>; stages?: Record<string, ItemStage>;
}) {
  const [open, setOpen] = useState(false);
  // what we paid the store for each line, and US shipping to our warehouse; empty = use the sheet / store rule
  const [costs, setCosts] = useState<Record<string, ItemForm>>(() => Object.fromEntries(items.map((i) => [i.id, itemForm(i)])));
  const setF = (id: string, k: keyof ItemForm, v: string) => setCosts((c) => ({ ...c, [id]: { ...c[id], [k]: v } }));
  const [fx, setFx] = useState(o.fx_rate ? String(o.fx_rate) : '');
  const [mode, setMode] = useState<PaymentMode | ''>(o.payment_mode ?? '');
  const [dep, setDep] = useState(o.deposit_amount === null ? '' : String(o.deposit_amount));
  const [depCur, setDepCur] = useState<'IQD' | 'USD'>(o.deposit_currency ?? (o.total_iqd > 0 ? 'IQD' : 'USD'));
  const [depDate, setDepDate] = useState(o.deposit_date ?? '');
  const [method, setMethod] = useState(o.deposit_method ?? '');
  const [bal, setBal] = useState(o.balance_due === null ? '' : String(o.balance_due));
  const [paid, setPaid] = useState(o.paid_in_full);
  const [payNote, setPayNote] = useState(o.payment_note ?? '');
  const [delivered, setDelivered] = useState(o.delivered_at ? o.delivered_at.slice(0, 10) : '');
  const [to, setTo] = useState(o.delivered_to ?? '');
  const [by, setBy] = useState(o.delivered_by ?? '');
  const [delNote, setDelNote] = useState(o.delivery_note ?? '');
  const [saving, setSaving] = useState(false);
  const n = (v: string) => (v.trim() === '' ? null : Number(v.replace(/,/g, '')));

  const save = async () => {
    const d = n(dep), b = n(bal), f = n(fx);
    const t = (v: string) => (v.trim() === '' ? null : v.trim());
    const lineVals = items.map((i) => {
      const fm = costs[i.id] ?? itemForm(i);
      return { i, row: {
        cost_line_usd: n(fm.cost), domestic_usd: n(fm.dom), us_tracking: t(fm.track), pe_code: t(fm.pe)?.toUpperCase() ?? null,
        expected_weight_lb: n(fm.exp), actual_weight_lb: n(fm.act), arrived_at: t(fm.arr),
        length_in: n(fm.l), width_in: n(fm.w), height_in: n(fm.h),
      } };
    });
    const bad = (v: number | null) => v !== null && (!Number.isFinite(v) || v < 0);
    if (bad(d) || bad(b) || bad(f) || lineVals.some((x) => [x.row.cost_line_usd, x.row.domestic_usd, x.row.expected_weight_lb, x.row.actual_weight_lb, x.row.length_in, x.row.width_in, x.row.height_in].some(bad))) {
      toast.error(ar ? 'راجع المبالغ والأوزان' : 'Check the amounts and weights'); return;
    }
    setSaving(true);
    for (const x of lineVals) {
      const before = itemForm(x.i), after = costs[x.i.id];
      if (!after || JSON.stringify(before) === JSON.stringify(after)) continue;
      // arriving with a weight and no date counts as arriving today
      const row = { ...x.row, arrived_at: x.row.arrived_at ?? (x.row.actual_weight_lb !== null && x.i.actual_weight_lb === null ? new Date().toLocaleDateString('en-CA') : null) };
      const { error: e } = await crm.from('crm_order_items').update(row).eq('id', x.i.id);
      if (e) { setSaving(false); toast.error(e.message); return; }
    }
    const { error } = await crm.from('crm_orders').update({
      payment_mode: mode || null,
      deposit_amount: mode === 'deposit' ? d : null,
      deposit_currency: mode === 'deposit' && d !== null ? depCur : null,
      deposit_date: mode === 'deposit' && depDate ? depDate : null,
      deposit_method: mode && method ? method : null,
      balance_due: mode === 'deposit' ? b : null,
      paid_in_full: paid,
      payment_note: payNote || null,
      delivered_at: delivered ? new Date(`${delivered}T12:00:00`).toISOString() : null,
      delivered_to: delivered ? (to || null) : null,
      delivered_by: delivered ? (by || null) : null,
      delivery_note: delNote || null,
      ...(f !== null ? { fx_rate: f } : {}),
    }).eq('id', o.id);
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success(ar ? 'تم الحفظ' : 'Saved');
    onSaved?.();
  };

  const due = o.due_iqd || o.due_usd ? money(o.due_usd ?? 0, o.due_iqd ?? 0) : null;

  return (
    <div className="rounded-xl border border-border bg-background">
      <button onClick={() => setOpen(!open)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 p-4 text-start">
        <span className="text-sm tabular-nums text-muted-foreground">{o.order_date ?? '—'}{o.date_guessed ? ' ?' : ''}</span>
        <span className="text-xs text-muted-foreground">{o.source === 'alibaba' ? 'Alibaba' : (ar ? 'الشيت' : 'Sheet')} #{o.sheet_no}</span>
        {showCustomer && <span className="font-medium">{o.customer_name ?? (ar ? 'بلا اسم' : 'No name')}</span>}
        <span className={`rounded-full px-2 py-0.5 text-xs ${statusClass[o.status]}`}>{tr(L.status[o.status], ar)}</span>
        {o.payment_mode && <span className="rounded-full bg-secondary px-2 py-0.5 text-xs">{tr(L.payment[o.payment_mode], ar)}{o.payment_source === 'sheet' ? (ar ? ' · من الشيت' : ' · from sheet') : ''}</span>}
        {o.paid_in_full && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">{ar ? 'مسدَّد' : 'Paid'}</span>}
        {o.delivered_at && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800"><PackageCheck className="h-3 w-3" />{ar ? 'سُلِّم' : 'Delivered'}</span>}
        <span className="hidden truncate text-xs text-muted-foreground sm:inline" dir="ltr">{[...new Set(items.map((i) => i.store_host).filter(Boolean))].slice(0, 3).join(' · ')}</span>
        <span className="ms-auto text-sm font-medium tabular-nums">{money(o.total_usd, o.total_iqd)}</span>
        {due && <span className="inline-flex items-center gap-1 text-xs text-red-700"><Wallet className="h-3 w-3" />{ar ? 'المتبقي' : 'Due'} {due}</span>}
        {profit && o.status !== 'cancelled' && profit.net_profit_usd !== null
          ? <span className={`text-xs tabular-nums ${profit.net_profit_usd >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{ar ? 'الصافي' : 'Net'} ${num(profit.net_profit_usd, 2)}{profit.intl_estimated ? '*' : ''}</span>
          : profit && o.status !== 'cancelled' && (profit.profit_usd !== null
          ? <span className={`text-xs tabular-nums ${profit.profit_usd >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{ar ? 'الربح قبل الشحن الدولي' : 'Before air freight'} ${num(profit.profit_usd, 2)}</span>
          : <span className="text-xs text-amber-700">{ar ? 'تكلفة ناقصة' : 'Cost missing'}</span>)}
        <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-4 border-t border-border p-4">
          <div className="space-y-2">
            {items.map((i) => {
              const line = i.line_total ?? (i.price === null ? null : i.price * (i.qty ?? 1));
              const asWritten = i.price_basis !== 'unit' && (i.qty ?? 1) > 1;
              const fmt = (v: number) => (i.currency === 'USD' ? `$${num(v, 2)}` : `${num(v)} IQD`);
              return (
                <div key={i.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 rounded-lg bg-secondary/50 p-3 text-sm">
                  <span className="text-xs text-muted-foreground">#{i.sheet_no}</span>
                  <span className="min-w-0 flex-1">
                    {i.link
                      ? <a href={productHref(i.link) ?? undefined} target="_blank" rel="noreferrer" className="line-clamp-2 font-medium text-primary hover:underline">{i.product_name || i.link}</a>
                      : <span className="line-clamp-2">{i.product_name || '—'}</span>}
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      {i.store_host && (i.link
                        ? <a href={productHref(i.link) ?? undefined} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded bg-background px-1.5 py-0.5 text-primary hover:underline" dir="ltr"><ExternalLink className="h-3 w-3" />{i.store_host}</a>
                        : <span dir="ltr">{i.store_host}</span>)}
                      {!i.link && <span className="text-amber-700">{ar ? 'لا رابط في الشيت' : 'No link in the sheet'}</span>}
                      {[i.specs, i.notes].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="text-end tabular-nums">
                    {asWritten
                      ? <span className="block">{i.qty} {ar ? 'قطعة' : 'pcs'} · {line === null ? '—' : fmt(line)}</span>
                      : <span className="block">{i.qty ?? 1} × {i.price === null ? '—' : fmt(i.price)}</span>}
                    {!asWritten && line !== null && (i.qty ?? 1) > 1 && <span className="block font-medium">{fmt(line)}</span>}
                    {asWritten && <span className="block text-[11px] text-amber-700">{i.price_basis === 'line' ? (ar ? 'المبلغ للسطر كاملاً' : 'amount is for the whole line') : (ar ? 'قُرئ كمبلغ للسطر كاملاً، راجعه' : 'read as the whole line, check it')}</span>}
                  </span>
                  {stages?.[i.id] && i.status !== 'cancelled'
                    ? <span className={`rounded-full px-2 py-0.5 text-xs ${stageClass[stages[i.id].stage]} ${stages[i.id].late ? 'ring-1 ring-red-500' : ''}`}>
                        {tr(stageLabel[stages[i.id].stage], ar)}{stages[i.id].days_in_stage !== null && stages[i.id].stage !== 'delivered' ? ` · ${num(stages[i.id].days_in_stage)} ${ar ? 'يوم' : 'd'}` : ''}</span>
                    : <span className={`rounded-full px-2 py-0.5 text-xs ${statusClass[i.status] ?? statusClass.none}`}>{tr(L.status[i.status], ar)}</span>}
                  {i.status !== 'cancelled' && (() => {
                    const fm = costs[i.id] ?? itemForm(i);
                    const sh = i.intl_shipment_id ? intl?.[i.intl_shipment_id] : undefined;
                    const exp = Number(fm.exp), act = Number(fm.act);
                    const diff = fm.exp && fm.act && exp > 0 ? act - exp : null;
                    return (
                      <div className="grid w-full gap-2 border-t border-border/60 pt-2 sm:grid-cols-4">
                        <label className="space-y-1 text-xs text-muted-foreground">{ar ? 'المدفوع للمتجر عن السطر $' : 'Paid to the store, line $'}
                          <Input inputMode="decimal" className="h-9" value={fm.cost}
                            placeholder={i.cost_sheet_line_usd !== null ? `${num(i.cost_sheet_line_usd, 2)} ${ar ? 'من الشيت' : 'from sheet'}` : (ar ? 'غير مسجل' : 'not recorded')}
                            onChange={(e) => setF(i.id, 'cost', e.target.value)} /></label>
                        <label className="space-y-1 text-xs text-muted-foreground">{ar ? 'الشحن الداخلي الفعلي $' : 'Actual US shipping $'}
                          <Input inputMode="decimal" className="h-9" value={fm.dom}
                            placeholder={i.domestic_sheet_usd !== null ? `${num(i.domestic_sheet_usd, 2)} ${ar ? 'من الشيت' : 'from sheet'}` : (ar ? 'حسب قاعدة المتجر' : 'store rule')}
                            onChange={(e) => setF(i.id, 'dom', e.target.value)} /></label>
                        <label className="space-y-1 text-xs text-muted-foreground">{ar ? 'رقم التتبع الأمريكي' : 'US tracking'}
                          <span className="flex gap-1"><Input dir="ltr" className="h-9" value={fm.track} onChange={(e) => setF(i.id, 'track', e.target.value)} />
                            {fm.track && <a href={usTrackUrl(fm.track)} target="_blank" rel="noreferrer" className="flex items-center text-primary" aria-label={ar ? 'تتبع' : 'Track'}><ExternalLink className="h-4 w-4" /></a>}</span></label>
                        <label className="space-y-1 text-xs text-muted-foreground">{ar ? 'رمز الطرد في بلانيت إكسبريس' : 'Planet Express code'}
                          <Input dir="ltr" className="h-9 uppercase" value={fm.pe} onChange={(e) => setF(i.id, 'pe', e.target.value)} /></label>
                        <label className="space-y-1 text-xs text-muted-foreground">{ar ? 'الوزن المتوقع lb' : 'Expected weight lb'}
                          <Input inputMode="decimal" className="h-9" value={fm.exp} onChange={(e) => setF(i.id, 'exp', e.target.value)} /></label>
                        <label className="space-y-1 text-xs text-muted-foreground">{ar ? 'الوزن الفعلي في المخزن lb' : 'Actual weight at warehouse lb'}
                          <Input inputMode="decimal" className="h-9" value={fm.act} onChange={(e) => setF(i.id, 'act', e.target.value)} /></label>
                        <div className="space-y-1 text-xs text-muted-foreground">{ar ? 'الأبعاد بالإنش: طول × عرض × ارتفاع' : 'Size in inches: L × W × H'}
                          <span className="flex gap-1">
                            <Input inputMode="decimal" className="h-9 px-2" value={fm.l} onChange={(e) => setF(i.id, 'l', e.target.value)} aria-label={ar ? 'الطول' : 'Length'} />
                            <Input inputMode="decimal" className="h-9 px-2" value={fm.w} onChange={(e) => setF(i.id, 'w', e.target.value)} aria-label={ar ? 'العرض' : 'Width'} />
                            <Input inputMode="decimal" className="h-9 px-2" value={fm.h} onChange={(e) => setF(i.id, 'h', e.target.value)} aria-label={ar ? 'الارتفاع' : 'Height'} />
                          </span>
                          {(() => {
                            const vol = Number(fm.l) * Number(fm.w) * Number(fm.h) / VOLUMETRIC_DIVISOR;
                            const chg = Math.max(Number(fm.act) || 0, vol || 0);
                            return chg > 0 ? <span className="block">{ar ? 'حجمي' : 'Volumetric'} {num(vol || 0, 2)} lb · {ar ? 'المحتسب' : 'Chargeable'} <b className="text-foreground">{num(chg, 2)} lb</b></span> : null;
                          })()}
                        </div>
                        <label className="space-y-1 text-xs text-muted-foreground">{ar ? 'تاريخ الوصول للمخزن' : 'Arrived at warehouse'}
                          <Input type="date" className="h-9" value={fm.arr} onChange={(e) => setF(i.id, 'arr', e.target.value)} /></label>
                        <div className="space-y-1 text-xs text-muted-foreground">{ar ? 'الشحنة الدولية' : 'International shipment'}
                          <p className="flex h-9 items-center gap-1 text-sm text-foreground">
                            {sh ? <><Plane className="h-4 w-4 text-primary" />
                              {trackUrl(sh.carrier, sh.tracking_number)
                                ? <a href={trackUrl(sh.carrier, sh.tracking_number)!} target="_blank" rel="noreferrer" className="text-primary hover:underline" dir="ltr">{sh.carrier.toUpperCase()} {sh.tracking_number}</a>
                                : <span dir="ltr">{sh.tracking_number}</span>}</>
                              : <span className="text-muted-foreground">{fm.pe ? (ar ? 'في انتظار الشحن' : 'waiting to ship') : '—'}</span>}
                          </p>
                          {diff !== null && <p className={diff > 0 ? 'text-red-700' : 'text-emerald-700'}>{diff > 0 ? '+' : ''}{num(diff, 2)} lb {ar ? 'عن المتوقع' : 'vs expected'}</p>}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              );
            })}
            {o.sheet_notes && <p className="whitespace-pre-line rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">{o.sheet_notes}</p>}
          </div>

          {profit && o.status !== 'cancelled' && (
            <div className="grid grid-cols-2 gap-2 rounded-lg border border-border p-3 text-sm sm:grid-cols-4 lg:grid-cols-7">
              <div><p className="text-xs text-muted-foreground">{ar ? 'المبيع بالدولار' : 'Sold, $'}</p><p className="tabular-nums">${num(profit.revenue_usd, 2)}</p></div>
              <div><p className="text-xs text-muted-foreground">{ar ? 'سعر الشراء' : 'Purchase'}</p><p className="tabular-nums">{profit.cost_usd === null ? '—' : `$${num(profit.cost_usd, 2)}`}{profit.items_missing_cost > 0 ? <span className="text-xs text-amber-700"> · {profit.items_missing_cost} {ar ? 'بلا سعر' : 'no cost'}</span> : null}</p></div>
              <div><p className="text-xs text-muted-foreground">{ar ? 'الشحن الداخلي' : 'US shipping'}</p><p className="tabular-nums">${num(profit.domestic_usd, 2)}{profit.domestic_estimated_usd > 0 ? <span className="text-xs text-muted-foreground"> · {ar ? 'تقديري' : 'est.'} ${num(profit.domestic_estimated_usd, 2)}</span> : null}</p></div>
              <div><p className="text-xs text-muted-foreground">{ar ? 'الربح قبل الشحن الدولي' : 'Profit before air freight'}</p>
                <p className="tabular-nums">{profit.profit_usd === null ? '—' : `$${num(profit.profit_usd, 2)}`}</p></div>
              <div><p className="text-xs text-muted-foreground">{ar ? 'الشحن الدولي والجمارك' : 'Air freight and customs'}</p>
                <p className="tabular-nums">{profit.intl_cost_usd === null ? '—' : `$${num(profit.intl_cost_usd, 2)}`}{profit.intl_cost_usd !== null && profit.intl_estimated ? <span className="text-xs text-muted-foreground"> · {ar ? 'تقديري' : 'est.'}</span> : null}</p></div>
              <div><p className="text-xs text-muted-foreground">{ar ? 'صافي الربح' : 'Net profit'}{profit.net_profit_usd !== null && profit.intl_estimated ? (ar ? ' · مبدئي' : ' · provisional') : ''}</p>
                <p className={`font-semibold tabular-nums ${(profit.net_profit_usd ?? 0) >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{profit.net_profit_usd === null ? (ar ? 'ينقصه الوزن' : 'needs weight') : `$${num(profit.net_profit_usd, 2)}`}</p></div>
              {o.total_iqd > 0 && <label className="text-xs text-muted-foreground">{ar ? 'سعر الصرف للطلب' : 'Order rate'}
                <Input inputMode="decimal" className="mt-1 h-8" value={fx} placeholder={String(profit.fx_rate ?? '')} onChange={(e) => setFx(e.target.value)} /></label>}
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3 rounded-lg border border-border p-3">
              <p className="text-sm font-medium">{ar ? 'الدفع' : 'Payment'}</p>
              <div className="grid grid-cols-3 gap-2">
                {(['cod', 'deposit', 'prepaid'] as PaymentMode[]).map((m) => (
                  <button key={m} onClick={() => setMode(mode === m ? '' : m)}
                    className={`rounded-lg border px-2 py-2 text-xs ${mode === m ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border'}`}>
                    {tr(L.payment[m], ar)}
                  </button>
                ))}
              </div>
              {mode === 'deposit' && (
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1"><Label className="text-xs">{ar ? 'مبلغ العربون' : 'Deposit'}</Label><Input inputMode="decimal" value={dep} onChange={(e) => setDep(e.target.value)} /></div>
                  <div className="space-y-1"><Label className="text-xs">{ar ? 'العملة' : 'Currency'}</Label>
                    <select className={field} value={depCur} onChange={(e) => setDepCur(e.target.value as 'IQD' | 'USD')}><option value="IQD">IQD</option><option value="USD">USD</option></select></div>
                  <div className="space-y-1"><Label className="text-xs">{ar ? 'تاريخ العربون' : 'Deposit date'}</Label><Input type="date" value={depDate} onChange={(e) => setDepDate(e.target.value)} /></div>
                  <div className="space-y-1"><Label className="text-xs">{ar ? 'المتبقي إن اختلف' : 'Balance if different'}</Label><Input inputMode="decimal" value={bal} placeholder={ar ? 'تلقائي' : 'auto'} onChange={(e) => setBal(e.target.value)} /></div>
                </div>
              )}
              {mode && (
                <div className="space-y-1"><Label className="text-xs">{ar ? 'طريقة الدفع' : 'Method'}</Label>
                  <select className={field} value={method} onChange={(e) => setMethod(e.target.value)}>
                    <option value="">—</option>
                    {Object.keys(L.method).map((m) => <option key={m} value={m}>{tr(L.method[m], ar)}</option>)}
                  </select></div>
              )}
              <label className="flex items-center justify-between gap-2 text-sm">{ar ? 'تم السداد كاملاً' : 'Paid in full'}<Switch checked={paid} onCheckedChange={setPaid} /></label>
              <Input value={payNote} onChange={(e) => setPayNote(e.target.value)} placeholder={ar ? 'ملاحظة الدفع' : 'Payment note'} />
            </div>

            <div className="space-y-3 rounded-lg border border-border p-3">
              <p className="text-sm font-medium">{ar ? 'التسليم' : 'Delivery'}</p>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1"><Label className="text-xs">{ar ? 'تاريخ التسليم' : 'Delivered on'}</Label><Input type="date" value={delivered} onChange={(e) => setDelivered(e.target.value)} /></div>
                <div className="space-y-1"><Label className="text-xs">{ar ? 'المستلم' : 'Received by'}</Label><Input value={to} onChange={(e) => setTo(e.target.value)} /></div>
                <div className="col-span-2 space-y-1"><Label className="text-xs">{ar ? 'سلَّمه' : 'Delivered by'}</Label><Input value={by} onChange={(e) => setBy(e.target.value)} /></div>
              </div>
              <Textarea rows={2} value={delNote} onChange={(e) => setDelNote(e.target.value)} placeholder={ar ? 'ملاحظة التسليم' : 'Delivery note'} />
              {!delivered && <Button type="button" variant="outline" size="sm" onClick={() => setDelivered(new Date().toLocaleDateString('en-CA'))}><PackageCheck className="h-4 w-4" />{ar ? 'سُلِّم اليوم' : 'Delivered today'}</Button>}
            </div>
          </div>
          <div className="flex justify-end"><Button onClick={save} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{ar ? 'حفظ الطلب' : 'Save order'}</Button></div>
        </div>
      )}
    </div>
  );
}

export default function AdminCustomerFile() {
  const { id } = useParams<{ id: string }>();
  const { isAdmin, isLoading } = useAuth();
  const ar = useLanguage().lang === 'ar';
  const navigate = useNavigate();
  const [c, setC] = useState<CustomerStats | null>(null);
  const [orders, setOrders] = useState<CrmOrder[]>([]);
  const [items, setItems] = useState<CrmItem[]>([]);
  const [phones, setPhones] = useState<string[]>([]);
  const [profits, setProfits] = useState<Record<string, OrderProfit>>({});
  const [intl, setIntl] = useState<Record<string, IntlShipment>>({});
  const [stages, setStages] = useState<Record<string, ItemStage>>({});
  const [form, setForm] = useState({ display_name: '', phone: '', city: '', address: '', channel: '', notes: '' });
  const [saving, setSaving] = useState(false);
  const [missing, setMissing] = useState(false);

  const load = async () => {
    const { data } = await crm.from('crm_customer_stats').select('*').eq('id', id).maybeSingle();
    if (!data) { setC(null); setMissing(true); return; }
    setC(data as CustomerStats);
    const s = data as CustomerStats;
    setForm({ display_name: s.display_name, phone: s.phone ?? '', city: s.city ?? '', address: s.address ?? '', channel: s.channel ?? '', notes: s.notes ?? '' });
    const os = await fetchAll<CrmOrder>('crm_order_money', '*', (q) => q.eq('customer_id', id).order('order_date', { ascending: false }).order('sheet_no', { ascending: false }));
    setOrders(os);
    const its = os.length ? await fetchAll<CrmItem>('crm_order_items', '*', (q) => q.in('order_id', os.map((o) => o.id)).order('sheet_no')) : [];
    setItems(its);
    const pr = await fetchAll<OrderProfit>('crm_order_profit', '*', (q) => q.eq('customer_id', id));
    setProfits(Object.fromEntries(pr.map((p) => [p.order_id, p])));
    const sids = [...new Set(its.map((i) => i.intl_shipment_id).filter(Boolean))] as string[];
    if (sids.length) {
      const { data: sh } = await crm.from('crm_intl_shipments').select('*').in('id', sids);
      setIntl(Object.fromEntries(((sh ?? []) as IntlShipment[]).map((x) => [x.id, x])));
    }
    const st = await fetchAll<ItemStage>('crm_item_stage', 'id,stage,days_in_stage,late,tracked', (q) => q.eq('customer_id', id));
    setStages(Object.fromEntries(st.map((x) => [x.id, x])));
    const { data: al } = await crm.from('crm_customer_aliases').select('key').eq('customer_id', id).eq('kind', 'phone');
    setPhones((al ?? []).map((a: { key: string }) => (/^7\d{9}$/.test(a.key) ? `0${a.key}` : a.key)));
  };

  useEffect(() => {
    if (!isLoading && !isAdmin) { navigate('/'); return; }
    if (isAdmin && id) load();
  }, [isAdmin, isLoading, id]);

  const stores = useMemo(() => {
    const m = new Map<string, number>();
    items.filter((i) => i.status !== 'cancelled').forEach((i) => m.set(i.store_host ?? '—', (m.get(i.store_host ?? '—') ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [items]);

  if (missing) return (
    <StaffShell title={ar ? 'العميل غير موجود' : 'Customer not found'} subtitle={ar ? 'ربما دُمج مع عميل آخر.' : 'It may have been merged into another customer.'}>
      <Button asChild variant="outline"><Link to="/admin/customers">{ar ? 'العودة إلى العملاء' : 'Back to customers'}</Link></Button>
    </StaffShell>
  );
  if (isLoading || !c) return <StaffLoading />;

  const save = async () => {
    if (!form.display_name.trim()) return;
    setSaving(true);
    const { error } = await crm.from('crm_customers').update({
      display_name: form.display_name.trim(), phone: form.phone.trim() || null, city: form.city.trim() || null,
      address: form.address.trim() || null, channel: form.channel || null, notes: form.notes.trim() || null,
    }).eq('id', c.id);
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success(ar ? 'تم حفظ بيانات العميل' : 'Customer saved');
    load();
  };

  const wa = (c.phone ?? '').replace(/\D/g, '').replace(/^0/, '964');
  const Back = ar ? ArrowRight : ArrowLeft;
  const stat = (label: string, value: string, sub?: string) => (
    <div className="rounded-xl border border-border bg-background p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );

  return (
    <StaffShell
      title={c.display_name}
      subtitle={`${c.code}${c.first_order ? ` · ${ar ? 'عميل منذ' : 'customer since'} ${c.first_order}` : ''}`}
      actions={<>
        <span className={`rounded-full px-3 py-1 text-sm ${segmentClass[c.segment]}`}>{tr(L.segment[c.segment], ar)}</span>
        {wa.length >= 10 && <Button asChild variant="outline" size="sm"><a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4" />{ar ? 'واتساب' : 'WhatsApp'}</a></Button>}
        <Button asChild variant="ghost" size="sm"><Link to="/admin/customers"><Back className="h-4 w-4" />{ar ? 'العملاء' : 'Customers'}</Link></Button>
      </>}
    >
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {stat(ar ? 'الطلبات' : 'Orders', num(c.orders), c.cancelled_orders ? `${num(c.cancelled_orders)} ${ar ? 'ملغى' : 'cancelled'}` : undefined)}
        {stat(ar ? 'الربح قبل الشحن الدولي' : 'Profit before air freight', c.profit_usd === null ? '—' : `$${num(c.profit_usd, 2)}${c.net_profit_usd !== null ? ` · ${ar ? 'الصافي' : 'net'} $${num(c.net_profit_usd, 2)}` : ''}`,
          `${num(c.items)} ${ar ? 'قطعة' : 'items'}${c.orders_missing_cost ? ` · ${num(c.orders_missing_cost)} ${ar ? 'طلب بلا سعر شراء' : 'orders without cost'}` : ''}`)}
        {stat(ar ? 'الإجمالي' : 'Total', money(c.total_usd, c.total_iqd), [c.avg_usd ? `${ar ? 'متوسط' : 'avg'} $${num(c.avg_usd, 2)}` : '', c.avg_iqd ? `${ar ? 'متوسط' : 'avg'} ${num(c.avg_iqd)} IQD` : ''].filter(Boolean).join(' · '))}
        {stat(ar ? 'المتبقي عليه' : 'Owing', c.due_iqd || c.due_usd ? money(c.due_usd, c.due_iqd) : (ar ? 'لا شيء' : 'Nothing'), c.last_order ? `${ar ? 'آخر طلب' : 'last order'} ${c.last_order}` : undefined)}
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="space-y-3 rounded-xl border border-border bg-background p-4">
          <p className="font-medium">{ar ? 'بيانات العميل' : 'Customer details'}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label className="text-xs">{ar ? 'الاسم' : 'Name'}</Label><Input value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} /></div>
            <div className="space-y-1"><Label className="text-xs">{ar ? 'الهاتف' : 'Phone'}</Label><Input dir="ltr" inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="07xx xxx xxxx" /></div>
            <div className="space-y-1"><Label className="text-xs">{ar ? 'المدينة' : 'City'}</Label><Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></div>
            <div className="space-y-1"><Label className="text-xs">{ar ? 'القناة' : 'Channel'}</Label>
              <select className={field} value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>
                <option value="">—</option>
                {Object.keys(L.channel).map((k) => <option key={k} value={k}>{tr(L.channel[k], ar)}</option>)}
              </select></div>
            <div className="space-y-1 sm:col-span-2"><Label className="text-xs">{ar ? 'العنوان' : 'Address'}</Label><Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
            <div className="space-y-1 sm:col-span-2"><Label className="text-xs">{ar ? 'ملاحظات' : 'Notes'}</Label><Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
          </div>
          {phones.length > 1 && <p className="text-xs text-muted-foreground" dir="ltr">{ar ? 'أرقام أخرى: ' : 'Other numbers: '}{phones.join(' · ')}</p>}
          <div className="flex justify-end"><Button onClick={save} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{ar ? 'حفظ' : 'Save'}</Button></div>
        </div>
        <div className="space-y-3 rounded-xl border border-border bg-background p-4">
          <p className="font-medium">{ar ? 'المتاجر الأكثر طلباً منها' : 'Stores ordered from most'}</p>
          {stores.length === 0 && <p className="text-sm text-muted-foreground">—</p>}
          {stores.map(([h, n]) => (
            <div key={h} className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate">{h}</span>
              <div className="h-2 w-24 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-primary" style={{ width: `${(n / stores[0][1]) * 100}%` }} /></div>
              <span className="w-8 text-end tabular-nums text-muted-foreground">{n}</span>
            </div>
          ))}
          {c.user_id && <p className="text-xs text-emerald-700">{ar ? 'مرتبط بحساب في التطبيق.' : 'Linked to an app account.'}</p>}
        </div>
      </div>

      <h2 className="mb-3 text-lg font-semibold">{ar ? 'الطلبات' : 'Orders'} <span className="text-sm font-normal text-muted-foreground">{num(orders.length)}</span></h2>
      <div className="space-y-2">
        {orders.map((o) => <OrderCard key={o.id + (o.fx_rate ?? '') + items.length} o={o} items={items.filter((i) => i.order_id === o.id)} ar={ar} onSaved={load} profit={profits[o.id]} intl={intl} stages={stages} />)}
      </div>
    </StaffShell>
  );
}
