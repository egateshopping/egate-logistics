import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronDown, FileText, Loader2, Plane, Plus, Upload } from 'lucide-react';
import { StaffShell, StaffLoading } from '@/components/staff/StaffShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { toast } from 'sonner';
import { CrmItem, IntlShipment, crm, fetchAll, num, trackUrl } from '@/lib/crm';

// International shipments from Planet Express to the Middle East. A manifest (PDF or text) lists
// the Planet Express package codes in a FedEx or DHL shipment; linking it files each package.
type Stats = { id: string; items: number; packages: number; customers: number; actual_weight_lb: number; expected_weight_lb: number;
  chargeable_lb: number | null; cost_usd: number; cost_per_lb: number | null; goods_value_usd: number | null; customs_pct: number | null; weight_missing: number | null };
type Line = CrmItem & { crm_orders: { customer_id: string | null; customer_name: string | null; order_date: string | null } | null };

const field = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

// Text out of a PDF, page by page, without any AI: the PDF's own text layer.
// pdf.js loads from cdnjs only when a PDF is uploaded, so the app bundle stays small.
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38';
type PdfJs = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (o: { data: Uint8Array }) => { promise: Promise<{ numPages: number; getPage: (n: number) => Promise<{ getTextContent: () => Promise<{ items: Array<{ str?: string }> }> }> }> };
};
async function pdfText(file: File): Promise<string> {
  const pdfjs = (await import(/* @vite-ignore */ `${PDFJS}/pdf.min.mjs`)) as PdfJs;
  pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS}/pdf.worker.min.mjs`;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const c = await (await doc.getPage(p)).getTextContent();
    pages.push(c.items.map((it) => it.str ?? '').join(' '));
  }
  return pages.join('\n');
}

export default function AdminForwarding() {
  const { isAdmin, isLoading } = useAuth();
  const ar = useLanguage().lang === 'ar';
  const navigate = useNavigate();
  const [ships, setShips] = useState<IntlShipment[] | null>(null);
  const [stats, setStats] = useState<Record<string, Stats>>({});
  const [waiting, setWaiting] = useState<Line[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState({ carrier: 'fedex', tracking_number: '', shipped_at: new Date().toLocaleDateString('en-CA'), destination: 'Iraq' });
  const [busy, setBusy] = useState(false);
  const [customsRate, setCustomsRate] = useState<number | null>(null);

  const load = async () => {
    const [s, st, w] = await Promise.all([
      fetchAll<IntlShipment>('crm_intl_shipments', '*', (q) => q.order('created_at', { ascending: false })),
      fetchAll<Stats>('crm_intl_shipment_stats'),
      fetchAll<Line>('crm_order_items', '*, crm_orders(customer_id, customer_name, order_date)', (q) => q.not('pe_code', 'is', null).is('intl_shipment_id', null).order('arrived_at', { ascending: false })),
    ]);
    setShips(s); setStats(Object.fromEntries(st.map((x) => [x.id, x]))); setWaiting(w);
    const { data: cr } = await crm.from('app_settings').select('value').eq('key', 'customs_rate').maybeSingle();
    setCustomsRate(cr ? Number((cr as { value: string }).value) : null);
  };
  useEffect(() => {
    if (!isLoading && !isAdmin) { navigate('/'); return; }
    if (isAdmin) load();
  }, [isAdmin, isLoading]);

  if (isLoading || ships === null) return <StaffLoading />;

  const create = async () => {
    if (!form.tracking_number.trim()) { toast.error(ar ? 'اكتب رقم التتبع' : 'Enter the tracking number'); return; }
    setBusy(true);
    const { data, error } = await crm.from('crm_intl_shipments').insert({
      carrier: form.carrier, tracking_number: form.tracking_number.trim(), shipped_at: form.shipped_at || null, destination: form.destination || null,
    }).select('id').single();
    setBusy(false);
    if (error) { toast.error(error.code === '23505' ? (ar ? 'رقم التتبع مسجل من قبل' : 'This tracking number already exists') : error.message); return; }
    setForm({ ...form, tracking_number: '' });
    await load();
    setOpen((data as { id: string }).id);
  };

  const waitingWeight = waiting.reduce((a, i) => a + Number(i.actual_weight_lb ?? 0), 0);

  return (
    <StaffShell
      title={ar ? 'الشحن الدولي' : 'International shipping'}
      subtitle={ar ? 'شحنات FedEx وDHL من بلانيت إكسبريس إلى الشرق الأوسط، وربط الطرود برموزها.' : 'FedEx and DHL shipments from Planet Express to the Middle East, with packages linked by their codes.'}
    >
      <div className="mb-6 grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="space-y-3 rounded-xl border border-border bg-background p-4">
          <p className="font-medium">{ar ? 'شحنة دولية جديدة' : 'New international shipment'}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label className="text-xs">{ar ? 'الناقل' : 'Carrier'}</Label>
              <select className={field} value={form.carrier} onChange={(e) => setForm({ ...form, carrier: e.target.value })}>
                <option value="fedex">FedEx</option><option value="dhl">DHL</option><option value="other">{ar ? 'أخرى' : 'Other'}</option>
              </select></div>
            <div className="space-y-1"><Label className="text-xs">{ar ? 'رقم التتبع الدولي' : 'International tracking number'}</Label>
              <Input dir="ltr" value={form.tracking_number} onChange={(e) => setForm({ ...form, tracking_number: e.target.value })} /></div>
            <div className="space-y-1"><Label className="text-xs">{ar ? 'تاريخ الشحن' : 'Shipped on'}</Label>
              <Input type="date" value={form.shipped_at} onChange={(e) => setForm({ ...form, shipped_at: e.target.value })} /></div>
            <div className="space-y-1"><Label className="text-xs">{ar ? 'الوجهة' : 'Destination'}</Label>
              <Input value={form.destination} onChange={(e) => setForm({ ...form, destination: e.target.value })} /></div>
          </div>
          <div className="flex justify-end"><Button onClick={create} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}{ar ? 'إنشاء الشحنة' : 'Create shipment'}</Button></div>
        </div>
        <div className="rounded-xl border border-border bg-background p-4">
          <p className="font-medium">{ar ? 'في المخزن بانتظار الشحن' : 'At the warehouse, waiting to ship'}</p>
          <p className="mt-1 text-sm text-muted-foreground">{ar ? 'قطع لها رمز بلانيت إكسبريس ولم تُربط بشحنة دولية.' : 'Lines with a Planet Express code and no international shipment yet.'}</p>
          <p className="mt-3 text-3xl font-semibold tabular-nums">{num(waiting.length)}</p>
          <p className="text-sm text-muted-foreground">{num(new Set(waiting.map((w) => (w.pe_code ?? '').toUpperCase())).size)} {ar ? 'طرد' : 'packages'} · {num(waitingWeight, 2)} lb</p>
          <div className="mt-3 max-h-56 space-y-1 overflow-y-auto text-sm">
            {waiting.slice(0, 60).map((w) => (
              <div key={w.id} className="flex items-center gap-2">
                <span className="font-mono text-xs" dir="ltr">{w.pe_code}</span>
                {w.crm_orders?.customer_id
                  ? <Link to={`/admin/customers/${w.crm_orders.customer_id}`} className="truncate text-primary hover:underline">{w.crm_orders.customer_name}</Link>
                  : <span className="truncate">{w.crm_orders?.customer_name ?? '—'}</span>}
                <span className="ms-auto tabular-nums text-muted-foreground">{w.actual_weight_lb ? `${num(w.actual_weight_lb, 2)} lb` : ''}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <h2 className="mb-3 text-lg font-semibold">{ar ? 'الشحنات' : 'Shipments'} <span className="text-sm font-normal text-muted-foreground">{ships.length}</span></h2>
      {ships.length === 0 && <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{ar ? 'لا شحنات بعد.' : 'No shipments yet.'}</p>}
      <div className="space-y-2">
        {ships.map((s) => (
          <ShipmentCard key={s.id + (s.freight_usd ?? '') + (s.customs_usd ?? '')} s={s} st={stats[s.id]} ar={ar} customsRate={customsRate} open={open === s.id} onToggle={() => setOpen(open === s.id ? null : s.id)} onChanged={load} />
        ))}
      </div>
    </StaffShell>
  );
}

function ShipmentCard({ s, st, ar, open, onToggle, onChanged, customsRate }: {
  s: IntlShipment; st?: Stats; ar: boolean; open: boolean; onToggle: () => void; onChanged: () => void; customsRate: number | null;
}) {
  const v = (x: number | null) => (x === null || x === undefined ? '' : String(x));
  const [costs, setCosts] = useState({ freight: v(s.freight_usd), fees: v(s.pe_fees_usd), customs: v(s.customs_usd), other: v(s.other_usd), rate: v(s.charged_rate_per_lb) });
  const saveCosts = async () => {
    const n = (x: string) => (x.trim() === '' ? null : Number(x.replace(/,/g, '')));
    const vals = { freight_usd: n(costs.freight), pe_fees_usd: n(costs.fees), customs_usd: n(costs.customs), other_usd: n(costs.other), charged_rate_per_lb: n(costs.rate) };
    if (Object.values(vals).some((x) => x !== null && (!Number.isFinite(x) || x < 0))) { toast.error(ar ? 'راجع المبالغ' : 'Check the amounts'); return; }
    const { error } = await crm.from('crm_intl_shipments').update(vals).eq('id', s.id);
    if (error) { toast.error(error.message); return; }
    toast.success(ar ? 'حُفظت التكاليف ووُزعت على الطرود' : 'Costs saved and spread over the packages');
    onChanged();
  };
  const [lines, setLines] = useState<Line[] | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ matched: string[]; unmatched: string[]; items: number } | null>(null);
  const url = trackUrl(s.carrier, s.tracking_number);

  const loadLines = async () => setLines(await fetchAll<Line>('crm_order_items', '*, crm_orders(customer_id, customer_name, order_date)', (q) => q.eq('intl_shipment_id', s.id).order('pe_code')));
  useEffect(() => { if (open) loadLines(); }, [open]);

  const byCustomer = useMemo(() => {
    const m = new Map<string, { id: string | null; name: string; codes: Set<string>; lb: number; n: number }>();
    (lines ?? []).forEach((l) => {
      const k = l.crm_orders?.customer_id ?? l.crm_orders?.customer_name ?? '—';
      const e = m.get(k) ?? { id: l.crm_orders?.customer_id ?? null, name: l.crm_orders?.customer_name ?? '—', codes: new Set<string>(), lb: 0, n: 0 };
      if (l.pe_code) e.codes.add(l.pe_code.toUpperCase());
      e.lb += Number(l.actual_weight_lb ?? 0); e.n++;
      m.set(k, e);
    });
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [lines]);

  const link = async (manifest: string, file?: File) => {
    if (!manifest.trim()) { toast.error(ar ? 'الوثيقة فارغة' : 'The document is empty'); return; }
    setBusy(true);
    if (file) {
      const path = `manifests/${s.id}/${Date.now()}-${file.name.replace(/[^\w.-]+/g, '_')}`;
      const up = await crm.storage.from('crm-documents').upload(path, file, { upsert: false, contentType: file.type || undefined });
      if (up.error) { setBusy(false); toast.error(up.error.message); return; }
      await crm.from('crm_intl_shipments').update({ manifest_path: path, manifest_name: file.name }).eq('id', s.id);
    }
    const { data, error } = await crm.rpc('crm_link_manifest', { p_shipment: s.id, p_text: manifest });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    setResult(data as { matched: string[]; unmatched: string[]; items: number });
    toast.success(ar ? `رُبطت ${(data as { items: number }).items} قطعة` : `${(data as { items: number }).items} lines linked`);
    loadLines(); onChanged();
  };

  const onFile = async (file: File) => {
    try {
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      const t = isPdf ? await pdfText(file) : await file.text();
      if (!t.trim()) { toast.error(ar ? 'لم أجد نصاً في الملف. إن كان صورة ممسوحة، الصق الرموز نصاً.' : 'No text found. If it is a scan, paste the codes as text.'); return; }
      setText(t);
      await link(t, file);
    } catch (e) {
      toast.error(String(e));
    }
  };

  const openDoc = async () => {
    if (!s.manifest_path) return;
    const { data, error } = await crm.storage.from('crm-documents').createSignedUrl(s.manifest_path, 300);
    if (error || !data) { toast.error(error?.message ?? 'Error'); return; }
    window.open(data.signedUrl, '_blank', 'noopener');
  };

  return (
    <div className="rounded-xl border border-border bg-background">
      <button onClick={onToggle} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 p-4 text-start">
        <Plane className="h-4 w-4 text-primary" />
        <span className="font-medium" dir="ltr">{s.carrier.toUpperCase()} {s.tracking_number}</span>
        <span className="text-sm text-muted-foreground">{s.shipped_at ?? ''}{s.destination ? ` · ${s.destination}` : ''}</span>
        <span className="rounded-full bg-secondary px-2 py-0.5 text-xs">{{ preparing: ar ? 'قيد التجهيز' : 'Preparing', shipped: ar ? 'شُحنت' : 'Shipped', arrived: ar ? 'وصلت' : 'Arrived', delivered: ar ? 'سُلِّمت' : 'Delivered' }[s.status]}</span>
        {s.manifest_name && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><FileText className="h-3 w-3" />{s.manifest_name}</span>}
        <span className="ms-auto text-sm tabular-nums">{num(st?.packages ?? 0)} {ar ? 'طرد' : 'packages'} · {num(st?.customers ?? 0)} {ar ? 'عميل' : 'customers'} · {num(st?.chargeable_lb ?? 0, 2)} lb{st?.cost_usd ? ` · $${num(st.cost_usd, 2)}` : ''}</span>
        <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-4 border-t border-border p-4">
          <div className="flex flex-wrap gap-2">
            <select className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={s.status} disabled={busy}
              onChange={async (e) => {
                setBusy(true);
                const { error } = await crm.from('crm_intl_shipments').update({ status: e.target.value }).eq('id', s.id);
                setBusy(false);
                if (error) { toast.error(error.message); return; }
                toast.success(ar ? 'تم تحديث حالة الشحنة وكل طرودها' : 'Shipment and all its packages updated');
                onChanged();
              }}>
              <option value="preparing">{ar ? 'قيد التجهيز' : 'Preparing'}</option>
              <option value="shipped">{ar ? 'شُحنت' : 'Shipped'}</option>
              <option value="arrived">{ar ? 'وصلت الشرق الأوسط' : 'Arrived in the Middle East'}</option>
              <option value="delivered">{ar ? 'سُلِّمت' : 'Delivered'}</option>
            </select>
            {url && <Button asChild variant="outline" size="sm"><a href={url} target="_blank" rel="noreferrer"><Plane className="h-4 w-4" />{ar ? 'تتبع الشحنة' : 'Track shipment'}</a></Button>}
            {s.manifest_path && <Button variant="outline" size="sm" onClick={openDoc}><FileText className="h-4 w-4" />{ar ? 'فتح الوثيقة' : 'Open document'}</Button>}
            <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md bg-primary px-3 text-sm text-primary-foreground hover:bg-primary/90">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}{ar ? 'رفع وثيقة الرموز PDF أو نص' : 'Upload codes document, PDF or text'}
              <input type="file" accept=".pdf,.txt,.csv,application/pdf,text/plain,text/csv" className="hidden" disabled={busy}
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
            </label>
          </div>
          <div className="space-y-3 rounded-lg border border-border p-3">
            <p className="text-sm font-medium">{ar ? 'تكاليف الشحنة من الفاتورة' : 'Shipment costs from the invoice'}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {([['freight', ar ? 'أجرة FedEx أو DHL $' : 'FedEx or DHL freight $'], ['fees', ar ? 'رسوم بلانيت إكسبريس $' : 'Planet Express fees $'],
                ['customs', ar ? 'الجمارك والتخليص $' : 'Customs and clearance $'], ['other', ar ? 'مصاريف أخرى $' : 'Other costs $'],
                ['rate', ar ? 'سعر الباوند على العميل $' : 'Charged per lb $']] as [keyof typeof costs, string][]).map(([k, l]) => (
                <label key={k} className="space-y-1 text-xs text-muted-foreground">{l}
                  <Input inputMode="decimal" className="h-9" value={costs[k]} onChange={(e) => setCosts({ ...costs, [k]: e.target.value })} /></label>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                <span>{ar ? 'الوزن المحتسب' : 'Chargeable'} <b className="text-foreground tabular-nums">{num(st?.chargeable_lb ?? 0, 2)} lb</b></span>
                {st?.cost_per_lb != null && <span>{ar ? 'تكلفة الباوند' : 'Cost per lb'} <b className="text-foreground tabular-nums">${num(st.cost_per_lb, 2)}</b>
                  {s.charged_rate_per_lb ? <> {ar ? 'مقابل' : 'vs'} ${num(s.charged_rate_per_lb, 2)} {ar ? 'على العميل' : 'charged'} · <b className={Number(s.charged_rate_per_lb) - st.cost_per_lb >= 0 ? 'text-emerald-700' : 'text-red-700'}>{ar ? 'الهامش' : 'margin'} ${num(Number(s.charged_rate_per_lb) - st.cost_per_lb, 2)}/lb</b></> : null}</span>}
                {st?.customs_pct != null && <span>{ar ? 'الجمارك من قيمة البضاعة' : 'Customs of goods value'} <b className="text-foreground tabular-nums">{num(st.customs_pct, 1)}%</b>
                  {customsRate !== null ? <> {ar ? 'مقابل' : 'vs'} {num(customsRate)}% {ar ? 'على العميل' : 'charged'}</> : null}</span>}
                {(st?.weight_missing ?? 0) > 0 && <span className="text-amber-700">{num(st!.weight_missing!)} {ar ? 'طرد بلا وزن فعلي، استُخدم المتوقع' : 'packages without actual weight; expected used'}</span>}
              </div>
              <Button size="sm" onClick={saveCosts}>{ar ? 'حفظ التكاليف' : 'Save costs'}</Button>
            </div>
          </div>

          <div className="space-y-2">
            <Textarea rows={3} dir="ltr" value={text} onChange={(e) => setText(e.target.value)} placeholder={ar ? 'أو الصق رموز الطرود هنا' : 'Or paste the package codes here'} />
            <div className="flex justify-end"><Button size="sm" variant="secondary" disabled={busy || !text.trim()} onClick={() => link(text)}>{ar ? 'ربط الرموز الملصقة' : 'Link pasted codes'}</Button></div>
          </div>
          {result && (
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <div className="rounded-lg bg-emerald-50 p-3 text-emerald-900 dark:bg-emerald-900/30 dark:text-emerald-100">
                <p className="font-medium">{ar ? `رموز طابقت: ${result.matched.length}` : `Codes matched: ${result.matched.length}`} · {result.items} {ar ? 'قطعة' : 'lines'}</p>
                <p className="mt-1 break-words font-mono text-xs" dir="ltr">{result.matched.join(' ')}</p>
              </div>
              <div className="rounded-lg bg-amber-50 p-3 text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">
                <p className="font-medium">{ar ? `رموز في الوثيقة بلا قطعة في النظام: ${result.unmatched.length}` : `Codes in the document with no line: ${result.unmatched.length}`}</p>
                <p className="mt-1 break-words font-mono text-xs" dir="ltr">{result.unmatched.join(' ') || '—'}</p>
              </div>
            </div>
          )}
          <div className="space-y-1">
            {lines === null && <Loader2 className="h-4 w-4 animate-spin" />}
            {byCustomer.map((c) => (
              <div key={c.name + (c.id ?? '')} className="flex flex-wrap items-center gap-x-3 rounded-lg bg-secondary/50 px-3 py-2 text-sm">
                {c.id ? <Link to={`/admin/customers/${c.id}`} className="font-medium text-primary hover:underline">{c.name}</Link> : <span className="font-medium">{c.name}</span>}
                <span className="font-mono text-xs text-muted-foreground" dir="ltr">{[...c.codes].join(' ')}</span>
                <span className="ms-auto tabular-nums text-muted-foreground">{c.n} {ar ? 'قطعة' : 'lines'}{c.lb ? ` · ${num(c.lb, 2)} lb` : ''}</span>
              </div>
            ))}
            {lines && lines.length === 0 && <p className="text-sm text-muted-foreground">{ar ? 'لم تُربط طرود بعد.' : 'No packages linked yet.'}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
