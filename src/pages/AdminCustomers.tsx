import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Search, AlertTriangle, BarChart3, PhoneOff, MapPinOff, Wallet } from 'lucide-react';
import { StaffShell, StaffLoading } from '@/components/staff/StaffShell';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { CustomerStats, Segment, L, tr, num, money, segmentClass, fetchAll, crm } from '@/lib/crm';

type Tab = 'all' | Segment | 'missing' | 'due';
type Sort = 'orders' | 'last' | 'usd' | 'iqd' | 'name';

export default function AdminCustomers() {
  const { isAdmin, isLoading } = useAuth();
  const ar = useLanguage().lang === 'ar';
  const navigate = useNavigate();
  const [rows, setRows] = useState<CustomerStats[] | null>(null);
  const [review, setReview] = useState(0);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const [sort, setSort] = useState<Sort>('orders');

  useEffect(() => {
    if (!isLoading && !isAdmin) { navigate('/'); return; }
    if (!isAdmin) return;
    (async () => {
      setRows(await fetchAll<CustomerStats>('crm_customer_stats'));
      const [{ count: d }, { count: o }] = await Promise.all([
        crm.from('crm_duplicate_candidates').select('a_id', { count: 'exact', head: true }),
        crm.from('crm_orders').select('id', { count: 'exact', head: true }).is('customer_id', null),
      ]);
      setReview((d ?? 0) + (o ?? 0));
    })().catch(() => setRows([]));
  }, [isAdmin, isLoading]);

  const counts = useMemo(() => {
    const c = { all: 0, new: 0, active: 0, loyal: 0, dormant: 0, none: 0, missing: 0, due: 0 } as Record<Tab, number>;
    (rows ?? []).forEach((r) => {
      c.all++; c[r.segment]++;
      if (r.missing_phone || r.missing_address) c.missing++;
      if (r.due_iqd > 0 || r.due_usd > 0) c.due++;
    });
    return c;
  }, [rows]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase().replace(/\s+/g, ' ');
    const digits = needle.replace(/\D/g, '').replace(/^0+/, '');
    let r = (rows ?? []).filter((c) => {
      if (tab === 'missing' ? !(c.missing_phone || c.missing_address)
        : tab === 'due' ? !(c.due_iqd > 0 || c.due_usd > 0)
        : tab !== 'all' && c.segment !== tab) return false;
      if (!needle) return true;
      return c.display_name.toLowerCase().includes(needle) || c.code.toLowerCase().includes(needle)
        || (digits.length >= 4 && (c.phone ?? '').replace(/\D/g, '').includes(digits));
    });
    const by: Record<Sort, (a: CustomerStats, b: CustomerStats) => number> = {
      orders: (a, b) => b.orders - a.orders,
      last: (a, b) => (b.last_order ?? '').localeCompare(a.last_order ?? ''),
      usd: (a, b) => b.total_usd - a.total_usd,
      iqd: (a, b) => b.total_iqd - a.total_iqd,
      name: (a, b) => a.display_name.localeCompare(b.display_name),
    };
    r = [...r].sort(by[sort]);
    return r;
  }, [rows, q, tab, sort]);

  if (isLoading || rows === null) return <StaffLoading />;

  const tabs: [Tab, string][] = [
    ['all', ar ? 'الكل' : 'All'], ['loyal', tr(L.segment.loyal, ar)], ['active', tr(L.segment.active, ar)],
    ['new', tr(L.segment.new, ar)], ['dormant', tr(L.segment.dormant, ar)],
    ['missing', ar ? 'بيانات ناقصة' : 'Missing details'], ['due', ar ? 'عليهم مبالغ' : 'Owing'],
  ];
  const sorts: [Sort, string][] = [
    ['orders', ar ? 'الأكثر طلباً' : 'Most orders'], ['last', ar ? 'آخر طلب' : 'Last order'],
    ['usd', ar ? 'الأعلى بالدولار' : 'Top in $'], ['iqd', ar ? 'الأعلى بالدينار' : 'Top in IQD'], ['name', ar ? 'الاسم' : 'Name'],
  ];

  return (
    <StaffShell
      title={ar ? 'العملاء' : 'Customers'}
      subtitle={ar ? `${num(counts.all)} عميلاً من شيت الطلبات، يُحدَّث مع كل مزامنة.` : `${num(counts.all)} customers from the orders sheet, refreshed on every sync.`}
      actions={<>
        <Button asChild variant="outline" size="sm"><Link to="/admin/reports"><BarChart3 className="h-4 w-4" />{ar ? 'التقارير والمتابعة' : 'Reports & follow-up'}</Link></Button>
        <Button asChild variant={review ? 'default' : 'outline'} size="sm"><Link to="/admin/customers/review"><AlertTriangle className="h-4 w-4" />{ar ? 'مراجعة' : 'Review'}{review ? ` · ${review}` : ''}</Link></Button>
      </>}
    >
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {([
          ['loyal', counts.loyal], ['active', counts.active], ['new', counts.new], ['dormant', counts.dormant],
        ] as [Segment, number][]).map(([s, n]) => (
          <button key={s} onClick={() => setTab(s)} className={`rounded-xl border bg-background p-4 text-start transition-colors hover:border-primary/50 ${tab === s ? 'border-primary' : 'border-border'}`}>
            <p className="text-2xl font-semibold tabular-nums">{num(n)}</p>
            <p className="text-sm font-medium">{tr(L.segment[s], ar)}</p>
            <p className="text-xs text-muted-foreground">{tr(L.segmentHint[s], ar)}</p>
          </button>
        ))}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground ltr:left-3 rtl:right-3" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} className="ltr:pl-9 rtl:pr-9"
            placeholder={ar ? 'ابحث بالاسم أو الهاتف أو رقم العميل' : 'Search by name, phone or customer number'} />
        </div>
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-10 rounded-md border border-input bg-background px-3 text-sm">
          {sorts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>

      <div className="mb-4 flex gap-1 overflow-x-auto pb-1">
        {tabs.map(([v, l]) => (
          <button key={v} onClick={() => setTab(v)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-sm ${tab === v ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:text-foreground'}`}>
            {l} <span className="tabular-nums opacity-70">{num(counts[v])}</span>
          </button>
        ))}
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-background">
        <div className="hidden grid-cols-[minmax(0,2.2fr)_minmax(0,1.2fr)_0.6fr_minmax(0,1.6fr)_0.9fr_0.8fr] gap-3 border-b border-border px-4 py-2 text-xs text-muted-foreground md:grid">
          <span>{ar ? 'العميل' : 'Customer'}</span><span>{ar ? 'الهاتف' : 'Phone'}</span><span>{ar ? 'الطلبات' : 'Orders'}</span>
          <span>{ar ? 'الإجمالي' : 'Total'}</span><span>{ar ? 'آخر طلب' : 'Last order'}</span><span>{ar ? 'التصنيف' : 'Segment'}</span>
        </div>
        {list.slice(0, 300).map((c) => (
          <Link key={c.id} to={`/admin/customers/${c.id}`}
            className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 border-b border-border px-4 py-3 last:border-0 hover:bg-secondary/50 md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.2fr)_0.6fr_minmax(0,1.6fr)_0.9fr_0.8fr] md:items-center">
            <div className="min-w-0">
              <p className="truncate font-medium">{c.display_name}</p>
              <p className="text-xs text-muted-foreground">{c.code}{c.city ? ` · ${c.city}` : ''}</p>
            </div>
            <div className="text-sm md:order-none" dir="ltr">
              {c.phone ? <span className="tabular-nums">{c.phone}</span>
                : <span className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"><PhoneOff className="h-3.5 w-3.5" />{ar ? 'بلا هاتف' : 'No phone'}</span>}
              {c.missing_address && c.phone && <MapPinOff className="ms-2 inline h-3.5 w-3.5 text-amber-600" aria-label={ar ? 'بلا عنوان' : 'No address'} />}
            </div>
            <span className="text-sm tabular-nums">{num(c.orders)}<span className="text-muted-foreground md:hidden"> {ar ? 'طلب' : 'orders'}</span></span>
            <span className="text-sm tabular-nums">
              {money(c.total_usd, c.total_iqd)}
              {(c.due_iqd > 0 || c.due_usd > 0) && <span className="ms-2 inline-flex items-center gap-1 text-xs text-red-700 dark:text-red-300"><Wallet className="h-3 w-3" />{money(c.due_usd, c.due_iqd)}</span>}
            </span>
            <span className="text-sm tabular-nums text-muted-foreground">{c.last_order ?? '—'}</span>
            <span><span className={`rounded-full px-2 py-0.5 text-xs ${segmentClass[c.segment]}`}>{tr(L.segment[c.segment], ar)}</span></span>
          </Link>
        ))}
        {list.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">{ar ? 'لا نتائج.' : 'No results.'}</p>}
        {list.length > 300 && <p className="p-3 text-center text-xs text-muted-foreground">{ar ? `أول 300 من ${num(list.length)}، استخدم البحث للباقي.` : `First 300 of ${num(list.length)}; search to find the rest.`}</p>}
      </div>
    </StaffShell>
  );
}
