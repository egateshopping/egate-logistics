import { productHref } from '@/lib/links';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, Package, Truck, RefreshCw, ExternalLink, Save, ScanLine, CheckCircle2 } from 'lucide-react';
import { StaffShell, StaffLoading } from '@/components/staff/StaffShell';
import { Stepper } from '@/components/staff/Stepper';
import { ORDER_STEPS, orderStepIndex, SHIPMENT_STEPS, shipmentStepIndex } from '@/components/staff/stages';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { untyped } from '@/lib/supabase';
import { toast } from 'sonner';

// The warehouse team's page. It reads and writes through the warehouse_* database functions only,
// which return logistics fields and never prices, payments or customer phone numbers.

type WOrder = {
  id: string; package_code: string | null; product_title: string | null; product_url: string | null; product_image: string | null;
  color: string | null; size: string | null; quantity: number; special_notes: string | null; status: string;
  domestic_carrier: string | null; domestic_tracking: string | null; international_carrier: string | null; international_tracking: string | null;
  weight_lbs: number | null; length_in: number | null; width_in: number | null; height_in: number | null;
  volumetric_weight: number | null; chargeable_weight: number | null; shipment_id: string | null;
  customer_name: string | null; customer_city: string | null; customer_country: string | null; updated_at: string;
};
type WShipment = {
  id: string; carrier: string; master_tracking_number: string | null; status: string | null; last_status: string | null;
  last_location: string | null; total_weight: number | null; total_volumetric_weight: number | null; chargeable_weight: number | null;
  notes: string | null; customer_name: string | null; customer_city: string | null; customer_country: string | null;
  order_count: number; updated_at: string;
};

const ORDER_STATUSES = ['domestic_shipping', 'at_warehouse', 'international_shipping', 'customs', 'out_for_delivery', 'delivered', 'under_investigation'];
const SHIPMENT_STATUSES = ['Ready for Pickup', 'Picked Up', 'In Transit', 'Out for Delivery', 'Delivered'];

const L = {
  en: {
    title: 'Warehouse', sub: 'Receive, weigh, measure and ship. Prices are not shown here.',
    orders: 'Orders', shipments: 'Shipments', refresh: 'Refresh', all: 'Open orders', none: 'Nothing here right now.',
    customer: 'Customer', qty: 'Qty', notes: 'Notes', weight: 'Weight (lb)', length: 'L (in)', width: 'W (in)', height: 'H (in)',
    domTrack: 'US tracking', intlTrack: 'International tracking', status: 'Status', save: 'Save', saved: 'Saved',
    memory: 'Save as the confirmed weight for this product', memoryOnly: 'Single-item orders only',
    chargeable: 'Chargeable', vol: 'Volumetric', master: 'Master tracking', totalWeight: 'Total weight (lb)', items: 'orders',
    needDims: 'Enter weight, length, width and height together', denied: 'This page is for the warehouse team.',
    scan: 'Scan or type a package code or tracking number', expected: 'Expected', atWh: 'At warehouse', shipped: 'Shipped', issues: 'Issues',
    measured: 'Measured', notMeasured: 'Not measured yet', found: 'found', clear: 'Clear',
    statuses: {
      purchased: 'Purchased', domestic_shipping: 'On the way to warehouse', at_warehouse: 'At warehouse',
      international_shipping: 'Shipped internationally', customs: 'In customs', out_for_delivery: 'Out for delivery',
      delivered: 'Delivered', under_investigation: 'Under investigation',
    } as Record<string, string>,
  },
  ar: {
    title: 'المخزن', sub: 'الاستلام والوزن والقياس والشحن. الأسعار لا تظهر في هذه الصفحة.',
    orders: 'الطلبات', shipments: 'الشحنات', refresh: 'تحديث', all: 'الطلبات المفتوحة', none: 'لا يوجد شيء حالياً.',
    customer: 'العميل', qty: 'الكمية', notes: 'ملاحظات', weight: 'الوزن رطل', length: 'الطول إنش', width: 'العرض إنش', height: 'الارتفاع إنش',
    domTrack: 'رقم التتبع الأمريكي', intlTrack: 'رقم التتبع الدولي', status: 'الحالة', save: 'حفظ', saved: 'تم الحفظ',
    memory: 'اعتماده وزناً مؤكداً لهذا المنتج', memoryOnly: 'للطلبات ذات القطعة الواحدة فقط',
    chargeable: 'الوزن المحتسب', vol: 'الوزن الحجمي', master: 'رقم التتبع الرئيسي', totalWeight: 'الوزن الكلي رطل', items: 'طلبات',
    needDims: 'أدخل الوزن والطول والعرض والارتفاع معاً', denied: 'هذه الصفحة لفريق المخزن.',
    scan: 'امسح أو اكتب كود الطرد أو رقم التتبع', expected: 'المتوقع وصوله', atWh: 'في المخزن', shipped: 'تم شحنه', issues: 'مشكلات',
    measured: 'تم القياس', notMeasured: 'لم يُقَس بعد', found: 'نتيجة', clear: 'مسح',
    statuses: {
      purchased: 'تم الشراء', domestic_shipping: 'في الطريق إلى المخزن', at_warehouse: 'في المخزن',
      international_shipping: 'شُحن دولياً', customs: 'في الجمارك', out_for_delivery: 'قيد التوصيل',
      delivered: 'تم التسليم', under_investigation: 'قيد المراجعة',
    } as Record<string, string>,
  },
};

const num = (v: string) => (v.trim() === '' ? null : Number(v));

function OrderRow({ o, t, onSaved }: { o: WOrder; t: typeof L.en; onSaved: () => void }) {
  const [weight, setWeight] = useState(o.weight_lbs?.toString() ?? '');
  const [len, setLen] = useState(o.length_in?.toString() ?? '');
  const [wid, setWid] = useState(o.width_in?.toString() ?? '');
  const [hei, setHei] = useState(o.height_in?.toString() ?? '');
  const [dom, setDom] = useState(o.domestic_tracking ?? '');
  const [intl, setIntl] = useState(o.international_tracking ?? '');
  const [status, setStatus] = useState(o.status);
  const [memory, setMemory] = useState(o.quantity === 1);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const dims = [weight, len, wid, hei].map(num);
    const filled = dims.filter((d) => d !== null).length;
    if (filled > 0 && filled < 4 && memory) { toast.error(t.needDims); return; }
    if (dims.some((d) => d !== null && (!Number.isFinite(d) || d <= 0))) { toast.error(t.needDims); return; }
    setSaving(true);
    const { error } = await untyped.rpc('warehouse_update_order', {
      p_order_id: o.id,
      p_status: status !== o.status ? status : null,
      p_weight_lbs: dims[0], p_length_in: dims[1], p_width_in: dims[2], p_height_in: dims[3],
      p_domestic_tracking: dom || null, p_international_tracking: intl || null,
      p_save_to_memory: memory && o.quantity === 1 && filled === 4,
    });
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success(t.saved);
    onSaved();
  };

  return (
    <div className="rounded-2xl border border-border bg-card p-4 space-y-4">
      <div className="flex gap-4">
        {o.product_image
          ? <img src={o.product_image} alt="" className="h-20 w-20 shrink-0 rounded-xl object-contain bg-muted" />
          : <div className="h-20 w-20 shrink-0 rounded-xl bg-muted flex items-center justify-center"><Package className="h-6 w-6 text-muted-foreground" /></div>}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {o.package_code && <Badge variant="outline" className="font-mono">{o.package_code}</Badge>}
            <Badge variant="secondary">{t.statuses[o.status] ?? o.status}</Badge>
            {o.weight_lbs && o.length_in
              ? <Badge variant="outline" className="gap-1 border-success/40 text-success"><CheckCircle2 className="h-3 w-3" />{t.measured}</Badge>
              : o.status === 'at_warehouse' && <Badge variant="outline" className="border-warning/40 text-warning">{t.notMeasured}</Badge>}
          </div>
          <p className="font-medium leading-snug line-clamp-2">
            {o.product_title || '—'}
            {o.product_url && (
              <a href={productHref(o.product_url) ?? undefined} target="_blank" rel="noreferrer" className="inline-flex ms-1 text-primary align-middle">
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </p>
          <p className="text-sm text-muted-foreground">
            {t.customer}: {o.customer_name || '—'}{o.customer_city ? ` · ${o.customer_city}` : ''}{o.customer_country ? ` · ${o.customer_country}` : ''}
          </p>
          <p className="text-sm text-muted-foreground">
            {t.qty}: {o.quantity}{o.size ? ` · ${o.size}` : ''}{o.color ? ` · ${o.color}` : ''}
          </p>
          {o.special_notes && <p className="text-sm">{t.notes}: {o.special_notes}</p>}
          {o.chargeable_weight !== null && (
            <p className="text-xs text-muted-foreground">{t.vol}: {o.volumetric_weight} lb · {t.chargeable}: {o.chargeable_weight} lb</p>
          )}
        </div>
      </div>

      {o.status !== 'under_investigation' && (
        <Stepper steps={ORDER_STEPS.map((x) => (t === L.ar ? x.ar : x.en))} current={Math.max(0, orderStepIndex(o.status))} />
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="space-y-1"><Label className="text-xs">{t.weight}</Label><Input inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">{t.length}</Label><Input inputMode="decimal" value={len} onChange={(e) => setLen(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">{t.width}</Label><Input inputMode="decimal" value={wid} onChange={(e) => setWid(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">{t.height}</Label><Input inputMode="decimal" value={hei} onChange={(e) => setHei(e.target.value)} /></div>
      </div>
      <div className="grid sm:grid-cols-3 gap-3">
        <div className="space-y-1"><Label className="text-xs">{t.domTrack}</Label><Input value={dom} onChange={(e) => setDom(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">{t.intlTrack}</Label><Input value={intl} onChange={(e) => setIntl(e.target.value)} /></div>
        <div className="space-y-1">
          <Label className="text-xs">{t.status}</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {!ORDER_STATUSES.includes(o.status) && <SelectItem value={o.status}>{t.statuses[o.status] ?? o.status}</SelectItem>}
              {ORDER_STATUSES.map((s) => <SelectItem key={s} value={s}>{t.statuses[s] ?? s}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={memory && o.quantity === 1} disabled={o.quantity !== 1} onCheckedChange={(v) => setMemory(v === true)} />
          {o.quantity === 1 ? t.memory : t.memoryOnly}
        </label>
        <Button onClick={save} disabled={saving} className="gap-2">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{t.save}
        </Button>
      </div>
    </div>
  );
}

function ShipmentRow({ s, t, onSaved }: { s: WShipment; t: typeof L.en; onSaved: () => void }) {
  const [status, setStatus] = useState(s.status ?? 'Ready for Pickup');
  const [master, setMaster] = useState(s.master_tracking_number ?? '');
  const [weight, setWeight] = useState(s.total_weight ? String(s.total_weight) : '');
  const [notes, setNotes] = useState(s.notes ?? '');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const w = num(weight);
    if (w !== null && (!Number.isFinite(w) || w <= 0)) { toast.error(t.needDims); return; }
    setSaving(true);
    const { error } = await untyped.rpc('warehouse_update_shipment', {
      p_shipment_id: s.id, p_status: status !== s.status ? status : null,
      p_master_tracking_number: master || null, p_total_weight: w, p_notes: notes || null,
    });
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success(t.saved);
    onSaved();
  };

  return (
    <div className="rounded-2xl border border-border bg-card p-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">{s.carrier}</Badge>
        <Badge variant="secondary">{s.status}</Badge>
        <span className="text-sm text-muted-foreground">{s.order_count} {t.items}</span>
        <span className="text-sm text-muted-foreground">· {t.customer}: {s.customer_name || '—'}{s.customer_city ? ` · ${s.customer_city}` : ''}</span>
      </div>
      <Stepper steps={SHIPMENT_STEPS.map((x) => (t === L.ar ? x.ar : x.en))} current={Math.max(0, shipmentStepIndex(s.status))} />
      {s.last_status && <p className="text-xs text-muted-foreground">{s.last_status}{s.last_location ? ` · ${s.last_location}` : ''}</p>}
      <div className="grid sm:grid-cols-4 gap-3">
        <div className="space-y-1 sm:col-span-2"><Label className="text-xs">{t.master}</Label><Input value={master} onChange={(e) => setMaster(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">{t.totalWeight}</Label><Input inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} /></div>
        <div className="space-y-1">
          <Label className="text-xs">{t.status}</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {!SHIPMENT_STATUSES.includes(status) && <SelectItem value={status}>{status}</SelectItem>}
              {SHIPMENT_STATUSES.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1 flex-1 min-w-[200px]"><Label className="text-xs">{t.notes}</Label><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        <Button onClick={save} disabled={saving} className="gap-2">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{t.save}
        </Button>
      </div>
    </div>
  );
}

const TABS: { key: string; statuses: string[] }[] = [
  { key: 'expected', statuses: ['purchased', 'domestic_shipping'] },
  { key: 'atWh', statuses: ['at_warehouse'] },
  { key: 'shipped', statuses: ['international_shipping', 'customs', 'out_for_delivery'] },
  { key: 'issues', statuses: ['under_investigation'] },
];

export default function Warehouse() {
  const { user, isAdmin, isWarehouse, isLoading: authLoading } = useAuth();
  const { lang } = useLanguage();
  const t = lang === 'ar' ? L.ar : L.en;
  const navigate = useNavigate();
  const [orders, setOrders] = useState<WOrder[]>([]);
  const [shipments, setShipments] = useState<WShipment[]>([]);
  const [view, setView] = useState<string>('atWh');
  const [scan, setScan] = useState('');
  const [loading, setLoading] = useState(true);
  const allowed = isAdmin || isWarehouse;

  const load = async () => {
    const [o, s] = await Promise.all([untyped.rpc('warehouse_orders', { p_status: null }), untyped.rpc('warehouse_shipments')]);
    if (o.error) toast.error(o.error.message);
    setOrders((o.data as WOrder[]) ?? []);
    setShipments((s.data as WShipment[]) ?? []);
    setLoading(false);
  };

  useEffect(() => {
    if (authLoading) return;
    if (!user || !allowed) { navigate('/'); return; }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user, allowed]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { shipments: shipments.length };
    for (const tab of TABS) c[tab.key] = orders.filter((o) => tab.statuses.includes(o.status)).length;
    return c;
  }, [orders, shipments]);

  // a scan searches every open order, whatever tab is showing
  const needle = scan.trim().toLowerCase();
  const shown = needle
    ? orders.filter((o) => [o.package_code, o.domestic_tracking, o.international_tracking, o.product_title, o.customer_name]
        .some((v) => (v ?? '').toLowerCase().includes(needle)))
    : orders.filter((o) => TABS.find((x) => x.key === view)?.statuses.includes(o.status));

  if (authLoading || loading) return <StaffLoading />;

  const tabs = [...TABS.map((x) => ({ key: x.key, label: t[x.key as 'expected' | 'atWh' | 'shipped' | 'issues'] })), { key: 'shipments', label: t.shipments }];

  return (
    <StaffShell title={t.title} subtitle={t.sub}
      actions={<Button variant="outline" size="sm" onClick={load} className="gap-2"><RefreshCw className="h-4 w-4" />{t.refresh}</Button>}>
      <div className="relative mb-4">
        <ScanLine className="pointer-events-none absolute top-1/2 h-5 w-5 -translate-y-1/2 text-primary ltr:left-3.5 rtl:right-3.5" />
        <Input autoFocus value={scan} onChange={(e) => setScan(e.target.value)} placeholder={t.scan}
          className="h-14 rounded-xl border-primary/30 bg-background text-base ltr:pl-11 rtl:pr-11" />
        {scan && (
          <button onClick={() => setScan('')} className="absolute top-1/2 -translate-y-1/2 rounded-md px-2 py-1 text-sm text-muted-foreground hover:text-foreground ltr:right-3 rtl:left-3">
            {t.clear}
          </button>
        )}
      </div>

      {!needle && (
        <div className="-mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
          {tabs.map((x) => {
            const on = view === x.key;
            return (
              <button key={x.key} onClick={() => setView(x.key)}
                className={`flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm ${on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background hover:border-primary/40'}`}>
                {x.key === 'shipments' ? <Truck className="h-4 w-4" /> : <Package className="h-4 w-4" />}{x.label}
                <span className={`rounded-full px-1.5 text-xs tabular-nums ${on ? 'bg-white/20' : 'bg-secondary text-muted-foreground'}`}>{counts[x.key] ?? 0}</span>
              </button>
            );
          })}
        </div>
      )}
      {needle && <p className="mb-4 text-sm text-muted-foreground">{shown.length} {t.found}</p>}

      {!needle && view === 'shipments' ? (
        <div className="space-y-4">
          {shipments.length === 0
            ? <p className="rounded-2xl border border-dashed border-border bg-background py-12 text-center text-muted-foreground">{t.none}</p>
            : shipments.map((s) => <ShipmentRow key={`${s.id}-${s.updated_at}`} s={s} t={t} onSaved={load} />)}
        </div>
      ) : (
        <div className="space-y-4">
          {shown.length === 0
            ? <p className="rounded-2xl border border-dashed border-border bg-background py-12 text-center text-muted-foreground">{t.none}</p>
            : shown.map((o) => <OrderRow key={`${o.id}-${o.updated_at}`} o={o} t={t} onSaved={load} />)}
        </div>
      )}
    </StaffShell>
  );
}
