import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, Crown, Loader2, LogOut, User, X } from 'lucide-react';
import { Btn, cx, toast } from './ui';

type Lang = 'en' | 'ar';
type Tier = 'guest' | 'standard' | 'premium';
type Cycle = 'monthly' | 'yearly';

export interface Me {
  user: { id: string; email: string; name: string; role: string } | null;
  tier: Tier;
  policy: { maxFileMb: number; maxFiles: number; dailyLimit: number | null; allowProTools: boolean };
  usage: { today: number; limit: number | null };
  subscription: {
    provider: string;
    cycle: Cycle;
    status: string;
    active: boolean;
    currentPeriodEnd: number | null;
    cancelAtPeriodEnd: boolean;
  } | null;
  payments: Array<{ id: string; provider: string; amount: number; currency: string; status: string; cycle: string | null; created_at: number }>;
  history: Array<{ id: string; tool_slug: string; file_name: string; size_bytes: number; created_at: number }>;
}

interface ProviderInfo {
  id: string;
  label: string;
  recurring: boolean;
  prices: Partial<Record<Cycle, { amount: number; currency: string } | null>>;
}

type Modal = null | 'login' | 'register' | 'account' | 'upgrade';

interface Ctx {
  me: Me | null;
  loading: boolean;
  lang: Lang;
  setLang: (l: Lang) => void;
  open: (m: Exclude<Modal, null>) => void;
  refresh: () => Promise<Me | null>;
}

const AccountCtx = createContext<Ctx | null>(null);

export function useAccount(): Ctx {
  const c = useContext(AccountCtx);
  if (!c) throw new Error('useAccount must be used inside <AccountProvider>');
  return c;
}

class ApiError extends Error {
  code?: string;
  status: number;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: init?.method || (init?.body ? 'POST' : 'GET'),
    credentials: 'same-origin',
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as { detail?: string; code?: string };
  if (!res.ok) throw new ApiError(data.detail || `Request failed (${res.status})`, res.status, data.code);
  return data as T;
}

const MESSAGES: Record<string, [string, string]> = {
  invalid_email: ['Please enter a valid email address.', 'صيغة البريد الإلكتروني غير صالحة.'],
  weak_password: ['Password must be at least 8 characters.', 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.'],
  password_too_long: ['Password is too long (max 128 characters).', 'كلمة المرور طويلة جدًا (الحد 128 حرفًا).'],
  email_taken: ['This email is already registered. Try signing in.', 'هذا البريد مسجل بالفعل. جرّب تسجيل الدخول.'],
  invalid_credentials: ['Incorrect email or password.', 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'],
  rate_limited: ['Too many attempts. Please wait a few minutes.', 'محاولات كثيرة. انتظر بضع دقائق ثم أعد المحاولة.'],
  already_subscribed: ['You already have an active subscription.', 'لديك اشتراك فعّال بالفعل.'],
  provider_error: ['The payment provider is unavailable. Try again shortly.', 'مزوّد الدفع غير متاح حاليًا. أعد المحاولة بعد قليل.'],
  bad_provider: ['This payment method is not available.', 'طريقة الدفع هذه غير متاحة.'],
};

function errText(e: unknown, isAr: boolean): string {
  if (e instanceof ApiError && e.code && MESSAGES[e.code]) return MESSAGES[e.code][isAr ? 1 : 0];
  if (e instanceof ApiError) return e.message;
  return isAr ? 'تعذّر الاتصال بالخادم.' : 'Could not reach the server.';
}

function money(amountMinor: number, currency: string, isAr: boolean) {
  try {
    return new Intl.NumberFormat(isAr ? 'ar-u-nu-latn' : 'en', {
      style: 'currency',
      currency,
      maximumFractionDigits: amountMinor % 100 === 0 ? 0 : 2,
    }).format(amountMinor / 100);
  } catch {
    return `${(amountMinor / 100).toFixed(2)} ${currency}`;
  }
}

const dateFmt = (ms: number, isAr: boolean) =>
  new Date(ms).toLocaleDateString(isAr ? 'ar-u-nu-latn' : 'en', { year: 'numeric', month: 'short', day: 'numeric' });

// ---------- provider ----------
export function AccountProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [lang, setLang] = useState<Lang>('en');
  const [modal, setModal] = useState<Modal>(null);
  const meRef = useRef<Me | null>(null);
  meRef.current = me;

  const refresh = useCallback(async () => {
    try {
      const data = await api<Me>('/api/auth/me');
      setMe(data);
      return data;
    } catch {
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Returning from the payment page: wait briefly for the webhook to activate the plan.
  useEffect(() => {
    const url = new URL(window.location.href);
    const status = url.searchParams.get('checkout');
    if (!status) return;
    url.searchParams.delete('checkout');
    window.history.replaceState(null, '', url.pathname + (url.search ? url.search : '') + url.hash);
    const isAr = window.location.pathname.startsWith('/ar');
    if (status === 'cancel') {
      toast(isAr ? 'تم إلغاء عملية الدفع.' : 'Checkout was cancelled.', true);
      return;
    }
    let tries = 0;
    const tick = async () => {
      const d = await refresh();
      if (d?.tier === 'premium') {
        toast(isAr ? 'تم تفعيل العضوية المميزة. شكرًا لك!' : 'Premium is active. Thank you!');
        return;
      }
      if (++tries < 10) setTimeout(tick, 1500);
      else toast(isAr ? 'تم استلام الدفع — سيتم التفعيل خلال لحظات.' : 'Payment received — activation may take a moment.');
    };
    void tick();
  }, [refresh]);

  // The API client fires this when a request is refused because of plan limits.
  useEffect(() => {
    const onUpgrade = (ev: Event) => {
      const code = (ev as CustomEvent<{ code?: string }>).detail?.code;
      if (code === 'auth_required' || (code === 'limit_daily' && !meRef.current?.user)) setModal('register');
      else setModal('upgrade');
    };
    window.addEventListener('pdfgo:upgrade', onUpgrade);
    return () => window.removeEventListener('pdfgo:upgrade', onUpgrade);
  }, []);

  const value = useMemo<Ctx>(
    () => ({ me, loading, lang, setLang, open: (m) => setModal(m), refresh }),
    [me, loading, lang, refresh]
  );

  return (
    <AccountCtx.Provider value={value}>
      {children}
      {modal && <ModalHost mode={modal} setMode={setModal} close={() => setModal(null)} />}
    </AccountCtx.Provider>
  );
}

// ---------- header button ----------
export function AccountButton({ lang, compact }: { lang: Lang; compact?: boolean }) {
  const { me, loading, setLang, open } = useAccount();
  const isAr = lang === 'ar';
  useEffect(() => setLang(lang), [lang, setLang]);

  if (loading) return <span className="inline-block h-9 w-20" aria-hidden />;
  if (!me?.user) {
    return (
      <button
        type="button"
        onClick={() => open('login')}
        className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-line px-3 text-sm font-medium hover:bg-hover shrink-0"
      >
        <User size={15} />
        {isAr ? 'دخول' : 'Sign in'}
      </button>
    );
  }
  const premium = me.tier === 'premium';
  const first = (me.user.name || me.user.email).split(' ')[0];
  return (
    <button
      type="button"
      onClick={() => open('account')}
      className={cx(
        'inline-flex h-9 max-w-44 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-sm font-medium hover:bg-hover shrink-0',
        premium ? 'border-accent/50 text-accent' : 'border-line'
      )}
      title={me.user.email}
    >
      {premium ? <Crown size={15} /> : <User size={15} />}
      <span className="truncate">{first}</span>
      {!compact && (
        <span className="text-xs text-muted">· {premium ? (isAr ? 'مميز' : 'Premium') : isAr ? 'مجاني' : 'Free'}</span>
      )}
    </button>
  );
}

// ---------- modals ----------
const inputCls =
  'h-10 w-full rounded-md border border-line bg-bg px-3 text-sm outline-none focus:border-accent focus-visible:outline-2 focus-visible:outline-accent';

function ModalHost({ mode, setMode, close }: { mode: Exclude<Modal, null>; setMode: (m: Modal) => void; close: () => void }) {
  const { lang } = useAccount();
  const isAr = lang === 'ar';
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [close]);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
      dir={isAr ? 'rtl' : 'ltr'}
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div role="dialog" aria-modal="true" className="relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-xl border border-line bg-surface p-5 shadow-xl">
        <button type="button" onClick={close} aria-label={isAr ? 'إغلاق' : 'Close'} className="absolute end-3 top-3 grid size-8 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg">
          <X size={16} />
        </button>
        {(mode === 'login' || mode === 'register') && <AuthForm mode={mode} setMode={setMode} close={close} />}
        {mode === 'account' && <AccountPanel setMode={setMode} close={close} />}
        {mode === 'upgrade' && <UpgradePanel setMode={setMode} />}
      </div>
    </div>
  );
}

function AuthForm({ mode, setMode, close }: { mode: 'login' | 'register'; setMode: (m: Modal) => void; close: () => void }) {
  const { lang, refresh } = useAccount();
  const isAr = lang === 'ar';
  const isReg = mode === 'register';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(isReg ? '/api/auth/register' : '/api/auth/login', { body: { name, email, password } });
      await refresh();
      toast(isAr ? 'تم تسجيل الدخول بنجاح' : isReg ? 'Account created' : 'Signed in');
      close();
    } catch (err) {
      setError(errText(err, isAr));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      <h2 className="pe-8 text-lg font-semibold">
        {isReg ? (isAr ? 'إنشاء حساب مجاني' : 'Create a free account') : isAr ? 'تسجيل الدخول' : 'Sign in'}
      </h2>
      <p className="mt-1 text-sm text-muted">
        {isAr
          ? 'الحساب المجاني: ملفات حتى 25 ميغابايت، 5 ملفات لكل عملية، و20 تحويلًا يوميًا.'
          : 'Free account: 25 MB files, 5 files per job and 20 conversions a day.'}
      </p>
      <div className="mt-4 space-y-3">
        {isReg && (
          <label className="block text-sm">
            <span className="mb-1 block font-medium">{isAr ? 'الاسم' : 'Name'}</span>
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="name" />
          </label>
        )}
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{isAr ? 'البريد الإلكتروني' : 'Email'}</span>
          <input className={inputCls} type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required autoFocus />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{isAr ? 'كلمة المرور' : 'Password'}</span>
          <input
            className={inputCls}
            type="password"
            dir="ltr"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={isReg ? 'new-password' : 'current-password'}
            minLength={8}
            placeholder={isAr ? '8 أحرف على الأقل' : 'At least 8 characters'}
            required
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-600">
          {error}
        </p>
      )}
      <Btn type="submit" disabled={busy} className="mt-4 h-10 w-full">
        {busy && <Loader2 size={16} className="animate-spin" />}
        {isReg ? (isAr ? 'إنشاء الحساب' : 'Create account') : isAr ? 'دخول' : 'Sign in'}
      </Btn>
      <p className="mt-3 text-center text-sm text-muted">
        {isReg ? (isAr ? 'لديك حساب؟' : 'Already have an account?') : isAr ? 'ليس لديك حساب؟' : 'New here?'}{' '}
        <button type="button" className="font-medium text-accent hover:underline" onClick={() => setMode(isReg ? 'login' : 'register')}>
          {isReg ? (isAr ? 'سجّل الدخول' : 'Sign in') : isAr ? 'أنشئ حسابًا' : 'Create an account'}
        </button>
      </p>
    </form>
  );
}

function AccountPanel({ setMode, close }: { setMode: (m: Modal) => void; close: () => void }) {
  const { me, lang, refresh } = useAccount();
  const isAr = lang === 'ar';
  const [busy, setBusy] = useState('');
  const [pwOpen, setPwOpen] = useState(false);
  const [cur, setCur] = useState('');
  const [nxt, setNxt] = useState('');
  const [error, setError] = useState('');

  if (!me?.user) return null;
  const premium = me.tier === 'premium';
  const sub = me.subscription;
  const stripeSub = sub?.provider === 'stripe';
  const used = me.usage.today;

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errText(e, isAr));
    } finally {
      setBusy('');
    }
  };

  const logout = () =>
    run('logout', async () => {
      await api('/api/auth/logout', { method: 'POST', body: {} });
      await refresh();
      close();
    });

  const portal = () =>
    run('portal', async () => {
      const { url } = await api<{ url: string }>('/api/billing/portal', { body: {} });
      window.location.href = url;
    });

  const toggleCancel = (cancel: boolean) =>
    run('cancel', async () => {
      await api('/api/billing/cancel', { body: { cancel } });
      await refresh();
    });

  const changePw = (e: FormEvent) => {
    e.preventDefault();
    void run('pw', async () => {
      await api('/api/auth/change-password', { body: { currentPassword: cur, newPassword: nxt } });
      setPwOpen(false);
      setCur('');
      setNxt('');
      toast(isAr ? 'تم تغيير كلمة المرور' : 'Password changed');
    });
  };

  return (
    <div>
      <h2 className="pe-8 text-lg font-semibold">{isAr ? 'حسابي والعضوية' : 'Account & membership'}</h2>
      <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-line p-3">
        <div className="min-w-0">
          <p className="truncate font-medium">{me.user.name}</p>
          <p className="truncate text-sm text-muted" dir="ltr">{me.user.email}</p>
        </div>
        <span className={cx('shrink-0 rounded px-2 py-0.5 text-xs font-medium', premium ? 'bg-accent/10 text-accent' : 'bg-hover text-muted')}>
          {premium ? (isAr ? 'مميزة' : 'Premium') : isAr ? 'مجانية' : 'Free'}
        </span>
      </div>

      <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
        {[
          [isAr ? 'حجم الملف' : 'File size', `${me.policy.maxFileMb} MB`],
          [isAr ? 'ملفات/عملية' : 'Files / job', String(me.policy.maxFiles)],
          [isAr ? 'اليوم' : 'Today', me.usage.limit ? `${used}/${me.usage.limit}` : isAr ? 'بلا حد' : 'Unlimited'],
        ].map(([k, v]) => (
          <div key={k} className="rounded-lg border border-line px-2 py-2">
            <dt className="text-xs text-muted">{k}</dt>
            <dd className="font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      {sub && (
        <p className="mt-3 text-sm text-muted">
          {sub.currentPeriodEnd &&
            (sub.cancelAtPeriodEnd
              ? isAr
                ? `تنتهي العضوية في ${dateFmt(sub.currentPeriodEnd, true)} ولن تتجدد تلقائيًا.`
                : `Premium ends on ${dateFmt(sub.currentPeriodEnd, false)} and won't renew.`
              : isAr
                ? `تتجدد العضوية في ${dateFmt(sub.currentPeriodEnd, true)}.`
                : `Renews on ${dateFmt(sub.currentPeriodEnd, false)}.`)}
          {sub.status === 'past_due' && (isAr ? ' فشل آخر دفع — حدّث بطاقتك.' : ' Your last payment failed — please update your card.')}
        </p>
      )}

      {me.payments.length > 0 && (
        <div className="mt-3">
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">{isAr ? 'الفواتير' : 'Payments'}</h3>
          <ul className="divide-y divide-line rounded-lg border border-line text-sm">
            {me.payments.slice(0, 4).map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                <span className="text-muted">{dateFmt(p.created_at, isAr)}</span>
                <span className="tabular-nums">{money(p.amount, p.currency, isAr)}</span>
                <span className={cx('text-xs', p.status === 'paid' ? 'text-emerald-600' : 'text-muted')}>{p.status}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-600">
          {error}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {(!premium || (sub && sub.provider !== 'stripe') || sub?.cancelAtPeriodEnd) && me.user.role !== 'admin' && (
          <Btn onClick={() => setMode('upgrade')}>
            <Crown size={15} />
            {premium ? (isAr ? 'تمديد العضوية' : 'Extend / renew') : isAr ? 'الترقية إلى المميزة' : 'Upgrade to Premium'}
          </Btn>
        )}
        {stripeSub && sub?.active && (
          <>
            <Btn v="ghost" onClick={portal} disabled={busy === 'portal'}>
              {isAr ? 'إدارة الدفع' : 'Manage billing'}
            </Btn>
            {sub.cancelAtPeriodEnd ? (
              <Btn v="ghost" onClick={() => toggleCancel(false)} disabled={busy === 'cancel'}>
                {isAr ? 'استئناف التجديد' : 'Resume renewal'}
              </Btn>
            ) : (
              <Btn v="danger" onClick={() => toggleCancel(true)} disabled={busy === 'cancel'}>
                {isAr ? 'إلغاء التجديد' : 'Cancel renewal'}
              </Btn>
            )}
          </>
        )}
      </div>

      <div className="mt-4 border-t border-line pt-3">
        {pwOpen ? (
          <form onSubmit={changePw} className="space-y-2">
            <input className={inputCls} type="password" dir="ltr" value={cur} onChange={(e) => setCur(e.target.value)} placeholder={isAr ? 'كلمة المرور الحالية' : 'Current password'} autoComplete="current-password" required />
            <input className={inputCls} type="password" dir="ltr" value={nxt} onChange={(e) => setNxt(e.target.value)} placeholder={isAr ? 'كلمة المرور الجديدة (8+)' : 'New password (8+)'} autoComplete="new-password" minLength={8} required />
            <div className="flex gap-2">
              <Btn type="submit" disabled={busy === 'pw'}>{isAr ? 'حفظ' : 'Save'}</Btn>
              <Btn v="ghost" type="button" onClick={() => setPwOpen(false)}>{isAr ? 'إلغاء' : 'Cancel'}</Btn>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" className="text-sm text-muted hover:text-fg" onClick={() => setPwOpen(true)}>
              {isAr ? 'تغيير كلمة المرور' : 'Change password'}
            </button>
            <Btn v="ghost" onClick={logout} disabled={busy === 'logout'}>
              <LogOut size={15} />
              {isAr ? 'تسجيل الخروج' : 'Sign out'}
            </Btn>
          </div>
        )}
      </div>
    </div>
  );
}

function UpgradePanel({ setMode }: { setMode: (m: Modal) => void }) {
  const { me, lang } = useAccount();
  const isAr = lang === 'ar';
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);
  const [provider, setProvider] = useState('');
  const [cycle, setCycle] = useState<Cycle>('yearly');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ providers: ProviderInfo[] }>('/api/billing/config')
      .then((d) => {
        setProviders(d.providers);
        setProvider(d.providers[0]?.id || '');
      })
      .catch(() => setProviders([]));
  }, []);

  useEffect(() => {
    if (me && !me.user) setMode('register');
  }, [me, setMode]);

  const current = providers?.find((p) => p.id === provider);
  const price = (c: Cycle) => {
    const p = current?.prices[c];
    return p ? money(p.amount, p.currency, isAr) : '—';
  };
  const savings = (() => {
    const m = current?.prices.monthly;
    const y = current?.prices.yearly;
    return m && y && m.amount > 0 ? Math.round((1 - y.amount / (m.amount * 12)) * 100) : 0;
  })();

  const pay = async () => {
    setBusy(true);
    setError('');
    try {
      const { url } = await api<{ url: string }>('/api/billing/checkout', { body: { provider, cycle, lang } });
      window.location.href = url;
    } catch (e) {
      setError(errText(e, isAr));
      setBusy(false);
    }
  };

  const perks = isAr
    ? ['ملفات حتى 100 ميغابايت', 'حتى 30 ملفًا في العملية الواحدة', 'تحويلات يومية غير محدودة', 'أدوات OCR وPDF/A واستخراج الصور']
    : ['Files up to 100 MB', 'Up to 30 files per job', 'Unlimited daily conversions', 'OCR, PDF/A and image extraction tools'];

  return (
    <div>
      <h2 className="pe-8 text-lg font-semibold">{isAr ? 'الترقية إلى العضوية المميزة' : 'Upgrade to Premium'}</h2>
      <ul className="mt-3 space-y-1.5 text-sm">
        {perks.map((p) => (
          <li key={p} className="flex items-center gap-2">
            <Check size={15} className="shrink-0 text-emerald-600" />
            {p}
          </li>
        ))}
      </ul>

      {providers === null ? (
        <div className="grid place-items-center py-8"><Loader2 className="animate-spin text-muted" /></div>
      ) : providers.length === 0 ? (
        <p className="mt-4 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm">
          {isAr ? 'الدفع غير مفعّل على هذا الخادم بعد.' : 'Payments are not set up on this server yet.'}
        </p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2" role="radiogroup" aria-label={isAr ? 'مدة الاشتراك' : 'Billing period'}>
            {(['monthly', 'yearly'] as Cycle[]).map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={cycle === c}
                onClick={() => setCycle(c)}
                className={cx('rounded-lg border px-3 py-2.5 text-start transition', cycle === c ? 'border-accent bg-accent/5' : 'border-line hover:bg-hover')}
              >
                <span className="block text-xs text-muted">{c === 'monthly' ? (isAr ? 'شهري' : 'Monthly') : isAr ? 'سنوي' : 'Yearly'}</span>
                <span className="block font-semibold tabular-nums">{price(c)}</span>
                {c === 'yearly' && savings > 0 && (
                  <span className="text-xs text-emerald-600">{isAr ? `وفّر ${savings}%` : `Save ${savings}%`}</span>
                )}
              </button>
            ))}
          </div>

          {providers.length > 1 && (
            <div className="mt-3 space-y-1.5" role="radiogroup" aria-label={isAr ? 'طريقة الدفع' : 'Payment method'}>
              {providers.map((p) => (
                <label key={p.id} className={cx('flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm', provider === p.id ? 'border-accent bg-accent/5' : 'border-line')}>
                  <input type="radio" name="provider" checked={provider === p.id} onChange={() => setProvider(p.id)} />
                  {p.label}
                </label>
              ))}
            </div>
          )}

          {current && !current.recurring && (
            <p className="mt-2 text-xs text-muted">
              {isAr ? 'دفعة واحدة: لا يوجد تجديد تلقائي، ويمكنك التمديد في أي وقت.' : 'One-time payment: no automatic renewal — extend whenever you like.'}
            </p>
          )}
          {error && <p role="alert" className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-600">{error}</p>}
          <Btn onClick={pay} disabled={busy || !provider} className="mt-4 h-10 w-full">
            {busy && <Loader2 size={16} className="animate-spin" />}
            {isAr ? `الدفع ${price(cycle)}` : `Pay ${price(cycle)}`}
          </Btn>
        </>
      )}
    </div>
  );
}
