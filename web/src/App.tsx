import { useEffect, useMemo, useState } from 'react';
import {
  LayoutGrid,
  Files,
  Settings as Cog,
  Search,
  Download,
  Trash2,
  ArrowLeft,
  ShieldCheck,
  Zap,
  Lock,
  Plus,
  History,
  FileX,
} from 'lucide-react';
import { fetchTools, fmt, GROUPS, GROUPS_AR, MAX_MB, type Job, type Tool } from './api';
import { Btn, Empty, FileIcon, Status, Toaster, cx, toast } from './ui';
import Workspace from './Workspace';

type View = 'landing' | 'tools' | 'files' | 'settings' | 'privacy' | 'terms';

function useLocal<T>(k: string, d: T) {
  const [v, s] = useState<T>(() => {
    try {
      return JSON.parse(localStorage.getItem(k) || '') as T;
    } catch {
      return d;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* storage unavailable */
    }
  }, [k, v]);
  return [v, s] as const;
}

const ext = (n: string) => n.split('.').pop() || '';
const when = (t: number) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function parseRoute(pathname: string): { view: View; slug: string } {
  const toolMatch = pathname.match(/^\/tools\/([^/]+)\/?$/);
  if (toolMatch?.[1]) return { view: 'tools', slug: toolMatch[1] };
  if (pathname === '/tools') return { view: 'tools', slug: '' };
  if (pathname === '/files') return { view: 'files', slug: '' };
  if (pathname === '/settings') return { view: 'settings', slug: '' };
  if (pathname === '/privacy') return { view: 'privacy', slug: '' };
  if (pathname === '/terms') return { view: 'terms', slug: '' };
  return { view: 'landing', slug: '' };
}

function routePath(view: View, slug = ''): string {
  if (view === 'tools' && slug) return `/tools/${slug}`;
  if (view === 'landing') return '/';
  return `/${view}`;
}

export default function App() {
  const initialRoute = useMemo(() => parseRoute(window.location.pathname), []);
  const [view, setView] = useState<View>(initialRoute.view);
  const [pendingSlug, setPendingSlug] = useState<string>(initialRoute.slug);
  const [tools, setTools] = useState<Tool[]>([]);
  const [live, setLive] = useState(true);
  const [tool, setTool] = useState<Tool | null>(null);
  const [jobs, setJobs] = useState<Job[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('pdfgo_jobs') || '[]');
    } catch {
      return [];
    }
  });
  const [theme, setTheme] = useLocal<'light' | 'dark'>(
    'pdfgo_theme',
    matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  );
  const [lang, setLang] = useLocal<'en' | 'ar'>('pdfgo_lang', 'en');
  const [name, setName] = useLocal('pdfgo_name', 'Guest');
  const [keep, setKeep] = useLocal('pdfgo_keep', true);
  const [defs, setDefs] = useLocal('pdfgo_defs', { compression: 'medium', quality: 90 });
  const isAr = lang === 'ar';

  useEffect(() => {
    fetchTools().then((r) => {
      setTools(r.tools);
      setLive(r.live);
    });
  }, []);

  useEffect(() => {
    if (!pendingSlug || !tools.length) return;
    const matched = tools.find((item) => item.slug === pendingSlug);
    setTool(matched || null);
  }, [pendingSlug, tools]);

  useEffect(() => {
    const onPop = () => {
      const parsed = parseRoute(window.location.pathname);
      setView(parsed.view);
      setPendingSlug(parsed.slug);
      if (!parsed.slug) {
        setTool(null);
      } else {
        setTool(tools.find((item) => item.slug === parsed.slug) || null);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [tools]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);
  useEffect(() => {
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
  }, [lang]);
  useEffect(() => {
    try {
      if (keep) localStorage.setItem('pdfgo_jobs', JSON.stringify(jobs.map(({ url, ...j }) => j)));
      else localStorage.removeItem('pdfgo_jobs');
    } catch {
      /* storage unavailable */
    }
  }, [jobs, keep]);

  const navigate = (nextView: View, nextSlug = '') => {
    setView(nextView);
    setPendingSlug(nextSlug);
    if (!nextSlug) {
      setTool(null);
    } else {
      setTool(tools.find((item) => item.slug === nextSlug) || null);
    }
    const target = routePath(nextView, nextSlug);
    if (window.location.pathname !== target) {
      window.history.pushState(null, '', target);
    }
  };

  const tn = (t: Tool) => (isAr ? t.ar : t.title);
  const onJob = (j: Job) => setJobs((x) => [j, ...x].slice(0, 200));

  if (view === 'landing') {
    return (
      <>
        <Landing tools={tools} lang={lang} setLang={setLang} go={() => navigate('tools')} openLegal={(v) => navigate(v)} />
        <Toaster />
      </>
    );
  }
  if (view === 'privacy' || view === 'terms') {
    return (
      <>
        <LegalView mode={view} lang={lang} back={() => navigate('landing')} />
        <Toaster />
      </>
    );
  }

  const items = [
    ['tools', isAr ? 'الأدوات' : 'Tools', LayoutGrid],
    ['files', isAr ? 'الملفات' : 'Files', Files],
    ['settings', isAr ? 'الإعدادات' : 'Settings', Cog],
  ] as const;

  return (
    <div className="min-h-screen md:flex">
      <aside className="border-b border-line bg-surface md:sticky md:top-0 md:h-screen md:w-56 md:shrink-0 md:border-b-0 md:border-e">
        <div className="flex items-center justify-between px-4 py-3 md:block md:py-5">
          <button onClick={() => navigate('landing')} className="text-base font-semibold tracking-tight">
            PDF<span className="text-accent">GO</span>
          </button>
          <nav aria-label={isAr ? 'التنقل الرئيسي' : 'Main'} className="flex gap-1 md:mt-6 md:flex-col">
            {items.map(([k, l, I]) => (
              <button
                key={k}
                onClick={() => navigate(k)}
                aria-current={view === k ? 'page' : undefined}
                className={cx(
                  'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition',
                  view === k ? 'bg-hover font-medium' : 'text-muted hover:bg-hover hover:text-fg'
                )}
              >
                <I size={16} />
                <span className="hidden sm:inline">{l}</span>
              </button>
            ))}
          </nav>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-8">
        {!live && (
          <p className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm">
            {isAr
              ? 'الخادم غير متصل حاليًا — يتم عرض قائمة أدوات تجريبية.'
              : 'Backend not reachable — showing a sample tool list.'}
          </p>
        )}
        {view === 'tools' &&
          (tool ? (
            <>
              <button
                onClick={() => navigate('tools')}
                className="mb-3 flex items-center gap-1 text-sm text-muted hover:text-fg"
              >
                <ArrowLeft size={14} className="rtl:rotate-180" />
                {isAr ? 'كل الأدوات' : 'All tools'}
              </button>
              <h1 className="mb-1 text-xl font-semibold">{tn(tool)}</h1>
              <p className="mb-6 text-sm text-muted">{isAr && tool.ar_subtitle ? tool.ar_subtitle : tool.subtitle}</p>
              <Workspace key={tool.slug} tool={tool} defaults={defs} lang={lang} onJob={onJob} />
            </>
          ) : (
            <ToolsHome
              tools={tools}
              jobs={jobs}
              tn={tn}
              lang={lang}
              pick={(t) => navigate('tools', t.slug)}
              name={name}
              go={() => navigate('files')}
            />
          ))}
        {view === 'files' && <FilesView jobs={jobs} setJobs={setJobs} lang={lang} go={() => navigate('tools')} />}
        {view === 'settings' && (
          <SettingsView
            {...{ theme, setTheme, lang, setLang, name, setName, keep, setKeep, defs, setDefs }}
            clear={() => {
              setJobs([]);
              toast(isAr ? 'تم مسح السجل' : 'History cleared');
            }}
          />
        )}
      </main>
      <Toaster />
    </div>
  );
}

function ToolsHome({
  tools,
  jobs,
  tn,
  lang,
  pick,
  name,
  go,
}: {
  tools: Tool[];
  jobs: Job[];
  tn: (t: Tool) => string;
  lang: 'en' | 'ar';
  pick: (t: Tool) => void;
  name: string;
  go: () => void;
}) {
  const isAr = lang === 'ar';
  const [q, setQ] = useState('');
  const [g, setG] = useState('all');
  const groupsMap = isAr ? GROUPS_AR : GROUPS;
  const list = tools.filter(
    (t) =>
      (g === 'all' || t.group === g) &&
      (t.title + t.ar + t.subtitle + (t.ar_subtitle || '') + t.ext.join(' ')).toLowerCase().includes(q.toLowerCase())
  );
  const done = jobs.filter((j) => j.status === 'done');
  const today = done.filter((j) => Date.now() - j.at < 864e5).length;
  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-xl font-semibold">{isAr ? `مرحبًا، ${name}` : `Welcome, ${name}`}</h1>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          [isAr ? 'اليوم' : 'Today', today],
          [isAr ? 'الإجمالي' : 'All time', done.length],
          [isAr ? 'فاشلة' : 'Failed', jobs.length - done.length],
          [isAr ? 'حجم المعالجة' : 'Data processed', fmt(done.reduce((a, j) => a + j.size, 0))],
        ].map(([l, v]) => (
          <div key={l as string} className="rounded-lg border border-line bg-surface p-3.5">
            <p className="text-xs text-muted">{l}</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">{v}</p>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted">
        {isAr
          ? 'تُعالج الملفات مؤقتًا أثناء الطلب وتُحذف فور إرساله، وتحفظ الإحصاءات محليًا في متصفحك.'
          : 'Files are processed temporarily for your request and removed immediately afterwards. Stats stay in this browser.'}
      </p>
      <div className="mt-8 flex flex-wrap items-center gap-3">
        <div className="relative min-w-52 flex-1">
          <Search size={15} className="absolute start-3 top-2.5 text-muted" />
          <input
            aria-label={isAr ? 'البحث في الأدوات' : 'Search tools'}
            placeholder={isAr ? 'ابحث عن أداة أو صيغة...' : 'Search tools or formats…'}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="h-9 w-full rounded-md border border-line bg-surface ps-9 pe-3 text-sm focus-visible:outline-2 focus-visible:outline-accent"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {[['all', isAr ? 'الكل' : 'All'], ...Object.entries(groupsMap)].map(([k, l]) => (
            <button
              key={k}
              onClick={() => setG(k)}
              aria-pressed={g === k}
              className={cx('rounded-md px-2.5 py-1.5 text-sm', g === k ? 'bg-fg text-bg' : 'text-muted hover:bg-hover')}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((t) => (
          <button
            key={t.slug}
            onClick={() => pick(t)}
            className="flex items-start gap-3 rounded-lg border border-line bg-surface p-3.5 text-start transition hover:border-accent/50 hover:bg-hover"
          >
            <FileIcon ext={t.ext[0]} />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{tn(t)}</span>
              <span className="block text-xs text-muted">{isAr && t.ar_subtitle ? t.ar_subtitle : t.subtitle}</span>
            </span>
          </button>
        ))}
      </div>
      {!list.length && (
        <div className="mt-4">
          <Empty
            icon={FileX}
            title={isAr ? 'لا توجد أدوات مطابقة' : 'No matching tools'}
            text={isAr ? 'جرّب اسمًا أو صيغة أخرى مثل docx.' : 'Try a different name or format, e.g. “docx”.'}
          />
        </div>
      )}
      <div className="mt-10 mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <History size={15} />
          {isAr ? 'الأخيرة' : 'Recent'}
        </h2>
        <button onClick={go} className="text-sm text-accent">
          {isAr ? 'عرض الكل' : 'View all'}
        </button>
      </div>
      {jobs.length ? (
        <JobList jobs={jobs.slice(0, 5)} lang={lang} />
      ) : (
        <Empty
          icon={History}
          title={isAr ? 'لا توجد تحويلات بعد' : 'Nothing processed yet'}
          text={isAr ? 'اختر أداة من الأعلى للبدء.' : 'Pick a tool above to get started.'}
        />
      )}
    </div>
  );
}

function JobList({
  jobs,
  lang,
  sel,
  toggle,
  del,
}: {
  jobs: Job[];
  lang: 'en' | 'ar';
  sel?: Set<string>;
  toggle?: (id: string) => void;
  del?: (id: string) => void;
}) {
  const isAr = lang === 'ar';
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
      {jobs.map((j) => (
        <li key={j.id} className="flex items-center gap-3 px-3 py-2.5">
          {toggle && (
            <input
              type="checkbox"
              aria-label={isAr ? `تحديد ${j.output || j.input[0]}` : `Select ${j.output || j.input[0]}`}
              checked={sel?.has(j.id)}
              onChange={() => toggle(j.id)}
              className="size-4 accent-[var(--accent)]"
            />
          )}
          <FileIcon ext={ext(j.output || j.input[0])} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm">{j.output || j.input[0]}</p>
            <p className="truncate text-xs text-muted">
              {j.tool} · {when(j.at)}
              {j.size ? ` · ${fmt(j.size)}` : ''}
              {j.error ? ` · ${j.error}` : ''}
            </p>
          </div>
          <Status s={j.status} />
          {j.url ? (
            <a aria-label={isAr ? 'تحميل' : 'Download'} href={j.url} download={j.output} className="rounded p-1.5 text-muted hover:bg-hover hover:text-fg">
              <Download size={16} />
            </a>
          ) : (
            j.status === 'done' && (
              <span
                className="hidden text-xs text-muted sm:inline"
                title={isAr ? 'الروابط متاحة خلال جلسة المتصفح الحالية فقط' : 'Downloads are only available during the session in which the file was created'}
              >
                {isAr ? 'منتهي' : 'Expired'}
              </span>
            )
          )}
          {del && (
            <button aria-label={isAr ? 'حذف' : 'Delete'} onClick={() => del(j.id)} className="rounded p-1.5 text-muted hover:bg-red-500/10 hover:text-red-600">
              <Trash2 size={16} />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function FilesView({
  jobs,
  setJobs,
  lang,
  go,
}: {
  jobs: Job[];
  setJobs: (f: (j: Job[]) => Job[]) => void;
  lang: 'en' | 'ar';
  go: () => void;
}) {
  const isAr = lang === 'ar';
  const [q, setQ] = useState('');
  const [st, setSt] = useState('all');
  const [sort, setSort] = useState('new');
  const [sel, setSel] = useState(new Set<string>());
  const list = useMemo(
    () =>
      jobs
        .filter((j) => (st === 'all' || j.status === st) && (j.output + j.input.join() + j.tool).toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => (sort === 'new' ? b.at - a.at : sort === 'old' ? a.at - b.at : b.size - a.size)),
    [jobs, q, st, sort]
  );
  const field = 'h-9 rounded-md border border-line bg-surface px-2.5 text-sm';
  const del = (ids: string[]) => {
    setJobs((x) => x.filter((j) => !ids.includes(j.id)));
    setSel(new Set());
  };
  const dl = list.filter((j) => sel.has(j.id) && j.url);
  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="mb-5 text-xl font-semibold">{isAr ? 'الملفات' : 'Files'}</h1>
      <div className="mb-4 flex flex-wrap gap-2">
        <input
          aria-label={isAr ? 'البحث في الملفات' : 'Search files'}
          placeholder={isAr ? 'ابحث في الملفات...' : 'Search files…'}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className={cx(field, 'min-w-48 flex-1')}
        />
        <select aria-label={isAr ? 'تصفية حسب الحالة' : 'Filter by status'} value={st} onChange={(e) => setSt(e.target.value)} className={field}>
          <option value="all">{isAr ? 'كل الحالات' : 'All statuses'}</option>
          <option value="done">{isAr ? 'مكتمل' : 'Done'}</option>
          <option value="error">{isAr ? 'فاشل' : 'Failed'}</option>
        </select>
        <select aria-label={isAr ? 'ترتيب' : 'Sort'} value={sort} onChange={(e) => setSort(e.target.value)} className={field}>
          <option value="new">{isAr ? 'الأحدث' : 'Newest'}</option>
          <option value="old">{isAr ? 'الأقدم' : 'Oldest'}</option>
          <option value="size">{isAr ? 'الأكبر حجمًا' : 'Largest'}</option>
        </select>
      </div>
      {sel.size > 0 && (
        <div className="mb-3 flex items-center gap-2 rounded-md bg-hover px-3 py-2 text-sm">
          <span className="flex-1">{isAr ? `تم تحديد ${sel.size}` : `${sel.size} selected`}</span>
          <Btn
            v="ghost"
            disabled={!dl.length}
            onClick={() =>
              dl.forEach((j) => {
                const a = document.createElement('a');
                a.href = j.url!;
                a.download = j.output;
                a.click();
              })
            }
          >
            <Download size={15} />
            {isAr ? 'تحميل' : 'Download'}
          </Btn>
          <Btn v="danger" onClick={() => del([...sel])}>
            <Trash2 size={15} />
            {isAr ? 'حذف' : 'Delete'}
          </Btn>
        </div>
      )}
      {list.length ? (
        <>
          <label className="mb-2 flex items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              className="accent-[var(--accent)]"
              checked={sel.size === list.length}
              onChange={(e) => setSel(e.target.checked ? new Set(list.map((j) => j.id)) : new Set())}
            />
            {isAr ? `تحديد الكل (${list.length})` : `Select all (${list.length})`}
          </label>
          <JobList
            jobs={list}
            lang={lang}
            sel={sel}
            toggle={(id) =>
              setSel((s) => {
                const n = new Set(s);
                n.has(id) ? n.delete(id) : n.add(id);
                return n;
              })
            }
            del={(id) => del([id])}
          />
        </>
      ) : (
        <Empty
          icon={FileX}
          title={jobs.length ? (isAr ? 'لا توجد ملفات مطابقة' : 'No files match') : isAr ? 'لا توجد ملفات بعد' : 'No files yet'}
          text={
            jobs.length
              ? isAr
                ? 'عدّل البحث أو الفلاتر.'
                : 'Adjust your search or filters.'
              : isAr
                ? 'ستظهر الملفات المعالجة هنا.'
                : 'Processed files appear here.'
          }
        />
      )}
      {!jobs.length && (
        <div className="mt-4 text-center">
          <Btn onClick={go}>
            <Plus size={16} />
            {isAr ? 'معالجة ملف' : 'Process a file'}
          </Btn>
        </div>
      )}
    </div>
  );
}

function SettingsView(p: {
  theme: string;
  setTheme: (t: 'light' | 'dark') => void;
  lang: 'en' | 'ar';
  setLang: (l: 'en' | 'ar') => void;
  name: string;
  setName: (n: string) => void;
  keep: boolean;
  setKeep: (k: boolean) => void;
  defs: { compression: string; quality: number };
  setDefs: (d: { compression: string; quality: number }) => void;
  clear: () => void;
}) {
  const isAr = p.lang === 'ar';
  const sec = 'rounded-lg border border-line bg-surface p-4';
  const field = 'h-9 w-full rounded-md border border-line bg-transparent px-2.5 text-sm';
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-xl font-semibold">{isAr ? 'الإعدادات' : 'Settings'}</h1>
      <section className={sec}>
        <h2 className="mb-3 text-sm font-medium">{isAr ? 'الملف الشخصي' : 'Profile'}</h2>
        <label className="mb-1.5 block text-xs text-muted" htmlFor="n">
          {isAr ? 'اسم العرض' : 'Display name'}
        </label>
        <input id="n" className={field} value={p.name} onChange={(e) => p.setName(e.target.value)} />
      </section>
      <section className={sec}>
        <h2 className="mb-3 text-sm font-medium">{isAr ? 'المظهر واللغة' : 'Appearance & language'}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs text-muted" htmlFor="t">
              {isAr ? 'السمة' : 'Theme'}
            </label>
            <select id="t" className={field} value={p.theme} onChange={(e) => p.setTheme(e.target.value as 'light' | 'dark')}>
              <option value="light">{isAr ? 'فاتح' : 'Light'}</option>
              <option value="dark">{isAr ? 'داكن' : 'Dark'}</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-muted" htmlFor="l">
              {isAr ? 'اللغة واتجاه الواجهة' : 'Language (UI, tool names, RTL)'}
            </label>
            <select id="l" className={field} value={p.lang} onChange={(e) => p.setLang(e.target.value as 'en' | 'ar')}>
              <option value="en">English</option>
              <option value="ar">العربية</option>
            </select>
          </div>
        </div>
      </section>
      <section className={sec}>
        <h2 className="mb-3 text-sm font-medium">{isAr ? 'الإعدادات الافتراضية للمعالجة' : 'Processing defaults'}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs text-muted" htmlFor="c">
              {isAr ? 'ضغط PDF' : 'PDF compression'}
            </label>
            <select id="c" className={field} value={p.defs.compression} onChange={(e) => p.setDefs({ ...p.defs, compression: e.target.value })}>
              <option value="low">{isAr ? 'منخفض' : 'Low'}</option>
              <option value="medium">{isAr ? 'متوسط' : 'Medium'}</option>
              <option value="high">{isAr ? 'عالي' : 'High'}</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-muted" htmlFor="q">
              {isAr ? `جودة الصور: ${p.defs.quality}` : `Image quality: ${p.defs.quality}`}
            </label>
            <input
              id="q"
              type="range"
              min={40}
              max={100}
              className="mt-2 w-full accent-[var(--accent)]"
              value={p.defs.quality}
              onChange={(e) => p.setDefs({ ...p.defs, quality: +e.target.value })}
            />
          </div>
        </div>
      </section>
      <section className={sec}>
        <h2 className="mb-3 text-sm font-medium">{isAr ? 'الخصوصية والسجل' : 'Privacy & history'}</h2>
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>
            {isAr ? 'حفظ سجل التحويلات في المتصفح' : 'Keep processing history in this browser'}
            <span className="block text-xs text-muted">
              {isAr ? 'أسماء الملفات وأحجامها فقط، ولا يتم حفظ محتوى الملفات.' : 'File names and sizes only. File contents are never saved.'}
            </span>
          </span>
          <input type="checkbox" role="switch" className="size-4 accent-[var(--accent)]" checked={p.keep} onChange={(e) => p.setKeep(e.target.checked)} />
        </label>
        <div className="mt-4 flex items-center justify-between border-t border-line pt-4 text-sm">
          <span>
            {isAr ? 'مسح السجل المحلي' : 'Clear history'}
            <span className="block text-xs text-muted">
              {isAr ? 'حذف سجل العمليات والإحصائيات المحفوظة محليًا.' : 'Remove locally saved conversion logs and stats.'}
            </span>
          </span>
          <Btn v="danger" onClick={p.clear}>
            <Trash2 size={15} />
            {isAr ? 'مسح' : 'Clear'}
          </Btn>
        </div>
      </section>
    </div>
  );
}

function Landing({
  tools,
  lang,
  setLang,
  go,
  openLegal,
}: {
  tools: Tool[];
  lang: 'en' | 'ar';
  setLang: (l: 'en' | 'ar') => void;
  go: () => void;
  openLegal: (v: 'privacy' | 'terms') => void;
}) {
  const isAr = lang === 'ar';
  const faq = isAr
    ? [
        ['هل تُحفظ ملفاتي على الخادم؟', 'تُعالج الملفات مؤقتًا أثناء الطلب لإتمام التحويل وتُحذف الملفات المؤقتة فور انتهاء الطلب أو إلغائه.'],
        ['ما هو الحد الأقصى لحجم الملفات؟', `حتى ${MAX_MB} ميغابايت لكل ملف وبحد أقصى 30 ملفًا في العملية الواحدة.`],
        ['ما الصيغ المدعومة؟', 'PDF وWord وExcel وPowerPoint والصور (JPG وPNG وWEBP وHEIC وBMP وSVG) والنصوص وHTML وMarkdown وEPUB وغيرها.'],
      ]
    : [
        ['Are my files stored on the server?', 'Files are held only in temporary server storage while processing your request and removed immediately once the job completes or is cancelled.'],
        ['What is the size limit?', `Up to ${MAX_MB} MB per file and 30 files per job by default (configurable by the host).`],
        ['Which formats work?', 'PDF, Word, Excel, PowerPoint, images (JPG, PNG, WEBP, HEIC, BMP, SVG), text, HTML, Markdown, EPUB, and more.'],
      ];
  const exts = ['PDF', 'DOCX', 'XLSX', 'PPTX', 'JPG', 'PNG', 'WEBP', 'HEIC', 'BMP', 'SVG', 'CSV', 'HTML', 'EPUB'];
  return (
    <div>
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4">
        <span className="font-semibold tracking-tight">
          PDF<span className="text-accent">GO</span>
        </span>
        <div className="flex items-center gap-2">
          <Btn v="ghost" onClick={() => setLang(isAr ? 'en' : 'ar')}>
            {isAr ? 'English' : 'العربية'}
          </Btn>
          <Btn v="ghost" onClick={go}>
            {isAr ? 'فتح التطبيق' : 'Open app'}
          </Btn>
        </div>
      </header>
      <section className="mx-auto max-w-5xl px-5 pb-16 pt-16 md:pt-24">
        <h1 className="max-w-2xl text-4xl font-semibold leading-tight tracking-tight md:text-5xl">
          {isAr ? 'كل مهام المستندات في مساحة عمل واحدة هادئة.' : 'Every document task, one quiet workspace.'}
        </h1>
        <p className="mt-5 max-w-xl text-lg text-muted">
          {isAr
            ? `ادمج واضغط وقسّم وحوّل أكثر من ${tools.length || 40} نوعًا من الملفات. اسحب ملفك واختر الأداة وحمّل النتيجة فورًا.`
            : `Merge, compress, split and convert ${tools.length || 40}+ file types. Drop a file, pick a tool, download the result.`}
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Btn className="h-11 px-5" onClick={go}>
            {isAr ? 'ابدأ المعالجة' : 'Start processing'}
          </Btn>
          <a href="#tools">
            <Btn v="ghost" className="h-11 px-5">
              {isAr ? 'استعرض الأدوات' : 'Explore tools'}
            </Btn>
          </a>
        </div>
        <div aria-hidden className="mt-14 rounded-xl border border-line bg-surface p-4 shadow-sm">
          <div className="rounded-lg border border-dashed border-line py-8 text-center text-sm text-muted">
            {isAr ? 'أفلت الملفات للضغط' : 'Drop files to compress'}
          </div>
          <div className="mt-3 flex items-center gap-3 rounded-md border border-line p-2.5">
            <FileIcon ext="pdf" />
            <div className="flex-1">
              <p className="text-sm">annual-report.pdf</p>
              <div className="mt-1.5 h-1.5 rounded bg-hover">
                <div className="h-full w-2/3 rounded bg-accent" />
              </div>
            </div>
            <span className="text-xs text-muted">12.4 MB → 3.1 MB</span>
          </div>
        </div>
      </section>
      <section id="tools" className="border-y border-line bg-surface">
        <div className="mx-auto max-w-5xl px-5 py-10">
          <p className="mb-4 text-sm font-medium">{isAr ? 'الصيغ المدعومة' : 'Supported formats'}</p>
          <div className="flex flex-wrap gap-2">
            {exts.map((e) => (
              <span key={e} className="rounded border border-line px-2.5 py-1 text-xs font-medium">
                {e}
              </span>
            ))}
          </div>
        </div>
      </section>
      <section className="mx-auto grid max-w-5xl gap-6 px-5 py-16 md:grid-cols-3">
        {(isAr
          ? [
              [Zap, 'سريع ومباشر', 'شاشة واحدة من الرفع إلى التحميل بدون تعقيد أو قوائم انتظار.'],
              [Lock, 'خصوصية مؤقتة', 'تُحذف الملفات المرفوعة والملفات المؤقتة فور انتهاء الطلب أو إلغائه.'],
              [ShieldCheck, 'نتائج موثوقة', 'تحقق فوري من صحة الملفات والصيغ مع رسائل خطأ واضحة.'],
            ]
          : [
              [Zap, 'Fast by default', 'One screen from upload to download — no queues, no clutter.'],
              [Lock, 'Ephemeral processing', 'Uploaded files and temporary artifacts are deleted immediately after completion or abort.'],
              [ShieldCheck, 'Predictable', 'Clear limits, validation before upload, and readable errors.'],
            ]
        ).map(([I, t, d]) => {
          const Ic = I as typeof Zap;
          return (
            <div key={t as string}>
              <Ic size={20} className="text-accent" />
              <h3 className="mt-3 font-medium">{t as string}</h3>
              <p className="mt-1 text-sm text-muted">{d as string}</p>
            </div>
          );
        })}
      </section>
      <section className="mx-auto max-w-5xl px-5 pb-16">
        <h2 className="mb-6 text-2xl font-semibold tracking-tight">{isAr ? 'الوصول والمجانية' : 'Access'}</h2>
        <div className="rounded-lg border border-line bg-surface p-5">
          <h3 className="font-medium">{isAr ? 'مجاني بالكامل — بدون اشتراك' : 'Free Workspace — Open Access'}</h3>
          <p className="mt-1 text-sm text-muted">
            {isAr
              ? `جميع الأدوات (${tools.length || 42} أداة) متاحة مجانًا حتى ${MAX_MB} ميغابايت لكل ملف و30 ملفًا في العملية الواحدة، بدون تسجيل حساب.`
              : `All ${tools.length || 42} tools are included free with up to ${MAX_MB} MB per file and 30 files per batch — no sign-up required.`}
          </p>
        </div>
      </section>
      <section className="mx-auto max-w-3xl px-5 pb-20">
        <h2 className="mb-4 text-2xl font-semibold tracking-tight">{isAr ? 'الأسئلة الشائعة' : 'FAQ'}</h2>
        {faq.map(([q, a]) => (
          <details key={q} className="border-b border-line py-3">
            <summary className="cursor-pointer text-sm font-medium">{q}</summary>
            <p className="mt-2 text-sm text-muted">{a}</p>
          </details>
        ))}
      </section>
      <footer className="border-t border-line py-8 text-center text-xs text-muted">
        © {new Date().getFullYear()} PDFGO ·{' '}
        <button onClick={go} className="underline">
          {isAr ? 'فتح التطبيق' : 'Open app'}
        </button>{' '}
        ·{' '}
        <button onClick={() => openLegal('privacy')} className="underline">
          {isAr ? 'الخصوصية' : 'Privacy'}
        </button>{' '}
        ·{' '}
        <button onClick={() => openLegal('terms')} className="underline">
          {isAr ? 'الشروط' : 'Terms'}
        </button>
      </footer>
    </div>
  );
}

function LegalView({ mode, lang, back }: { mode: 'privacy' | 'terms'; lang: 'en' | 'ar'; back: () => void }) {
  const isAr = lang === 'ar';
  const isPrivacy = mode === 'privacy';
  return (
    <div className="mx-auto max-w-3xl px-5 py-10">
      <button onClick={back} className="mb-6 flex items-center gap-1 text-sm text-muted hover:text-fg">
        <ArrowLeft size={14} className="rtl:rotate-180" />
        {isAr ? 'العودة للرئيسية' : 'Back to home'}
      </button>
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">
        {isPrivacy ? (isAr ? 'سياسة الخصوصية' : 'Privacy Policy') : isAr ? 'شروط الاستخدام' : 'Terms of Use'}
      </h1>
      <div className="space-y-4 rounded-lg border border-line bg-surface p-5 text-sm leading-relaxed text-muted">
        {isPrivacy ? (
          isAr ? (
            <>
              <p>تُستخدم الملفات المرفوعة لغرض تنفيذ التحويل المطلوب فقط. تحتفظ بعض محركات التحويل (مثل Ghostscript وLibreOffice وTesseract) بملفات عمل مؤقتة على القرص أثناء المعالجة، وتُحذف فور انتهاء الطلب أو إلغائه.</p>
              <p>يُحفظ سجل التحويلات وإعدادات السمة واللغة محليًا في متصفحك (localStorage) فقط، ويمكنك مسحه في أي وقت من صفحة الإعدادات.</p>
            </>
          ) : (
            <>
              <p>Uploaded files are used solely to perform the conversion you request. Temporary working files created during processing by engines such as Ghostscript, LibreOffice, or Tesseract are removed immediately when the request finishes or disconnects.</p>
              <p>Recent job metadata (file names, tool, and size), theme, and language preferences are stored only in your browser&apos;s localStorage and can be cleared anytime from Settings.</p>
            </>
          )
        ) : isAr ? (
          <>
            <p>استخدام هذه الخدمة متاح للأغراض القانونية والشخصية والمكتبية. يجب التأكد من امتلاك الصلاحيات اللازمة للمستندات التي تقوم برفعها وتحويلها، ولا تقبل الأداة الملفات المشفرة بكلمة مرور دون فك تشفيرها مسبقًا.</p>
            <p>تُقدَّم أدوات التحويل كما هي ضمن الحدود التقنية المعلنة ({MAX_MB} ميغابايت لكل ملف و30 ملفًا كحد أقصى للدفعة).</p>
          </>
        ) : (
          <>
            <p>You may use PDFGO for lawful personal and business document workflows. Only upload files you have the right to process. Password-protected or encrypted PDFs must be unlocked before uploading.</p>
            <p>Processing is provided within documented limits (up to {MAX_MB} MB per file, up to 30 files per batch, and standard fair-use rate limits).</p>
          </>
        )}
      </div>
    </div>
  );
}
