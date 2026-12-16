import { ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Package, Truck, Warehouse as WarehouseIcon, Globe, Coins, Scale, LogOut, ExternalLink, Moon, Sun, Users, BarChart3, Plane, Route,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { useTheme } from '@/contexts/ThemeContext';
import { BrandLogo } from '@/components/layout/BrandLogo';

// The staff workspace: a navy sidebar on desktop and a bottom tab bar on phones, with the same
// brand as the customer site. The admin sees every section; the warehouse team sees only its own.

type Item = { to: string; icon: typeof Package; en: string; ar: string; roles: ('admin' | 'warehouse')[]; tab?: boolean };

const ITEMS: Item[] = [
  { to: '/admin', icon: LayoutDashboard, en: 'Overview', ar: 'نظرة عامة', roles: ['admin'], tab: true },
  { to: '/admin/orders', icon: Package, en: 'Orders', ar: 'الطلبات', roles: ['admin'], tab: true },
  { to: '/admin/customers', icon: Users, en: 'Customers', ar: 'العملاء', roles: ['admin'], tab: true },
  { to: '/admin/reports', icon: BarChart3, en: 'Reports', ar: 'التقارير', roles: ['admin'] },
  { to: '/admin/tracking', icon: Route, en: 'Package tracking', ar: 'تتبع الطرود', roles: ['admin'] },
  { to: '/admin/forwarding', icon: Plane, en: 'International shipping', ar: 'الشحن الدولي', roles: ['admin'] },
  { to: '/admin/shipments', icon: Truck, en: 'Shipments', ar: 'الشحنات', roles: ['admin'], tab: true },
  { to: '/warehouse', icon: WarehouseIcon, en: 'Warehouse', ar: 'المخزن', roles: ['admin', 'warehouse'], tab: true },
  { to: '/admin/settings/countries', icon: Globe, en: 'Countries & team', ar: 'الدول والفريق', roles: ['admin'] },
  { to: '/admin/settings', icon: Coins, en: 'Dinar rates', ar: 'أسعار الدينار', roles: ['admin'] },
  { to: '/admin/settings/weights', icon: Scale, en: 'Shipping rules', ar: 'قواعد الشحن', roles: ['admin'] },
];

export function StaffShell({ children, title, subtitle, actions }: {
  children: ReactNode; title: string; subtitle?: string; actions?: ReactNode;
}) {
  const { role, profile, signOut } = useAuth();
  const { lang, setLang } = useLanguage();
  const { isDark, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const ar = lang === 'ar';
  const items = ITEMS.filter((i) => role !== 'user' && i.roles.includes(role as 'admin' | 'warehouse'));
  const active = (to: string) =>
    to === '/admin' ? location.pathname === '/admin'
      : to === '/admin/settings' ? location.pathname === '/admin/settings'
      : location.pathname.startsWith(to);

  return (
    <div className="min-h-screen bg-secondary/60" dir={ar ? 'rtl' : 'ltr'}>
      {/* sidebar */}
      <aside className="fixed inset-y-0 z-40 hidden w-60 flex-col bg-[#111c33] text-white lg:flex ltr:left-0 rtl:right-0">
        <Link to={role === 'warehouse' ? '/warehouse' : '/admin'} className="flex h-16 items-center px-5">
          <BrandLogo onDark className="h-5 w-auto" />
        </Link>
        <p className="px-5 pb-3 text-[11px] uppercase tracking-wider text-white/45">
          {role === 'warehouse' ? (ar ? 'فريق المخزن' : 'Warehouse team') : (ar ? 'لوحة الإدارة' : 'Admin')}
        </p>
        <nav className="flex-1 space-y-0.5 px-3">
          {items.map(({ to, icon: Icon, en, ar: a }) => (
            <Link key={to} to={to}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors
                ${active(to) ? 'bg-white/10 text-white font-medium' : 'text-white/70 hover:bg-white/5 hover:text-white'}`}>
              <Icon className="h-4 w-4 shrink-0" />{ar ? a : en}
            </Link>
          ))}
        </nav>
        <div className="space-y-1 border-t border-white/10 p-3 text-sm">
          <a href="https://egate.international" className="flex items-center gap-3 rounded-lg px-3 py-2 text-white/70 hover:bg-white/5 hover:text-white">
            <ExternalLink className="h-4 w-4" />{ar ? 'الموقع' : 'Website'}
          </a>
          <div className="flex items-center justify-between px-3 py-2">
            <span className="truncate text-white/80">{profile?.full_name || ''}</span>
            <div className="flex items-center gap-1">
              <button onClick={() => setLang(ar ? 'en' : 'ar')} className="rounded-md px-2 py-1 text-xs text-white/70 hover:bg-white/10">{ar ? 'EN' : 'عربي'}</button>
              <button onClick={toggleTheme} aria-label={isDark ? 'Light mode' : 'Dark mode'} className="rounded-md p-1.5 text-white/70 hover:bg-white/10">
                {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              </button>
              <button onClick={async () => { await signOut(); navigate('/'); }} aria-label={ar ? 'تسجيل الخروج' : 'Sign out'} className="rounded-md p-1.5 text-white/70 hover:bg-white/10">
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* phone top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-background px-4 lg:hidden">
        <BrandLogo className="h-5 w-auto" />
        <div className="flex items-center gap-1">
          <button onClick={() => setLang(ar ? 'en' : 'ar')} className="rounded-md px-2 py-1 text-sm">{ar ? 'EN' : 'عربي'}</button>
          <button onClick={async () => { await signOut(); navigate('/'); }} aria-label={ar ? 'تسجيل الخروج' : 'Sign out'} className="rounded-md p-2 text-muted-foreground">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      <main className="pb-24 lg:pb-10 ltr:lg:pl-60 rtl:lg:pr-60">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold">{title}</h1>
              {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
            </div>
            {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
          </div>
          {children}
        </div>
      </main>

      {/* phone tab bar */}
      {items.filter((i) => i.tab).length > 1 && (
        <nav className="fixed inset-x-0 bottom-0 z-30 grid border-t border-border bg-background lg:hidden"
          style={{ gridTemplateColumns: `repeat(${items.filter((i) => i.tab).length}, minmax(0, 1fr))` }}>
          {items.filter((i) => i.tab).map(({ to, icon: Icon, en, ar: a }) => (
            <Link key={to} to={to} className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] ${active(to) ? 'text-primary font-medium' : 'text-muted-foreground'}`}>
              <Icon className="h-5 w-5" />{(ar ? a : en).split(' ')[0]}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}

export function StaffLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-secondary/60">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
    </div>
  );
}
