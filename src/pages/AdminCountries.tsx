import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Globe, Loader2, Save, Users, Gauge, Trash2 } from 'lucide-react';
import { Layout } from '@/components/layout/Layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { untyped } from '@/lib/supabase';
import { toast } from 'sonner';

// Prices per market. The global row applies everywhere; a country field left empty uses it.
// The quote on the website and the app read these same values, so a change here applies at once.

type Country = {
  code: string; name_en: string; name_ar: string; currency: string; usd_rate: number; decimals: number;
  shipping_rate_per_lb: number | null; min_shipping: number | null; customs_rate: number | null; service_fee: number | null;
  is_active: boolean; sort: number; rate_note: string | null;
};
type Member = { user_id: string; email: string; full_name: string | null; role: string };
type Usage = { provider: string; day: string; credits: number; calls: number };

const GLOBAL_KEYS = ['shipping_rate_per_lb', 'min_shipping', 'customs_rate', 'service_fee', 'quote_safety_margin',
  'scrapedo_daily_credit_cap', 'easyparser_monthly_credit_cap'] as const;
const GLOBAL_DEFAULTS: Record<string, string> = {
  shipping_rate_per_lb: '10', min_shipping: '8', customs_rate: '10', service_fee: '2', quote_safety_margin: '0.15',
  scrapedo_daily_credit_cap: '1000', easyparser_monthly_credit_cap: '100',
};

const T = {
  en: {
    back: 'Back to Admin', title: 'Countries & pricing', sub: 'Exchange rates, price per lb, customs and fees per market.',
    global: 'Global prices (all countries)', perLb: 'Price per lb ($)', minShip: 'Minimum shipping ($)', customs: 'Customs and taxes (%)',
    fee: 'Service fee ($)', margin: 'Weight safety margin (%)', save: 'Save', saved: 'Saved',
    countries: 'Countries', rate: 'Rate per $1', useGlobal: 'Empty = global', active: 'Shown on the site',
    guards: 'Search cost limits', scrapeCap: 'Scrape.do credits a day', easyCap: 'Easyparser credits a month',
    usedToday: 'used today', usedMonth: 'used this month',
    team: 'Team', teamSub: 'The person signs up in the app first, then you add their email here.',
    email: 'Email', role: 'Role', add: 'Add', admin: 'Admin', warehouse: 'Warehouse team', remove: 'Remove',
    noAccount: 'No account with this email yet. Ask them to sign up first.',
  },
  ar: {
    back: 'العودة للإدارة', title: 'الدول والأسعار', sub: 'سعر الصرف وسعر الرطل والجمارك والرسوم لكل سوق.',
    global: 'الأسعار العامة لكل الدول', perLb: 'سعر الرطل بالدولار', minShip: 'أقل أجرة شحن بالدولار', customs: 'الجمارك والضرائب %',
    fee: 'رسوم الخدمة بالدولار', margin: 'هامش أمان الوزن %', save: 'حفظ', saved: 'تم الحفظ',
    countries: 'الدول', rate: 'مقابل الدولار', useGlobal: 'فارغ = السعر العام', active: 'ظاهرة في الموقع',
    guards: 'حدود تكلفة البحث', scrapeCap: 'رصيد Scrape.do اليومي', easyCap: 'رصيد Easyparser الشهري',
    usedToday: 'مستخدم اليوم', usedMonth: 'مستخدم هذا الشهر',
    team: 'الفريق', teamSub: 'يسجّل الشخص حساباً في التطبيق أولاً، ثم تضيف بريده هنا.',
    email: 'البريد', role: 'الدور', add: 'إضافة', admin: 'مدير', warehouse: 'فريق المخزن', remove: 'إزالة',
    noAccount: 'لا يوجد حساب بهذا البريد بعد. اطلب منه التسجيل أولاً.',
  },
};

function CountryRow({ c, g, t, lang }: { c: Country; g: Record<string, string>; t: typeof T.en; lang: string }) {
  const s = (v: number | null) => (v === null || v === undefined ? '' : String(v));
  const [rate, setRate] = useState(String(c.usd_rate));
  const [perLb, setPerLb] = useState(s(c.shipping_rate_per_lb));
  const [minShip, setMinShip] = useState(s(c.min_shipping));
  const [customs, setCustoms] = useState(s(c.customs_rate));
  const [fee, setFee] = useState(s(c.service_fee));
  const [active, setActive] = useState(c.is_active);
  const [saving, setSaving] = useState(false);
  const opt = (v: string) => (v.trim() === '' ? null : Number(v));

  const save = async () => {
    const vals = [rate, perLb, minShip, customs, fee].map(opt);
    if (!vals[0] || vals.some((v) => v !== null && (!Number.isFinite(v) || v < 0))) { toast.error('Check the numbers'); return; }
    setSaving(true);
    const { error } = await untyped.from('countries').update({
      usd_rate: vals[0], shipping_rate_per_lb: vals[1], min_shipping: vals[2], customs_rate: vals[3], service_fee: vals[4],
      is_active: active, updated_at: new Date().toISOString(),
    }).eq('code', c.code);
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success(`${t.saved} · ${lang === 'ar' ? c.name_ar : c.name_en}`);
  };

  return (
    <div className="rounded-2xl border border-border bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-semibold">{lang === 'ar' ? c.name_ar : c.name_en}</span>
          <Badge variant="outline">{c.currency}</Badge>
          {c.rate_note && <span className="text-xs text-muted-foreground">{c.rate_note}</span>}
        </div>
        <label className="flex items-center gap-2 text-sm">{t.active}<Switch checked={active} onCheckedChange={setActive} /></label>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="space-y-1"><Label className="text-xs">{c.currency} {t.rate}</Label><Input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">{t.perLb}</Label><Input inputMode="decimal" placeholder={g.shipping_rate_per_lb} value={perLb} onChange={(e) => setPerLb(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">{t.minShip}</Label><Input inputMode="decimal" placeholder={g.min_shipping} value={minShip} onChange={(e) => setMinShip(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">{t.customs}</Label><Input inputMode="decimal" placeholder={g.customs_rate} value={customs} onChange={(e) => setCustoms(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">{t.fee}</Label><Input inputMode="decimal" placeholder={g.service_fee} value={fee} onChange={(e) => setFee(e.target.value)} /></div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground">{t.useGlobal}</span>
        <Button size="sm" onClick={save} disabled={saving} className="gap-2">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{t.save}
        </Button>
      </div>
    </div>
  );
}

export default function AdminCountries() {
  const { user, isAdmin, isLoading: authLoading } = useAuth();
  const { lang } = useLanguage();
  const t = lang === 'ar' ? T.ar : T.en;
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [countries, setCountries] = useState<Country[]>([]);
  const [g, setG] = useState<Record<string, string>>({ ...GLOBAL_DEFAULTS });
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [team, setTeam] = useState<Member[]>([]);
  const [usage, setUsage] = useState<Usage[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('warehouse');

  const load = async () => {
    const monthStart = new Date(); monthStart.setDate(1);
    const [c, s, m, u] = await Promise.all([
      untyped.from('countries').select('*').order('sort'),
      untyped.from('app_settings').select('key, value').in('key', GLOBAL_KEYS as unknown as string[]),
      untyped.rpc('admin_team'),
      untyped.from('provider_usage').select('*').gte('day', monthStart.toISOString().slice(0, 10)),
    ]);
    setCountries((c.data as Country[]) ?? []);
    const next = { ...GLOBAL_DEFAULTS };
    for (const r of (s.data as { key: string; value: string }[]) ?? []) next[r.key] = r.value;
    setG(next);
    setTeam((m.data as Member[]) ?? []);
    setUsage((u.data as Usage[]) ?? []);
    setLoading(false);
  };

  useEffect(() => {
    if (authLoading) return;
    if (!user || !isAdmin) { navigate('/'); return; }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user, isAdmin]);

  const saveGlobal = async () => {
    if (GLOBAL_KEYS.some((k) => !Number.isFinite(Number(g[k])) || Number(g[k]) < 0)) { toast.error('Check the numbers'); return; }
    setSavingGlobal(true);
    const { error } = await untyped.from('app_settings').upsert(GLOBAL_KEYS.map((k) => ({ key: k, value: String(Number(g[k])) })), { onConflict: 'key' });
    setSavingGlobal(false);
    if (error) { toast.error(error.message); return; }
    toast.success(t.saved);
  };

  const setMember = async (mail: string, r: string) => {
    const { data, error } = await untyped.rpc('admin_set_role', { p_email: mail, p_role: r });
    if (error) { toast.error(error.message); return; }
    if (data === 'no_account') { toast.error(t.noAccount); return; }
    toast.success(t.saved);
    setEmail('');
    load();
  };

  if (authLoading || loading) {
    return <Layout><div className="container py-12 flex justify-center"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div></Layout>;
  }

  const today = new Date().toISOString().slice(0, 10);
  const used = (p: string, period: 'day' | 'month') =>
    usage.filter((u) => u.provider === p && (period === 'month' || u.day === today)).reduce((a, u) => a + u.credits, 0);
  const field = (k: string, label: string, pct = false) => (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Input inputMode="decimal"
        value={pct ? String(Math.round(Number(g[k]) * 1000) / 10) : g[k]}
        onChange={(e) => setG({ ...g, [k]: pct ? String(Number(e.target.value) / 100) : e.target.value })} />
    </div>
  );

  return (
    <Layout>
      <div className="container py-8 max-w-4xl space-y-8" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <Button variant="ghost" onClick={() => navigate('/admin')} className="gap-2"><ArrowLeft className="h-4 w-4" />{t.back}</Button>
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10"><Globe className="h-5 w-5 text-primary" /></div>
          <div><h1 className="text-2xl font-display font-semibold">{t.title}</h1><p className="text-sm text-muted-foreground">{t.sub}</p></div>
        </div>

        <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
          <h2 className="font-semibold">{t.global}</h2>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {field('shipping_rate_per_lb', t.perLb)}
            {field('min_shipping', t.minShip)}
            {field('customs_rate', t.customs)}
            {field('service_fee', t.fee)}
            {field('quote_safety_margin', t.margin, true)}
          </div>
          <div className="flex items-center gap-2 pt-2"><Gauge className="h-4 w-4 text-primary" /><h3 className="font-medium text-sm">{t.guards}</h3></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              {field('scrapedo_daily_credit_cap', t.scrapeCap)}
              <p className="text-xs text-muted-foreground">{used('scrapedo', 'day')} {t.usedToday} · {used('scrapedo', 'month')} {t.usedMonth}</p>
            </div>
            <div className="space-y-1">
              {field('easyparser_monthly_credit_cap', t.easyCap)}
              <p className="text-xs text-muted-foreground">{used('easyparser', 'month')} {t.usedMonth}</p>
            </div>
          </div>
          <div className="flex justify-end">
            <Button onClick={saveGlobal} disabled={savingGlobal} className="gap-2">
              {savingGlobal ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{t.save}
            </Button>
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="font-semibold">{t.countries}</h2>
          {countries.map((c) => <CountryRow key={c.code} c={c} g={g} t={t} lang={lang} />)}
        </section>

        <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
          <div className="flex items-center gap-2"><Users className="h-4 w-4 text-primary" /><h2 className="font-semibold">{t.team}</h2></div>
          <p className="text-sm text-muted-foreground">{t.teamSub}</p>
          <div className="space-y-2">
            {team.map((m) => (
              <div key={m.user_id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">{m.full_name || m.email}</p>
                  <p className="text-xs text-muted-foreground truncate">{m.email}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={m.role === 'admin' ? 'default' : 'secondary'}>{m.role === 'admin' ? t.admin : t.warehouse}</Badge>
                  {m.user_id !== user?.id && (
                    <Button size="sm" variant="ghost" className="gap-1 text-destructive" onClick={() => setMember(m.email, 'user')}>
                      <Trash2 className="h-4 w-4" />{t.remove}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="grid sm:grid-cols-[1fr_180px_auto] gap-3 items-end">
            <div className="space-y-1"><Label className="text-xs">{t.email}</Label><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <div className="space-y-1">
              <Label className="text-xs">{t.role}</Label>
              <Select value={role} onValueChange={setRole}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="warehouse">{t.warehouse}</SelectItem>
                  <SelectItem value="admin">{t.admin}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button onClick={() => email.includes('@') && setMember(email, role)} disabled={!email.includes('@')}>{t.add}</Button>
          </div>
        </section>
      </div>
    </Layout>
  );
}
