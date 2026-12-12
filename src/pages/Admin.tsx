import { useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Truck, Package, Wallet, AlertTriangle, Navigation, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { StaffShell, StaffLoading } from '@/components/staff/StaffShell';
import { Stepper } from '@/components/staff/Stepper';
import { STAGES, stageOf, stageLabel, toneClass, SHIPMENT_STEPS, shipmentStepIndex, type StageKey } from '@/components/staff/stages';
import { useAdminData } from '@/hooks/useAdminData';
import { format } from 'date-fns';

// The admin's start screen: what needs doing now, in the order the work happens,
// then the shipments on the move and the latest orders.

const QUEUES: StageKey[] = ['price', 'payment', 'buy', 'inbound', 'warehouse', 'transit', 'issues'];
const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

export default function Admin() {
  const { user, isAdmin, isWarehouse, isLoading: authLoading } = useAuth();
  const { lang } = useLanguage();
  const ar = lang === 'ar';
  const navigate = useNavigate();
  const { orders, disputes, shipments, loading, reload } = useAdminData(isAdmin);

  useEffect(() => {
    if (authLoading) return;
    if (isWarehouse) { navigate('/warehouse'); return; }
    if (!user || !isAdmin) navigate('/');
  }, [authLoading, user, isAdmin, isWarehouse, navigate]);

  const m = useMemo(() => {
    const count: Record<string, number> = {};
    for (const o of orders) { const k = stageOf(o); count[k] = (count[k] ?? 0) + 1; }
    count.issues = (count.issues ?? 0) + disputes.length;
    const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    const paidThisMonth = orders.filter((o) => o.is_paid && new Date(o.updated_at) >= monthStart)
      .reduce((a, o) => a + Number(o.total_amount || 0), 0);
    const awaiting = orders.filter((o) => stageOf(o) === 'payment').reduce((a, o) => a + Number(o.total_amount || 0), 0);
    const moving = shipments.filter((s) => !['Delivered', 'Cancelled'].includes(s.status));
    const open = QUEUES.reduce((a, k) => a + (count[k] ?? 0), 0);
    return { count, paidThisMonth, awaiting, moving, open };
  }, [orders, disputes, shipments]);

  if (authLoading || loading) return <StaffLoading />;

  const kpis = [
    { icon: Package, label: ar ? 'طلبات مفتوحة' : 'Open orders', value: String(m.open) },
    { icon: Wallet, label: ar ? 'بانتظار الدفع' : 'Awaiting payment', value: usd(m.awaiting) },
    { icon: Wallet, label: ar ? 'مدفوع هذا الشهر' : 'Paid this month', value: usd(m.paidThisMonth) },
    { icon: Truck, label: ar ? 'شحنات في الطريق' : 'Shipments moving', value: String(m.moving.length) },
  ];

  return (
    <StaffShell
      title={ar ? 'نظرة عامة' : 'Overview'}
      subtitle={ar ? 'ما يحتاج إلى عمل الآن، بترتيب مراحل الطلب' : 'What needs doing now, in the order the work happens'}
      actions={<Button variant="outline" size="sm" onClick={reload} className="gap-2"><RefreshCw className="h-4 w-4" />{ar ? 'تحديث' : 'Refresh'}</Button>}
    >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map(({ icon: Icon, label, value }) => (
          <div key={label} className="rounded-2xl border border-border bg-background p-4">
            <Icon className="mb-3 h-4 w-4 text-muted-foreground" />
            <p className="text-2xl font-semibold tabular-nums">{value}</p>
            <p className="text-xs text-muted-foreground">{label}</p>
          </div>
        ))}
      </div>

      <h2 className="mb-3 mt-8 text-sm font-semibold text-muted-foreground">{ar ? 'قوائم العمل' : 'Work queues'}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {QUEUES.map((k) => {
          const s = STAGES.find((x) => x.key === k)!;
          const n = m.count[k] ?? 0;
          return (
            <Link key={k} to={`/admin/orders?stage=${k}`}
              className={`group rounded-2xl border bg-background p-4 transition-[transform,border-color] duration-200 hover:-translate-y-0.5
                ${n > 0 && (k === 'price' || k === 'issues' || k === 'buy') ? 'border-primary/40' : 'border-border'}`}>
              <div className="flex items-center justify-between">
                <span className={`rounded-full border px-2 py-0.5 text-[11px] ${toneClass[s.tone]}`}>{ar ? s.ar : s.en}</span>
                <ArrowUpRight className="h-4 w-4 text-muted-foreground transition-colors group-hover:text-primary rtl:-scale-x-100" />
              </div>
              <p className="mt-3 text-3xl font-semibold tabular-nums">{n}</p>
              <p className="mt-1 text-xs text-muted-foreground">{ar ? s.hint_ar : s.hint_en}</p>
            </Link>
          );
        })}
        <Link to="/warehouse" className="flex flex-col justify-between rounded-2xl bg-[#111c33] p-4 text-white">
          <span className="text-sm font-medium">{ar ? 'المخزن' : 'Warehouse'}</span>
          <span className="mt-3 text-xs text-white/70">{ar ? 'الاستلام والوزن والقياس' : 'Receive, weigh and measure'}</span>
        </Link>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-border bg-background p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{ar ? 'شحنات في الطريق' : 'Shipments on the move'}</h2>
            <Link to="/admin/shipments" className="text-sm text-primary hover:underline">{ar ? 'كل الشحنات' : 'All shipments'}</Link>
          </div>
          {m.moving.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{ar ? 'لا توجد شحنات في الطريق' : 'No shipments on the move'}</p>
          ) : (
            <ul className="space-y-5">
              {m.moving.slice(0, 5).map((s) => (
                <li key={s.id}>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="font-medium">{s.profiles?.full_name || '—'}<span className="ms-2 font-mono text-xs text-muted-foreground">{s.carrier} {s.master_tracking_number || ''}</span></span>
                    {s.last_status && (
                      <span className="flex items-center gap-1 text-xs text-primary"><Navigation className="h-3 w-3" />{s.last_status}{s.last_location ? ` · ${s.last_location}` : ''}</span>
                    )}
                  </div>
                  <Stepper steps={SHIPMENT_STEPS.map((x) => (ar ? x.ar : x.en))} current={Math.max(0, shipmentStepIndex(s.status))} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-border bg-background p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{ar ? 'أحدث الطلبات' : 'Latest orders'}</h2>
            <Link to="/admin/orders?stage=all" className="text-sm text-primary hover:underline">{ar ? 'كل الطلبات' : 'All orders'}</Link>
          </div>
          {orders.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{ar ? 'لا توجد طلبات بعد' : 'No orders yet'}</p>
          ) : (
            <ul className="divide-y divide-border">
              {orders.slice(0, 6).map((o) => {
                const k = stageOf(o);
                const tone = STAGES.find((x) => x.key === k)!.tone;
                return (
                  <li key={o.id}>
                    <Link to={`/admin/orders?stage=${k}`} className="flex items-center gap-3 py-2.5">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-secondary">
                        {o.product_image ? <img src={o.product_image} alt="" className="h-full w-full object-contain" /> : <Package className="h-4 w-4 text-muted-foreground" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{o.product_title || o.product_url}</p>
                        <p className="text-xs text-muted-foreground">{o.profiles?.full_name || '—'} · {format(new Date(o.created_at), 'd MMM')}</p>
                      </div>
                      <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] ${toneClass[tone]}`}>{stageLabel(k, ar ? 'ar' : 'en')}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {(m.count.issues ?? 0) > 0 && (
        <Link to="/admin/orders?stage=issues" className="mt-6 flex items-center gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <AlertTriangle className="h-4 w-4 text-destructive" />
          {ar ? `طلبات أو بلاغات تحتاج إلى مراجعة: ${m.count.issues}` : `Orders or reports that need a look: ${m.count.issues}`}
        </Link>
      )}
    </StaffShell>
  );
}
