import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ExternalLink, Loader2, Save, Search, Settings2 } from 'lucide-react';
import { StaffShell, StaffLoading } from '@/components/staff/StaffShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { toast } from 'sonner';
import { ItemStage, Stage, crm, fetchAll, num, stageClass, stageLabel, tr, trackUrl, usTrackUrl, productHref } from '@/lib/crm';

// Every purchased line and where it is, from what staff enter: US tracking, Planet Express code,
// international shipment and delivery. Lines that stay too long in a stage are marked late.
const WORK: Stage[] = ['purchased', 'shipped_us', 'at_warehouse', 'in_transit', 'arrived'];
const SETTING_KEYS = ['crm_tracking_from', 'crm_late_purchased_days', 'crm_late_shipped_us_days', 'crm_late_at_warehouse_days', 'crm_late_in_transit_days', 'crm_late_arrived_days'];

export default function AdminTracking() {
  const { isAdmin, isLoading } = useAuth();
  const ar = useLanguage().lang === 'ar';
  const navigate = useNavigate();
  const [rows, setRows] = useState<ItemStage[] | null>(null);
  const [stage, setStage] = useState<Stage | 'late'>('late');
  const [q, setQ] = useState('');
  const [cfg, setCfg] = useState<Record<string, string>>({});
  const [showCfg, setShowCfg] = useState(false);

  const load = async () => {
    const [r, s] = await Promise.all([
      fetchAll<ItemStage>('crm_item_stage', '*', (x) => x.eq('tracked', true).in('stage', WORK).order('days_in_stage', { ascending: false })),
      crm.from('app_settings').select('key,value').in('key', SETTING_KEYS),
    ]);
    setRows(r);
    setCfg(Object.fromEntries(((s.data ?? []) as { key: string; value: string }[]).map((x) => [x.key, x.value])));
  };
  useEffect(() => {
    if (!isLoading && !isAdmin) { navigate('/'); return; }
    if (isAdmin) load();
  }, [isAdmin, isLoading]);

  const counts = useMemo(() => {
    const c: Record<string, { n: number; late: number }> = {};
    (rows ?? []).forEach((r) => { c[r.stage] = c[r.stage] ?? { n: 0, late: 0 }; c[r.stage].n++; if (r.late) c[r.stage].late++; });
    return c;
  }, [rows]);
  const lateTotal = (rows ?? []).filter((r) => r.late).length;

  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => (stage === 'late' ? r.late : r.stage === stage)).filter((r) => !n
      || [r.customer_name, r.product_name, r.us_tracking, r.pe_code, r.intl_tracking, r.store_host].some((v) => (v ?? '').toLowerCase().includes(n)));
  }, [rows, stage, q]);

  if (isLoading || rows === null) return <StaffLoading />;

  const saveCfg = async () => {
    const vals = SETTING_KEYS.map((k) => ({ key: k, value: (cfg[k] ?? '').trim() })).filter((x) => x.value);
    if (vals.some((x) => x.key !== 'crm_tracking_from' && !/^\d+$/.test(x.value)) || !/^\d{4}-\d{2}-\d{2}$/.test(cfg.crm_tracking_from ?? '')) {
      toast.error(ar ? 'راجع القيم' : 'Check the values'); return;
    }
    const { error } = await crm.from('app_settings').upsert(vals.map((x) => ({ ...x, updated_at: new Date().toISOString() })));
    if (error) { toast.error(error.message); return; }
    toast.success(ar ? 'تم الحفظ' : 'Saved');
    load();
  };

  const tabs: [Stage | 'late', string, number][] = [
    ['late', ar ? 'متأخرة' : 'Late', lateTotal],
    ...WORK.map((s) => [s, tr(stageLabel[s], ar), counts[s]?.n ?? 0] as [Stage, string, number]),
  ];

  return (
    <StaffShell
      title={ar ? 'تتبع الطرود' : 'Package tracking'}
      subtitle={ar ? `الطلبات منذ ${cfg.crm_tracking_from ?? '—'}. الحالة تتغير مع ما يُدخله الفريق: رقم التتبع، رمز المخزن، الشحنة الدولية، التسليم.`
        : `Orders since ${cfg.crm_tracking_from ?? '—'}. Each line moves as staff enter its tracking, warehouse code, international shipment and delivery.`}
      actions={<Button variant="outline" size="sm" onClick={() => setShowCfg(!showCfg)}><Settings2 className="h-4 w-4" />{ar ? 'الإعدادات' : 'Settings'}</Button>}
    >
      {showCfg && (
        <div className="mb-5 grid gap-3 rounded-xl border border-border bg-background p-4 sm:grid-cols-3 lg:grid-cols-6">
          <label className="space-y-1 text-xs text-muted-foreground">{ar ? 'تتبع الطلبات منذ' : 'Track orders since'}
            <Input type="date" value={cfg.crm_tracking_from ?? ''} onChange={(e) => setCfg({ ...cfg, crm_tracking_from: e.target.value })} /></label>
          {([['crm_late_purchased_days', 'purchased'], ['crm_late_shipped_us_days', 'shipped_us'], ['crm_late_at_warehouse_days', 'at_warehouse'],
            ['crm_late_in_transit_days', 'in_transit'], ['crm_late_arrived_days', 'arrived']] as [string, Stage][]).map(([k, s]) => (
            <label key={k} className="space-y-1 text-xs text-muted-foreground">{ar ? `متأخر بعد أيام: ${tr(stageLabel[s], ar)}` : `Late after days: ${tr(stageLabel[s], ar)}`}
              <Input inputMode="numeric" value={cfg[k] ?? ''} onChange={(e) => setCfg({ ...cfg, [k]: e.target.value })} /></label>
          ))}
          <div className="flex items-end sm:col-span-3 lg:col-span-6"><Button size="sm" onClick={saveCfg}><Save className="h-4 w-4" />{ar ? 'حفظ الإعدادات' : 'Save settings'}</Button></div>
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {WORK.map((s) => (
          <button key={s} onClick={() => setStage(s)} className={`rounded-xl border bg-background p-3 text-start ${stage === s ? 'border-primary' : 'border-border'}`}>
            <p className="text-2xl font-semibold tabular-nums">{num(counts[s]?.n ?? 0)}</p>
            <p className="text-xs font-medium">{tr(stageLabel[s], ar)}</p>
            {(counts[s]?.late ?? 0) > 0 && <p className="text-xs text-red-700">{num(counts[s].late)} {ar ? 'متأخرة' : 'late'}</p>}
          </button>
        ))}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex gap-1 overflow-x-auto">
          {tabs.map(([v, l, n]) => (
            <button key={v} onClick={() => setStage(v)} className={`shrink-0 rounded-full px-3 py-1.5 text-sm ${stage === v ? (v === 'late' ? 'bg-red-600 text-white' : 'bg-primary text-primary-foreground') : 'bg-background text-muted-foreground'}`}>
              {v === 'late' && <AlertTriangle className="me-1 inline h-3.5 w-3.5" />}{l} <span className="tabular-nums opacity-70">{num(n)}</span>
            </button>
          ))}
        </div>
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground ltr:left-3 rtl:right-3" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} className="ltr:pl-9 rtl:pr-9" placeholder={ar ? 'عميل أو منتج أو رقم تتبع أو رمز' : 'Customer, product, tracking or code'} />
        </div>
      </div>

      <div className="space-y-2">
        {list.slice(0, 200).map((r) => <Row key={r.id} r={r} ar={ar} onSaved={load} />)}
        {list.length === 0 && <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {stage === 'late' ? (ar ? 'لا شيء متأخر.' : 'Nothing is late.') : (ar ? 'لا قطع في هذه المرحلة.' : 'No lines at this stage.')}</p>}
      </div>
    </StaffShell>
  );
}

// One line with quick boxes for the next thing staff learn about it.
function Row({ r, ar, onSaved }: { r: ItemStage; ar: boolean; onSaved: () => void }) {
  const [track, setTrack] = useState(r.us_tracking ?? '');
  const [pe, setPe] = useState(r.pe_code ?? '');
  const [lb, setLb] = useState(r.actual_weight_lb === null ? '' : String(r.actual_weight_lb));
  const [busy, setBusy] = useState(false);
  const dirty = track !== (r.us_tracking ?? '') || pe !== (r.pe_code ?? '') || lb !== (r.actual_weight_lb === null ? '' : String(r.actual_weight_lb));

  const save = async () => {
    const w = lb.trim() === '' ? null : Number(lb);
    if (w !== null && (!Number.isFinite(w) || w < 0)) { toast.error(ar ? 'راجع الوزن' : 'Check the weight'); return; }
    setBusy(true);
    const { error } = await crm.from('crm_order_items').update({
      us_tracking: track.trim() || null, pe_code: pe.trim().toUpperCase() || null, actual_weight_lb: w,
    }).eq('id', r.id);
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    toast.success(ar ? 'تم الحفظ' : 'Saved');
    onSaved();
  };

  const intlUrl = r.intl_tracking && r.carrier ? trackUrl(r.carrier, r.intl_tracking) : null;
  return (
    <div className={`rounded-xl border bg-background p-3 ${r.late ? 'border-red-300' : 'border-border'}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className={`rounded-full px-2 py-0.5 text-xs ${stageClass[r.stage]}`}>{tr(stageLabel[r.stage], ar)}</span>
        <span className={`text-xs tabular-nums ${r.late ? 'font-medium text-red-700' : 'text-muted-foreground'}`}>
          {r.days_in_stage === null ? '' : `${num(r.days_in_stage)} ${ar ? 'يوم' : 'days'}`}{r.late ? (ar ? ' · متأخرة' : ' · late') : ''}</span>
        {r.customer_id ? <Link to={`/admin/customers/${r.customer_id}`} className="font-medium text-primary hover:underline">{r.customer_name}</Link> : <span className="font-medium">{r.customer_name ?? '—'}</span>}
        <span className="text-xs text-muted-foreground">#{r.sheet_no} · {r.order_date}</span>
        <span className="min-w-0 flex-1 truncate">
          {r.link ? <a href={productHref(r.link) ?? undefined} target="_blank" rel="noreferrer" className="hover:underline">{r.product_name || r.store_host}</a> : (r.product_name || r.store_host)}
          {r.store_host && <span className="text-xs text-muted-foreground" dir="ltr"> · {r.store_host}</span>}
        </span>
        {intlUrl && <a href={intlUrl} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline" dir="ltr">{r.carrier?.toUpperCase()} {r.intl_tracking}</a>}
      </div>
      {['purchased', 'shipped_us', 'at_warehouse'].includes(r.stage) && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="min-w-[180px] flex-1 space-y-1 text-xs text-muted-foreground">{ar ? 'رقم التتبع الأمريكي' : 'US tracking'}
            <span className="flex gap-1"><Input dir="ltr" className="h-9" value={track} onChange={(e) => setTrack(e.target.value)} />
              {track && <a href={usTrackUrl(track)} target="_blank" rel="noreferrer" className="flex items-center text-primary" aria-label={ar ? 'تتبع' : 'Track'}><ExternalLink className="h-4 w-4" /></a>}</span></label>
          <label className="w-40 space-y-1 text-xs text-muted-foreground">{ar ? 'رمز بلانيت إكسبريس' : 'Planet Express code'}
            <Input dir="ltr" className="h-9 uppercase" value={pe} onChange={(e) => setPe(e.target.value)} /></label>
          <label className="w-28 space-y-1 text-xs text-muted-foreground">{ar ? 'الوزن الفعلي lb' : 'Weight lb'}
            <Input inputMode="decimal" className="h-9" value={lb} onChange={(e) => setLb(e.target.value)} /></label>
          <Button size="sm" className="h-9" disabled={!dirty || busy} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{ar ? 'حفظ' : 'Save'}</Button>
        </div>
      )}
    </div>
  );
}
