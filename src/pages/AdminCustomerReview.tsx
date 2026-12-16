import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, GitMerge, Loader2, UserPlus, UserCheck, X } from 'lucide-react';
import { StaffShell, StaffLoading } from '@/components/staff/StaffShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { toast } from 'sonner';
import { CrmOrder, crm, fetchAll, money } from '@/lib/crm';

type Pair = { a_id: string; a_code: string; a_name: string; a_phone: string | null; b_id: string; b_code: string; b_name: string; b_phone: string | null; reason: string };
type Lite = { id: string; code: string; display_name: string; phone: string | null; orders: number };

// Two queues the sheet cannot settle by itself: customers that may be the same person,
// and orders with no customer name. Each decision is kept, so the next sync does not undo it.
export default function AdminCustomerReview() {
  const { isAdmin, isLoading } = useAuth();
  const ar = useLanguage().lang === 'ar';
  const navigate = useNavigate();
  const [pairs, setPairs] = useState<Pair[] | null>(null);
  const [orphans, setOrphans] = useState<CrmOrder[]>([]);
  const [people, setPeople] = useState<Lite[]>([]);
  const [orders, setOrders] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState('');

  const load = async () => {
    const [p, o, c] = await Promise.all([
      fetchAll<Pair>('crm_duplicate_candidates'),
      fetchAll<CrmOrder>('crm_orders', '*', (q) => q.is('customer_id', null).order('order_date', { ascending: false })),
      fetchAll<Lite>('crm_customer_stats', 'id,code,display_name,phone,orders'),
    ]);
    setPairs(p); setOrphans(o); setPeople(c);
    setOrders(Object.fromEntries(c.map((x) => [x.id, x.orders])));
  };
  useEffect(() => {
    if (!isLoading && !isAdmin) { navigate('/'); return; }
    if (isAdmin) load();
  }, [isAdmin, isLoading]);

  if (isLoading || pairs === null) return <StaffLoading />;

  const merge = async (keep: string, drop: string) => {
    setBusy(drop);
    const { error } = await crm.rpc('crm_merge_customers', { p_keep: keep, p_drop: drop });
    setBusy('');
    if (error) { toast.error(error.message); return; }
    toast.success(ar ? 'تم الدمج' : 'Merged');
    load();
  };
  const notSame = async (a: string, b: string) => {
    setBusy(a + b);
    const [x, y] = a < b ? [a, b] : [b, a];
    const { error } = await crm.from('crm_not_duplicates').insert({ a: x, b: y });
    setBusy('');
    if (error) { toast.error(error.message); return; }
    load();
  };

  const Back = ar ? ArrowRight : ArrowLeft;
  return (
    <StaffShell
      title={ar ? 'مراجعة العملاء' : 'Customer review'}
      subtitle={ar ? 'عملاء قد يكونون الشخص نفسه، وطلبات بلا اسم عميل.' : 'Customers who may be the same person, and orders with no customer name.'}
      actions={<Button asChild variant="ghost" size="sm"><Link to="/admin/customers"><Back className="h-4 w-4" />{ar ? 'العملاء' : 'Customers'}</Link></Button>}
    >
      <h2 className="mb-3 text-lg font-semibold">{ar ? 'تكرار محتمل' : 'Possible duplicates'} <span className="text-sm font-normal text-muted-foreground">{pairs.length}</span></h2>
      {pairs.length === 0 && <p className="mb-8 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{ar ? 'لا شيء للمراجعة.' : 'Nothing to review.'}</p>}
      <div className="mb-8 space-y-2">
        {pairs.map((p) => (
          <div key={p.a_id + p.b_id} className="grid gap-3 rounded-xl border border-border bg-background p-4 md:grid-cols-[1fr_1fr_auto] md:items-center">
            {[['a', p.a_id, p.a_code, p.a_name, p.a_phone], ['b', p.b_id, p.b_code, p.b_name, p.b_phone]].map(([k, id, code, name, phone]) => (
              <Link key={k as string} to={`/admin/customers/${id}`} className="rounded-lg bg-secondary/50 p-3 hover:bg-secondary">
                <p className="font-medium">{name}</p>
                <p className="text-xs text-muted-foreground" dir="ltr">{code} · {phone || (ar ? 'بلا هاتف' : 'no phone')} · {orders[id as string] ?? 0} {ar ? 'طلب' : 'orders'}</p>
              </Link>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={!!busy} onClick={() => merge(p.a_id, p.b_id)}>{busy === p.b_id ? <Loader2 className="h-4 w-4 animate-spin" /> : <GitMerge className="h-4 w-4" />}{ar ? `دمج في ${p.a_code}` : `Merge into ${p.a_code}`}</Button>
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => merge(p.b_id, p.a_id)}>{ar ? `في ${p.b_code}` : `Into ${p.b_code}`}</Button>
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => notSame(p.a_id, p.b_id)}><X className="h-4 w-4" />{ar ? 'شخصان مختلفان' : 'Different people'}</Button>
            </div>
          </div>
        ))}
      </div>

      <h2 className="mb-1 text-lg font-semibold">{ar ? 'طلبات بلا اسم عميل' : 'Orders with no customer name'} <span className="text-sm font-normal text-muted-foreground">{orphans.length}</span></h2>
      <p className="mb-3 text-sm text-muted-foreground">{ar ? 'في الشيت سطر فيه تاريخ ولا اسم. اختر العميل أو أنشئ ملفاً جديداً.' : 'The sheet has a dated line with no name. Pick the customer or start a new file.'}</p>
      <div className="space-y-2">
        {orphans.map((o) => <OrphanRow key={o.id} o={o} people={people} ar={ar} onDone={load} />)}
      </div>
    </StaffShell>
  );
}

function OrphanRow({ o, people, ar, onDone }: { o: CrmOrder; people: Lite[]; ar: boolean; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const hits = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (n.length < 2) return [];
    const d = n.replace(/\D/g, '').replace(/^0+/, '');
    return people.filter((p) => p.display_name.toLowerCase().includes(n) || p.code.toLowerCase().includes(n)
      || (d.length >= 4 && (p.phone ?? '').replace(/\D/g, '').includes(d))).slice(0, 6);
  }, [q, people]);

  const assign = async (customerId: string) => {
    setBusy(true);
    const { error } = await crm.from('crm_orders').update({ customer_id: customerId }).eq('id', o.id);
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    toast.success(ar ? 'تم ربط الطلب' : 'Order filed');
    onDone();
  };
  const create = async () => {
    if (q.trim().length < 2) { toast.error(ar ? 'اكتب اسم العميل أولاً' : 'Type the customer name first'); return; }
    setBusy(true);
    const { data, error } = await crm.from('crm_customers').insert({ display_name: q.trim(), channel: o.channel }).select('id').single();
    if (error || !data) { setBusy(false); toast.error(error?.message ?? 'Error'); return; }
    await assign((data as { id: string }).id);
  };

  return (
    <div className="space-y-2 rounded-xl border border-border bg-background p-4">
      <div className="flex flex-wrap items-center gap-x-3 text-sm">
        <span className="tabular-nums text-muted-foreground">{o.order_date}</span>
        <span className="text-xs text-muted-foreground">{o.source === 'alibaba' ? 'Alibaba' : (ar ? 'الشيت' : 'Sheet')} #{o.sheet_no}</span>
        <span>{o.item_count} {ar ? 'قطعة' : 'items'}</span>
        <span className="ms-auto font-medium tabular-nums">{money(o.total_usd, o.total_iqd)}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Input className="min-w-[200px] flex-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder={ar ? 'ابحث عن العميل بالاسم أو الهاتف' : 'Find the customer by name or phone'} />
        <Button variant="outline" size="sm" className="h-10" disabled={busy} onClick={create}><UserPlus className="h-4 w-4" />{ar ? 'عميل جديد بهذا الاسم' : 'New customer with this name'}</Button>
      </div>
      {hits.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {hits.map((p) => (
            <Button key={p.id} size="sm" variant="secondary" disabled={busy} onClick={() => assign(p.id)}>
              <UserCheck className="h-4 w-4" />{p.display_name} <span className="text-xs opacity-60">{p.code}</span>
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
