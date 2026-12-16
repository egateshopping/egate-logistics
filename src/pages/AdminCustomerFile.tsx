import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ChevronDown, ExternalLink, Loader2, MessageCircle, PackageCheck, Save, Wallet } from 'lucide-react';
import { StaffShell, StaffLoading } from '@/components/staff/StaffShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { toast } from 'sonner';
import { CrmItem, CrmOrder, CustomerStats, L, OrderProfit, PaymentMode, crm, fetchAll, money, num, segmentClass, statusClass, tr } from '@/lib/crm';

const field = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

// Payment and delivery for one order. What staff save here is never overwritten by the sheet sync.
export function OrderCard({ o, items, ar, onSaved, showCustomer, profit }: {
  o: CrmOrder; items: CrmItem[]; ar: boolean; onSaved?: () => void; showCustomer?: boolean; profit?: OrderProfit;
}) {
  const [open, setOpen] = useState(false);
  // what we paid the store for each line, and US shipping to our warehouse; empty = use the sheet / store rule
  const [costs, setCosts] = useState<Record<string, { cost: string; dom: string }>>(() =>
    Object.fromEntries(items.map((i) => [i.id, { cost: i.cost_line_usd === null ? '' : String(i.cost_line_usd), dom: i.domestic_usd === null ? '' : String(i.domestic_usd) }])));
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
    const lineVals = items.map((i) => ({ i, c: n(costs[i.id]?.cost ?? ''), m: n(costs[i.id]?.dom ?? '') }));
    const bad = (v: number | null) => v !== null && (!Number.isFinite(v) || v < 0);
    if (bad(d) || bad(b) || bad(f) || lineVals.some((x) => bad(x.c) || bad(x.m))) { toast.error(ar ? 'راجع المبالغ' : 'Check the amounts'); return; }
    setSaving(true);
    for (const x of lineVals) {
      if (x.c === x.i.cost_line_usd && x.m === x.i.domestic_usd) continue;
      const { error: e } = await crm.from('crm_order_items').update({ cost_line_usd: x.c, domestic_usd: x.m }).eq('id', x.i.id);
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
        {profit && o.status !== 'cancelled' && (profit.profit_usd !== null
          ? <span className={`text-xs tabular-nums ${profit.profit_usd >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{ar ? 'الربح' : 'Profit'} ${num(profit.profit_usd, 2)}</span>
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
                      ? <a href={i.link} target="_blank" rel="noreferrer" className="line-clamp-2 font-medium text-primary hover:underline">{i.product_name || i.link}</a>
                      : <span className="line-clamp-2">{i.product_name || '—'}</span>}
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      {i.store_host && (i.link
                        ? <a href={i.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded bg-background px-1.5 py-0.5 text-primary hover:underline" dir="ltr"><ExternalLink className="h-3 w-3" />{i.store_host}</a>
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
                  <span className={`rounded-full px-2 py-0.5 text-xs ${statusClass[i.status] ?? statusClass.none}`}>{tr(L.status[i.status], ar)}</span>
                  {i.status !== 'cancelled' && (
                    <div className="grid w-full grid-cols-2 gap-2 sm:ms-8 sm:w-auto sm:min-w-[340px]">
                      <label className="space-y-1 text-xs text-muted-foreground">{ar ? 'المدفوع للمتجر عن السطر $' : 'Paid to the store, line $'}
                        <Input inputMode="decimal" className="h-9" value={costs[i.id]?.cost ?? ''}
                          placeholder={i.cost_sheet_line_usd !== null ? `${num(i.cost_sheet_line_usd, 2)} ${ar ? 'من الشيت' : 'from sheet'}` : (ar ? 'غير مسجل' : 'not recorded')}
                          onChange={(e) => setCosts({ ...costs, [i.id]: { ...costs[i.id], cost: e.target.value } })} /></label>
                      <label className="space-y-1 text-xs text-muted-foreground">{ar ? 'الشحن الداخلي الفعلي $' : 'Actual US shipping $'}
                        <Input inputMode="decimal" className="h-9" value={costs[i.id]?.dom ?? ''} placeholder={ar ? 'حسب قاعدة المتجر' : 'store rule'}
                          onChange={(e) => setCosts({ ...costs, [i.id]: { ...costs[i.id], dom: e.target.value } })} /></label>
                    </div>
                  )}
                </div>
              );
            })}
            {o.sheet_notes && <p className="whitespace-pre-line rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">{o.sheet_notes}</p>}
          </div>

          {profit && o.status !== 'cancelled' && (
            <div className="grid grid-cols-2 gap-2 rounded-lg border border-border p-3 text-sm sm:grid-cols-5">
              <div><p className="text-xs text-muted-foreground">{ar ? 'المبيع بالدولار' : 'Sold, $'}</p><p className="tabular-nums">${num(profit.revenue_usd, 2)}</p></div>
              <div><p className="text-xs text-muted-foreground">{ar ? 'سعر الشراء' : 'Purchase'}</p><p className="tabular-nums">{profit.cost_usd === null ? '—' : `$${num(profit.cost_usd, 2)}`}{profit.items_missing_cost > 0 ? <span className="text-xs text-amber-700"> · {profit.items_missing_cost} {ar ? 'بلا سعر' : 'no cost'}</span> : null}</p></div>
              <div><p className="text-xs text-muted-foreground">{ar ? 'الشحن الداخلي' : 'US shipping'}</p><p className="tabular-nums">${num(profit.domestic_usd, 2)}{profit.domestic_estimated_usd > 0 ? <span className="text-xs text-muted-foreground"> · {ar ? 'تقديري' : 'est.'} ${num(profit.domestic_estimated_usd, 2)}</span> : null}</p></div>
              <div><p className="text-xs text-muted-foreground">{ar ? 'الربح قبل الشحن الدولي' : 'Profit before air freight'}</p>
                <p className={`font-semibold tabular-nums ${(profit.profit_usd ?? 0) >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{profit.profit_usd === null ? '—' : `$${num(profit.profit_usd, 2)}`}</p></div>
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
              {!delivered && <Button type="button" variant="outline" size="sm" onClick={() => setDelivered(new Date().toISOString().slice(0, 10))}><PackageCheck className="h-4 w-4" />{ar ? 'سُلِّم اليوم' : 'Delivered today'}</Button>}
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
    setItems(os.length ? await fetchAll<CrmItem>('crm_order_items', '*', (q) => q.in('order_id', os.map((o) => o.id)).order('sheet_no')) : []);
    const pr = await fetchAll<OrderProfit>('crm_order_profit', '*', (q) => q.eq('customer_id', id));
    setProfits(Object.fromEntries(pr.map((p) => [p.order_id, p])));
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
        {stat(ar ? 'الربح قبل الشحن الدولي' : 'Profit before air freight', c.profit_usd === null ? '—' : `$${num(c.profit_usd, 2)}`,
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
        {orders.map((o) => <OrderCard key={o.id + (o.fx_rate ?? '') + items.length} o={o} items={items.filter((i) => i.order_id === o.id)} ar={ar} onSaved={load} profit={profits[o.id]} />)}
      </div>
    </StaffShell>
  );
}
