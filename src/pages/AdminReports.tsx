import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { StaffShell, StaffLoading } from '@/components/staff/StaffShell';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { CrmItem, CrmOrder, IntlShipment, OrderProfit, crm, fetchAll, money, num } from '@/lib/crm';
import { OrderCard } from '@/pages/AdminCustomerFile';

type Month = { month: string; orders: number; cancelled: number; customers: number; new_customers: number; items: number; total_usd: number; total_iqd: number; facebook: number; whatsapp: number; revenue_known_usd: number; profit_usd: number; domestic_usd: number; orders_missing_cost: number; net_profit_usd: number; orders_with_net: number; intl_cost_usd: number };
type Store = { store_host: string; items: number; orders: number; customers: number; total_usd: number; total_iqd: number };
type Tab = 'followup' | 'months' | 'stores';
type Queue = 'owing' | 'undelivered' | 'nopay';

export default function AdminReports() {
  const { isAdmin, isLoading } = useAuth();
  const ar = useLanguage().lang === 'ar';
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('followup');
  const [queue, setQueue] = useState<Queue>('owing');
  const [since, setSince] = useState(() => new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10));
  const [months, setMonths] = useState<Month[] | null>(null);
  const [stores, setStores] = useState<Store[]>([]);
  const [orders, setOrders] = useState<CrmOrder[]>([]);
  const [items, setItems] = useState<CrmItem[]>([]);
  const [profits, setProfits] = useState<Record<string, OrderProfit>>({});
  const [intl, setIntl] = useState<Record<string, IntlShipment>>({});

  const loadOrders = async () => {
    const os = await fetchAll<CrmOrder>('crm_order_money', '*', (q) => q.gte('order_date', since).neq('status', 'cancelled').order('order_date', { ascending: false }));
    setOrders(os);
    const ids = os.map((o) => o.id);
    const its: CrmItem[] = [];
    for (let i = 0; i < ids.length; i += 200) its.push(...await fetchAll<CrmItem>('crm_order_items', '*', (q) => q.in('order_id', ids.slice(i, i + 200))));
    setItems(its);
    const pr: OrderProfit[] = [];
    for (let i = 0; i < ids.length; i += 200) pr.push(...await fetchAll<OrderProfit>('crm_order_profit', '*', (q) => q.in('order_id', ids.slice(i, i + 200))));
    setProfits(Object.fromEntries(pr.map((p) => [p.order_id, p])));
    const sids = [...new Set(its.map((i) => i.intl_shipment_id).filter(Boolean))] as string[];
    if (sids.length) {
      const { data: sh } = await crm.from('crm_intl_shipments').select('*').in('id', sids);
      setIntl(Object.fromEntries(((sh ?? []) as IntlShipment[]).map((x) => [x.id, x])));
    }
  };

  useEffect(() => {
    if (!isLoading && !isAdmin) { navigate('/'); return; }
    if (!isAdmin) return;
    (async () => {
      const [m, s] = await Promise.all([
        fetchAll<Month>('crm_monthly', '*', (q) => q.order('month', { ascending: false })),
        fetchAll<Store>('crm_store_stats', '*', (q) => q.order('items', { ascending: false }).limit(25)),
      ]);
      setMonths(m); setStores(s);
    })();
  }, [isAdmin, isLoading]);
  useEffect(() => { if (isAdmin) loadOrders(); }, [isAdmin, since]);

  const queues = useMemo(() => ({
    owing: orders.filter((o) => (o.due_iqd ?? 0) > 0 || (o.due_usd ?? 0) > 0),
    undelivered: orders.filter((o) => o.status === 'purchased' && !o.delivered_at),
    nopay: orders.filter((o) => !o.payment_mode && !o.paid_in_full),
  }), [orders]);

  if (isLoading || months === null) return <StaffLoading />;

  const total = months.reduce((a, m) => ({ orders: a.orders + m.orders, usd: a.usd + Number(m.total_usd), iqd: a.iqd + Number(m.total_iqd) }), { orders: 0, usd: 0, iqd: 0 });
  const Back = ar ? ArrowRight : ArrowLeft;
  const tabs: [Tab, string][] = [['followup', ar ? 'المتابعة' : 'Follow-up'], ['months', ar ? 'حسب الشهر' : 'By month'], ['stores', ar ? 'حسب المتجر' : 'By store']];
  const qs: [Queue, string, string][] = [
    ['owing', ar ? 'عليها مبالغ' : 'Money owed', ar ? 'عربون دُفع ولم يُسدَّد الباقي، أو دفع عند الاستلام ولم يُسجَّل السداد.' : 'Deposit paid and balance open, or pay-on-delivery not yet settled.'],
    ['undelivered', ar ? 'اشتُريت ولم تُسلَّم' : 'Bought, not delivered', ar ? 'حالتها تم الشراء في الشيت ولم يُسجَّل تسليمها.' : 'Marked purchased in the sheet, with no delivery recorded.'],
    ['nopay', ar ? 'طريقة الدفع غير مسجلة' : 'Payment not recorded', ar ? 'لا يُعرف هل الدفع عند الاستلام أم بعربون.' : 'Not known whether pay-on-delivery or deposit.'],
  ];

  return (
    <StaffShell
      title={ar ? 'التقارير والمتابعة' : 'Reports & follow-up'}
      subtitle={ar ? `${num(total.orders)} طلباً بقيمة ${money(total.usd, total.iqd)} منذ بداية الشيت.` : `${num(total.orders)} orders worth ${money(total.usd, total.iqd)} since the sheet began.`}
      actions={<Button asChild variant="ghost" size="sm"><Link to="/admin/customers"><Back className="h-4 w-4" />{ar ? 'العملاء' : 'Customers'}</Link></Button>}
    >
      <div className="mb-5 flex gap-1">
        {tabs.map(([v, l]) => (
          <button key={v} onClick={() => setTab(v)} className={`rounded-full px-4 py-1.5 text-sm ${tab === v ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground'}`}>{l}</button>
        ))}
      </div>

      {tab === 'followup' && <>
        <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">{ar ? 'الطلبات منذ' : 'Orders since'}
            <input type="date" value={since} onChange={(e) => setSince(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2" /></label>
          <span className="text-muted-foreground">{ar ? 'الطلبات الأقدم مستبعدة لأن الشيت لم يسجّل سدادها ولا تسليمها.' : 'Older orders are left out: the sheet never recorded their payment or delivery.'}</span>
        </div>
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          {qs.map(([v, l, hint]) => (
            <button key={v} onClick={() => setQueue(v)} className={`rounded-xl border bg-background p-4 text-start ${queue === v ? 'border-primary' : 'border-border'}`}>
              <p className="text-2xl font-semibold tabular-nums">{num(queues[v].length)}</p>
              <p className="text-sm font-medium">{l}</p>
              <p className="text-xs text-muted-foreground">{hint}</p>
            </button>
          ))}
        </div>
        <div className="space-y-2">
          {queues[queue].slice(0, 150).map((o) => (
            <div key={o.id}>
              <OrderCard key={o.id + items.length} o={o} items={items.filter((i) => i.order_id === o.id)} ar={ar} onSaved={loadOrders} showCustomer profit={profits[o.id]} intl={intl} />
              {o.customer_id && <Link to={`/admin/customers/${o.customer_id}`} className="ms-4 text-xs text-primary">{ar ? 'ملف العميل' : 'Customer file'}</Link>}
            </div>
          ))}
          {queues[queue].length === 0 && <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{ar ? 'لا شيء هنا.' : 'Nothing here.'}</p>}
        </div>
      </>}

      {tab === 'months' && (
        <div className="overflow-x-auto rounded-xl border border-border bg-background">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground"><tr className="border-b border-border">
              {[ar ? 'الشهر' : 'Month', ar ? 'الطلبات' : 'Orders', ar ? 'العملاء' : 'Customers', ar ? 'جدد' : 'New', ar ? 'القطع' : 'Items', ar ? 'بالدولار' : 'USD', ar ? 'بالدينار' : 'IQD', ar ? 'الربح قبل الشحن الدولي $' : 'Profit before air $', ar ? 'هامش' : 'Margin', ar ? 'صافي الربح $' : 'Net profit $', ar ? 'بلا سعر شراء' : 'No cost', ar ? 'فيسبوك' : 'Facebook', ar ? 'واتساب' : 'WhatsApp', ar ? 'ملغى' : 'Cancelled']
                .map((h) => <th key={h} className="px-3 py-2 text-start font-normal">{h}</th>)}
            </tr></thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month} className="border-b border-border last:border-0 tabular-nums">
                  <td className="px-3 py-2">{m.month.slice(0, 7)}</td><td className="px-3 py-2 font-medium">{num(m.orders)}</td>
                  <td className="px-3 py-2">{num(m.customers)}</td><td className="px-3 py-2">{num(m.new_customers)}</td><td className="px-3 py-2">{num(m.items)}</td>
                  <td className="px-3 py-2">${num(m.total_usd)}</td><td className="px-3 py-2">{num(m.total_iqd)}</td>
                  <td className="px-3 py-2 font-medium text-emerald-700">${num(m.profit_usd)}</td>
                  <td className="px-3 py-2">{Number(m.revenue_known_usd) > 0 ? `${num((Number(m.profit_usd) / Number(m.revenue_known_usd)) * 100, 1)}%` : '—'}</td>
                  <td className="px-3 py-2 font-medium">{m.orders_with_net ? <>${num(m.net_profit_usd)} <span className="text-xs text-muted-foreground">({num(m.orders_with_net)})</span></> : '—'}</td>
                  <td className="px-3 py-2 text-amber-700">{m.orders_missing_cost ? num(m.orders_missing_cost) : ''}</td>
                  <td className="px-3 py-2">{num(m.facebook)}</td><td className="px-3 py-2">{num(m.whatsapp)}</td><td className="px-3 py-2 text-muted-foreground">{num(m.cancelled)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'stores' && (
        <div className="space-y-2 rounded-xl border border-border bg-background p-4">
          {stores.map((s) => (
            <div key={s.store_host} className="grid grid-cols-[minmax(0,1fr)_120px_auto] items-center gap-3 text-sm">
              <span className="truncate">{s.store_host}</span>
              <div className="h-2 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-primary" style={{ width: `${(s.items / (stores[0]?.items || 1)) * 100}%` }} /></div>
              <span className="text-end tabular-nums text-muted-foreground">{num(s.items)} {ar ? 'قطعة' : 'items'} · {num(s.customers)} {ar ? 'عميل' : 'customers'}</span>
            </div>
          ))}
        </div>
      )}
    </StaffShell>
  );
}
