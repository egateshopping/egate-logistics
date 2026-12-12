import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search, Package, CheckCircle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { AdminOrderCard } from '@/components/admin/AdminOrderCard';
import { AdminDisputeCard } from '@/components/admin/AdminDisputeCard';
import { StaffShell, StaffLoading } from '@/components/staff/StaffShell';
import { STAGES, stageOf, type StageKey } from '@/components/staff/stages';
import { useAdminData } from '@/hooks/useAdminData';
import type { Order, Profile } from '@/lib/supabase';

// Orders grouped by the stage the team works in. The tab is kept in the address (?stage=),
// so the overview's queues open straight onto their list.

const OPEN: StageKey[] = ['price', 'payment', 'buy', 'inbound', 'warehouse', 'transit', 'issues'];

export default function AdminOrders() {
  const { user, isAdmin, isLoading: authLoading } = useAuth();
  const { lang } = useLanguage();
  const ar = lang === 'ar';
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const stage = (params.get('stage') ?? 'open') as StageKey | 'open' | 'all';
  const [q, setQ] = useState('');
  const { orders, disputes, loading, reload } = useAdminData(isAdmin);

  useEffect(() => {
    if (!authLoading && (!user || !isAdmin)) navigate('/');
  }, [authLoading, user, isAdmin, navigate]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const o of orders) { const k = stageOf(o); c[k] = (c[k] ?? 0) + 1; }
    c.issues = (c.issues ?? 0) + disputes.length;
    c.open = OPEN.reduce((a, k) => a + (k === 'issues' ? (c.issues ?? 0) : (c[k] ?? 0)), 0);
    c.all = orders.length;
    return c;
  }, [orders, disputes]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return orders.filter((o) => {
      const k = stageOf(o);
      if (stage === 'open' && !OPEN.includes(k)) return false;
      if (stage !== 'open' && stage !== 'all' && k !== stage) return false;
      if (!needle) return true;
      return [o.id, o.product_title, o.package_code, o.domestic_tracking, o.international_tracking, o.profiles?.full_name, o.profiles?.phone]
        .some((v) => (v ?? '').toString().toLowerCase().includes(needle));
    });
  }, [orders, stage, q]);

  if (authLoading || loading) return <StaffLoading />;

  const tabs: { key: string; label: string }[] = [
    { key: 'open', label: ar ? 'المفتوحة' : 'Open' },
    ...STAGES.map((s) => ({ key: s.key, label: ar ? s.ar : s.en })),
    { key: 'all', label: ar ? 'الكل' : 'All' },
  ];
  const hint = STAGES.find((s) => s.key === stage);

  return (
    <StaffShell
      title={ar ? 'الطلبات' : 'Orders'}
      subtitle={hint ? (ar ? hint.hint_ar : hint.hint_en) : (ar ? 'كل الطلبات حسب مرحلتها' : 'Every order, by the stage it is in')}
      actions={<Button variant="outline" size="sm" onClick={reload} className="gap-2"><RefreshCw className="h-4 w-4" />{ar ? 'تحديث' : 'Refresh'}</Button>}
    >
      <div className="relative mb-4">
        <Search className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground ltr:left-3 rtl:right-3" />
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} className="h-11 bg-background ltr:pl-10 rtl:pr-10"
          placeholder={ar ? 'ابحث برقم الطلب أو الكود أو رقم التتبع أو اسم العميل أو هاتفه' : 'Search by order, package code, tracking number, customer or phone'} />
      </div>

      <div className="-mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {tabs.map((t) => {
          const n = counts[t.key] ?? 0;
          const on = stage === t.key;
          return (
            <button key={t.key} onClick={() => setParams(t.key === 'open' ? {} : { stage: t.key })}
              className={`flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm
                ${on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-foreground hover:border-primary/40'}`}>
              {t.label}
              <span className={`rounded-full px-1.5 text-xs tabular-nums ${on ? 'bg-white/20' : 'bg-secondary text-muted-foreground'}`}>{n}</span>
            </button>
          );
        })}
      </div>

      {stage === 'issues' && disputes.length > 0 && (
        <section className="mb-6 space-y-3">
          <h2 className="text-sm font-semibold text-muted-foreground">{ar ? 'بلاغات العملاء المفتوحة' : 'Open customer reports'}</h2>
          {disputes.map((d) => (
            <AdminDisputeCard key={d.id} dispute={d} order={d.orders as Order} profile={d.profiles as Profile} onUpdate={reload} />
          ))}
        </section>
      )}

      {list.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-background py-16 text-center">
          {stage === 'open' || stage === 'all'
            ? <Package className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
            : <CheckCircle className="mx-auto mb-3 h-10 w-10 text-success" />}
          <p className="text-muted-foreground">{q ? (ar ? 'لا نتائج لهذا البحث' : 'No orders match this search') : (ar ? 'لا شيء هنا الآن' : 'Nothing here right now')}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {list.map((o) => <AdminOrderCard key={o.id} order={o} profile={o.profiles as Profile} onUpdate={reload} />)}
        </div>
      )}
    </StaffShell>
  );
}
