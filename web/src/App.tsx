import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  LayoutGrid,
  Files,
  Settings as Cog,
  Search,
  Download,
  Trash2,
  ArrowLeft,
  Plus,
  History,
  FileX,
  UploadCloud,
  X,
  ArrowRight,
  Loader2,
} from 'lucide-react';
import { adviseFilesWithAi, fetchTools, fmt, GROUPS, GROUPS_AR, MAX_MB, type AiToolAdvisorResult, type Job, type Tool } from './api';
import { AccountButton } from './account';
import { AdSection } from './Ads';
import { ChatAssistant } from './ChatAssistant';
import { FEATURED_SERVICES } from './featured';
import { OfflineIndicator, PWAInstallButton } from './pwa';
import { Btn, Empty, FileIcon, Status, Toaster, cx, toast } from './ui';
import Workspace from './Workspace';

type View = 'landing' | 'tools' | 'files' | 'settings' | 'privacy' | 'terms' | 'notFound';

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

const ext = (n: string) => n.split('.').pop()?.toLowerCase() || '';
const when = (t: number) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function parseRoute(rawPathname: string): { view: View; slug: string; routeLang: 'en' | 'ar' } {
  const clean = rawPathname.length > 1 && rawPathname.endsWith('/') ? rawPathname.slice(0, -1) : rawPathname;
  const isArRoute = clean === '/ar' || clean.startsWith('/ar/');
  const routeLang: 'en' | 'ar' = isArRoute ? 'ar' : 'en';
  const pathname = isArRoute ? (clean === '/ar' ? '/' : clean.slice(3)) : clean || '/';

  if (pathname === '/') return { view: 'landing', slug: '', routeLang };
  const toolMatch = pathname.match(/^\/tools\/([^/]+)$/);
  if (toolMatch?.[1]) return { view: 'tools', slug: toolMatch[1], routeLang };
  if (pathname === '/tools') return { view: 'tools', slug: '', routeLang };
  if (pathname === '/files') return { view: 'files', slug: '', routeLang };
  if (pathname === '/settings') return { view: 'settings', slug: '', routeLang };
  if (pathname === '/privacy') return { view: 'privacy', slug: '', routeLang };
  if (pathname === '/terms') return { view: 'terms', slug: '', routeLang };
  return { view: 'notFound', slug: '', routeLang };
}

function routePath(view: View, slug = '', lang: 'en' | 'ar' = 'en'): string {
  const prefix = lang === 'ar' ? '/ar' : '';
  if (view === 'tools' && slug) return `${prefix}/tools/${slug}`;
  if (view === 'landing' || view === 'notFound') return prefix || '/';
  return `${prefix}/${view}`;
}

function spaClick(action: () => void) {
  return (e: MouseEvent<HTMLAnchorElement>) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
      e.preventDefault();
      action();
    }
  };
}

function upsertHeadLink(rel: string, attrs: Record<string, string>) {
  const selector = Object.entries(attrs)
    .filter(([k]) => k !== 'href')
    .map(([k, v]) => `[${k}="${v}"]`)
    .join('');
  let el = document.head.querySelector(`link[rel="${rel}"]${selector}`) as HTMLLinkElement | null;
  if (!el) {
    el = document.createElement('link');
    el.rel = rel;
    document.head.appendChild(el);
  }
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
}

export default function App() {
  const initialRoute = useMemo(() => parseRoute(window.location.pathname), []);
  const [view, setView] = useState<View>(initialRoute.view);
  const [pendingSlug, setPendingSlug] = useState<string>(initialRoute.slug);
  const [tools, setTools] = useState<Tool[]>([]);
  const [live, setLive] = useState(true);
  const [tool, setTool] = useState<Tool | null>(null);
  const [seedFiles, setSeedFiles] = useState<File[]>([]);
  const [initialGroup, setInitialGroup] = useState<string>('all');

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
  const [lang, setLang] = useState<'en' | 'ar'>(initialRoute.routeLang);
  const [keep, setKeep] = useLocal('pdfgo_keep', true);
  const [defs, setDefs] = useLocal('pdfgo_defs', { compression: 'medium', quality: 90 });
  const isAr = lang === 'ar';

  useEffect(() => {
    try {
      localStorage.setItem('pdfgo_lang', JSON.stringify(lang));
    } catch {
      /* storage unavailable */
    }
  }, [lang]);

  useEffect(() => {
    fetchTools().then((r) => {
      setTools(r.tools);
      setLive(r.live);
    });
  }, []);

  useEffect(() => {
    if (!pendingSlug || !tools.length) return;
    const matched = tools.find((item) => item.slug === pendingSlug);
    if (matched) {
      setTool(matched);
    } else {
      setTool(null);
      setView('notFound');
    }
  }, [pendingSlug, tools]);

  useEffect(() => {
    const onPop = () => {
      const parsed = parseRoute(window.location.pathname);
      setView(parsed.view);
      setPendingSlug(parsed.slug);
      setLang(parsed.routeLang);
      setSeedFiles([]);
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

  // Dynamic SEO title, description, canonical, hreflang, and robots synchronization
  useEffect(() => {
    const toolCount = tools.length || 52;
    let pageTitle = isAr
      ? 'PDFGO — استوديو PDF وتحويل المستندات والصور أونلاين مجاناً'
      : 'PDFGO — Free PDF Studio, Document & File Converter Online';
    let pageDesc = isAr
      ? `منصة PDFGO تضم ${toolCount} أداة مجانية لتحويل PDF إلى Word وExcel، دمج وضغط وتوقيع وترتيب صفحات PDF بالعربية بدون تسجيل.`
      : `Edit, organize, sign, compress, protect, analyze with AI, and convert across ${toolCount} free PDF, Office, and image tools online.`;
    let robots = 'index,follow';

    if (view === 'tools' && tool) {
      pageTitle = isAr ? `${tool.ar} أونلاين مجاناً — PDFGO` : `${tool.title} Online Free — PDFGO`;
      pageDesc = isAr ? tool.ar_subtitle || tool.subtitle : tool.subtitle;
    } else if (view === 'tools') {
      pageTitle = isAr ? `جميع أدوات PDFGO (${toolCount} أداة)` : `All ${toolCount} PDFGO Tools — PDF Studio & Converters`;
    } else if (view === 'files') {
      pageTitle = isAr ? 'سجل الملفات — PDFGO' : 'Files & History — PDFGO';
      robots = 'noindex,nofollow';
    } else if (view === 'settings') {
      pageTitle = isAr ? 'الإعدادات — PDFGO' : 'Settings — PDFGO';
      robots = 'noindex,nofollow';
    } else if (view === 'privacy') {
      pageTitle = isAr ? 'سياسة الخصوصية — PDFGO' : 'Privacy Policy — PDFGO';
    } else if (view === 'terms') {
      pageTitle = isAr ? 'شروط الاستخدام — PDFGO' : 'Terms of Use — PDFGO';
    } else if (view === 'notFound') {
      pageTitle = isAr ? 'الصفحة غير موجودة (404) — PDFGO' : 'Page Not Found (404) — PDFGO';
      robots = 'noindex,nofollow';
    }

    document.title = pageTitle;
    const setMeta = (sel: string, attrName: string, val: string) => {
      const el = document.querySelector(sel);
      if (el) el.setAttribute(attrName, val);
    };
    setMeta('meta[name="description"]', 'content', pageDesc);
    setMeta('meta[name="robots"]', 'content', robots);
    setMeta('meta[property="og:title"]', 'content', pageTitle);
    setMeta('meta[property="og:description"]', 'content', pageDesc);
    setMeta('meta[name="twitter:title"]', 'content', pageTitle);
    setMeta('meta[name="twitter:description"]', 'content', pageDesc);

    const origin = window.location.origin;
    const canonicalPath = routePath(view, tool?.slug || '', lang);
    const canonicalHref = view === 'notFound' ? `${origin}${window.location.pathname}` : `${origin}${canonicalPath}`;
    setMeta('meta[property="og:url"]', 'content', canonicalHref);

    if (view !== 'notFound' && robots === 'index,follow') {
      const enHref = `${origin}${routePath(view, tool?.slug || '', 'en')}`;
      const arHref = `${origin}${routePath(view, tool?.slug || '', 'ar')}`;
      upsertHeadLink('canonical', { href: canonicalHref });
      upsertHeadLink('alternate', { hreflang: 'en', href: enHref });
      upsertHeadLink('alternate', { hreflang: 'ar', href: arHref });
      upsertHeadLink('alternate', { hreflang: 'x-default', href: enHref });
    }
  }, [view, tool, isAr, lang, tools.length]);

  useEffect(() => {
    try {
      if (keep) localStorage.setItem('pdfgo_jobs', JSON.stringify(jobs.map(({ url, ...j }) => j)));
      else localStorage.removeItem('pdfgo_jobs');
    } catch {
      /* storage unavailable */
    }
  }, [jobs, keep]);

  const navigate = (nextView: View, nextSlug = '', opts?: { files?: File[]; group?: string; lang?: 'en' | 'ar' }) => {
    const nextLang = opts?.lang || lang;
    if (opts?.lang && opts.lang !== lang) setLang(opts.lang);
    setView(nextView);
    setPendingSlug(nextSlug);
    setSeedFiles(opts?.files || []);
    if (opts?.group) setInitialGroup(opts.group);
    else if (!nextSlug) setInitialGroup('all');

    if (!nextSlug) {
      setTool(null);
    } else {
      setTool(tools.find((item) => item.slug === nextSlug) || null);
    }
    const target = routePath(nextView, nextSlug, nextLang);
    if (window.location.pathname !== target) {
      window.history.pushState(null, '', target);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const switchLang = (nextLang: 'en' | 'ar') => {
    navigate(view === 'notFound' ? 'landing' : view, tool?.slug || pendingSlug, { lang: nextLang });
  };

  const tn = (t: Tool) => (isAr ? t.ar : t.title);
  const onJob = (j: Job) => setJobs((x) => [j, ...x].slice(0, 200));
  const chatWidget = (
    <ChatAssistant
      lang={lang}
      tools={tools}
      activeTool={view === 'tools' ? tool : null}
      onOpenTool={(slug) => navigate('tools', slug)}
    />
  );

  if (view === 'landing') {
    return (
      <>
        <Landing
          tools={tools}
          lang={lang}
          setLang={switchLang}
          go={(group?: string) => navigate('tools', '', { group })}
          pickTool={(slug, dropped) => navigate('tools', slug, { files: dropped })}
          openLegal={(v) => navigate(v)}
        />
        {chatWidget}
        <Toaster />
        <OfflineIndicator lang={lang} />
      </>
    );
  }
  if (view === 'privacy' || view === 'terms') {
    return (
      <>
        <LegalView mode={view} lang={lang} back={() => navigate('landing')} />
        {chatWidget}
        <Toaster />
        <OfflineIndicator lang={lang} />
      </>
    );
  }
  if (view === 'notFound') {
    return (
      <>
        <div className="mx-auto max-w-2xl px-5 py-20 text-center">
          <p className="text-sm font-medium text-accent">404</p>
          <h1 className="mt-2 text-2xl font-semibold">
            {isAr ? 'الصفحة غير موجودة' : 'Page not found'}
          </h1>
          <p className="mt-2 text-sm text-muted">
            {isAr
              ? 'تعذر العثور على الصفحة أو الأداة المطلوبة.'
              : 'The requested page or tool could not be found.'}
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <a
              href={routePath('landing', '', lang)}
              onClick={spaClick(() => navigate('landing'))}
              className="inline-flex h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-white hover:opacity-90"
            >
              {isAr ? 'العودة للرئيسية' : 'Back to home'}
            </a>
            <a
              href={routePath('tools', '', lang)}
              onClick={spaClick(() => navigate('tools'))}
              className="inline-flex h-9 items-center rounded-md border border-line px-4 text-sm font-medium hover:bg-hover"
            >
              {isAr ? 'كل الأدوات' : 'Browse tools'}
            </a>
          </div>
          <AdSection lang={lang} />
        </div>
        {chatWidget}
        <Toaster />
        <OfflineIndicator lang={lang} />
      </>
    );
  }

  const items = [
    ['tools', isAr ? 'الأدوات' : 'Tools', LayoutGrid],
    ['files', isAr ? 'الملفات' : 'Files', Files],
    ['settings', isAr ? 'الإعدادات' : 'Settings', Cog],
  ] as const;

  const relatedTools = tool
    ? tools.filter((t) => t.group === tool.group && t.slug !== tool.slug).slice(0, 4)
    : [];

  return (
    <div className="min-h-screen md:flex">
      <aside className="border-b border-line bg-surface md:sticky md:top-0 md:h-screen md:w-56 md:shrink-0 md:border-b-0 md:border-e">
        <div className="flex items-center justify-between px-4 py-3 md:flex md:h-full md:flex-col md:items-stretch md:justify-between md:py-5">
          <div>
            <a
              href={routePath('landing', '', lang)}
              onClick={spaClick(() => navigate('landing'))}
              className="text-base font-semibold tracking-tight whitespace-nowrap shrink-0"
            >
              PDF<span className="text-accent">GO</span>
            </a>
            <nav aria-label={isAr ? 'التنقل الرئيسي' : 'Main'} className="mt-0 flex gap-1 md:mt-6 md:flex-col">
              {items.map(([k, l, I]) => (
                <a
                  key={k}
                  href={routePath(k, '', lang)}
                  onClick={spaClick(() => navigate(k))}
                  aria-current={view === k ? 'page' : undefined}
                  className={cx(
                    'flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md px-2.5 py-2 text-sm transition',
                    view === k ? 'bg-hover font-medium' : 'text-muted hover:bg-hover hover:text-fg'
                  )}
                >
                  <I size={16} />
                  <span className="hidden sm:inline">{l}</span>
                </a>
              ))}
            </nav>
          </div>
          <div className="md:hidden">
            <AccountButton lang={lang} compact />
          </div>
          <div className="hidden md:flex md:flex-col md:gap-2">
            <AccountButton lang={lang} />
            <PWAInstallButton lang={lang} compact />
            <a
              href={routePath(view, tool?.slug || pendingSlug, isAr ? 'en' : 'ar')}
              onClick={spaClick(() => switchLang(isAr ? 'en' : 'ar'))}
              className="rounded-md border border-line px-2.5 py-1.5 text-start text-xs font-medium text-muted hover:bg-hover hover:text-fg"
            >
              {isAr ? 'Switch to English' : 'التبديل إلى العربية'}
            </a>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-8">
        {!live && (
          <p className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm">
            {isAr
              ? 'الخادم غير متصل حاليًا — يتم عرض قائمة أدوات محدودة.'
              : 'Backend not reachable — showing a limited tool list.'}
          </p>
        )}
        {view === 'tools' &&
          (tool ? (
            <div className="mx-auto max-w-3xl">
              <a
                href={routePath('tools', '', lang)}
                onClick={spaClick(() => navigate('tools'))}
                className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-fg"
              >
                <ArrowLeft size={14} className="rtl:rotate-180" />
                {isAr ? 'كل الأدوات' : 'All tools'}
              </a>
              <h1 className="mb-1 text-xl font-semibold">{tn(tool)}</h1>
              <p className="mb-6 text-sm text-muted">{isAr && tool.ar_subtitle ? tool.ar_subtitle : tool.subtitle}</p>
              <Workspace
                key={tool.slug}
                tool={tool}
                defaults={defs}
                initialFiles={seedFiles}
                lang={lang}
                onJob={onJob}
                onOpenTool={(slug, carryFiles) => navigate('tools', slug, { files: carryFiles })}
              />
              {relatedTools.length > 0 && (
                <section className="mt-10 border-t border-line pt-6">
                  <h2 className="mb-3 text-sm font-medium text-muted">
                    {isAr ? 'أدوات ذات صلة' : 'Related tools'}
                  </h2>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {relatedTools.map((rt) => (
                      <a
                        key={rt.slug}
                        href={routePath('tools', rt.slug, lang)}
                        onClick={spaClick(() => navigate('tools', rt.slug))}
                        className="flex items-center justify-between rounded-lg border border-line bg-surface px-3.5 py-2.5 text-start text-sm transition hover:border-accent/50 hover:bg-hover"
                      >
                        <span className="truncate font-medium">{tn(rt)}</span>
                        <ArrowRight size={14} className="shrink-0 text-muted rtl:rotate-180" />
                      </a>
                    ))}
                  </div>
                </section>
              )}
            </div>
          ) : (
            <ToolsHome
              tools={tools}
              jobs={jobs}
              tn={tn}
              lang={lang}
              initialGroup={initialGroup}
              pick={(t) => navigate('tools', t.slug)}
              go={() => navigate('files')}
            />
          ))}
        {view === 'files' && <FilesView jobs={jobs} setJobs={setJobs} lang={lang} go={() => navigate('tools')} />}
        {view === 'settings' && (
          <SettingsView
            {...{ theme, setTheme, lang, setLang: switchLang, keep, setKeep, defs, setDefs }}
            clear={() => {
              setJobs([]);
              toast(isAr ? 'تم مسح السجل' : 'History cleared');
            }}
          />
        )}
        <AdSection key={`${view}-${tool?.slug || 'all'}`} lang={lang} />
      </main>
      {chatWidget}
      <Toaster />
      <OfflineIndicator lang={lang} />
    </div>
  );
}

function ToolsHome({
  tools,
  jobs,
  tn,
  lang,
  initialGroup,
  pick,
  go,
}: {
  tools: Tool[];
  jobs: Job[];
  tn: (t: Tool) => string;
  lang: 'en' | 'ar';
  initialGroup: string;
  pick: (t: Tool) => void;
  go: () => void;
}) {
  const isAr = lang === 'ar';
  const [q, setQ] = useState('');
  const [g, setG] = useState(initialGroup || 'all');

  useEffect(() => {
    setG(initialGroup || 'all');
  }, [initialGroup]);

  const groupsMap = isAr ? GROUPS_AR : GROUPS;
  const list = tools.filter(
    (t) =>
      (g === 'all' || t.group === g) &&
      (t.title + t.ar + t.subtitle + (t.ar_subtitle || '') + t.ext.join(' ')).toLowerCase().includes(q.toLowerCase())
  );

  return (
    <div className="mx-auto max-w-5xl">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{isAr ? 'مساحة عمل PDFGO' : 'PDFGO Workspace'}</h1>
          <p className="mt-1 text-sm text-muted">
            {isAr
              ? 'اختر أداة لتحرير مستندات PDF أو تحويل الملفات والصور أو التحليل بالذكاء الاصطناعي.'
              : 'Select a tool to edit, convert, protect, or analyze PDFs, office documents, and images.'}
          </p>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <div className="relative min-w-52 flex-1">
          <Search size={15} className="absolute start-3 top-2.5 text-muted" />
          <input
            aria-label={isAr ? 'البحث في الأدوات' : 'Search tools'}
            placeholder={isAr ? 'ابحث عن أداة أو صيغة (مثل pdf, word, sign)...' : 'Search tools or formats (e.g. docx, sign, ocr)…'}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="h-9 w-full rounded-md border border-line bg-surface ps-9 pe-3 text-sm focus-visible:outline-2 focus-visible:outline-accent"
          />
        </div>
        <div className="flex flex-wrap gap-1 rounded-lg bg-hover p-1">
          {[['all', isAr ? 'الكل' : 'All'], ...Object.entries(groupsMap)].map(([k, l]) => (
            <button
              key={k}
              onClick={() => setG(k)}
              aria-pressed={g === k}
              className={cx(
                'whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition',
                g === k ? 'bg-surface text-fg shadow-sm' : 'text-muted hover:text-fg'
              )}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      {g === 'all' && !q.trim() && (
        <section className="mt-6">
          <div className="mb-2.5 flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold">{isAr ? 'الخدمات المميزة والمدعومة بالذكاء الاصطناعي' : 'Featured AI-Supported Services'}</h2>
            <span className="text-xs text-muted">{isAr ? 'الأكثر طلباً وبحثاً' : 'Most requested'}</span>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURED_SERVICES.map((fs) => {
              const t = tools.find((item) => item.slug === fs.slug);
              if (!t) return null;
              return (
                <a
                  key={t.slug}
                  href={routePath('tools', t.slug, lang)}
                  onClick={spaClick(() => pick(t))}
                  className="flex flex-col justify-between rounded-lg border border-line bg-surface p-3.5 text-start transition hover:border-accent/60 hover:bg-hover"
                >
                  <div>
                    <p className="text-[11px] font-medium text-muted tabular-nums">
                      {fs.index} · {isAr ? fs.kickerAr : fs.kickerEn}
                    </p>
                    <p className="mt-1 text-sm font-semibold text-fg">{tn(t)}</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      {isAr ? fs.aiNoteAr : fs.aiNoteEn}
                    </p>
                  </div>
                </a>
              );
            })}
          </div>
          <h2 className="mt-7 mb-2 text-sm font-semibold text-muted">
            {isAr ? `جميع الأدوات (${tools.length})` : `All tools (${tools.length})`}
          </h2>
        </section>
      )}

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((t) => (
          <a
            key={t.slug}
            href={routePath('tools', t.slug, lang)}
            onClick={spaClick(() => pick(t))}
            className="flex items-start gap-3 rounded-lg border border-line bg-surface p-3.5 text-start transition hover:border-accent/50 hover:bg-hover"
          >
            <FileIcon ext={t.ext[0]} />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{tn(t)}</span>
              <span className="mt-0.5 block text-xs text-muted">{isAr && t.ar_subtitle ? t.ar_subtitle : t.subtitle}</span>
            </span>
          </a>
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

      {jobs.length > 0 && (
        <>
          <div className="mt-10 mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-medium">
              <History size={15} />
              {isAr ? 'آخر العمليات' : 'Recent activity'}
            </h2>
            <button onClick={go} className="text-sm text-accent">
              {isAr ? 'عرض الكل' : 'View all'}
            </button>
          </div>
          <JobList jobs={jobs.slice(0, 5)} lang={lang} />
        </>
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
            <p className="truncate text-xs text-muted tabular-nums">
              {j.tool} · {when(j.at)}
              {j.size ? ` · ${fmt(j.size)}` : ''}
              {j.error ? ` · ${j.error}` : ''}
            </p>
          </div>
          <Status s={j.status} lang={lang} />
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
              {isAr ? 'حذف سجل العمليات المحفوظة محليًا.' : 'Remove locally saved conversion logs.'}
            </span>
          </span>
          <Btn v="danger" onClick={p.clear}>
            <Trash2 size={15} />
            {isAr ? 'مسح' : 'Clear'}
          </Btn>
        </div>
      </section>
      <div className="flex items-center justify-between">
        <PWAInstallButton lang={p.lang} />
      </div>
    </div>
  );
}

function Landing({
  tools,
  lang,
  setLang,
  go,
  pickTool,
  openLegal,
}: {
  tools: Tool[];
  lang: 'en' | 'ar';
  setLang: (l: 'en' | 'ar') => void;
  go: (group?: string) => void;
  pickTool: (slug: string, droppedFiles: File[]) => void;
  openLegal: (v: 'privacy' | 'terms') => void;
}) {
  const isAr = lang === 'ar';
  const [dropped, setDropped] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const dropInput = useRef<HTMLInputElement>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiAdvice, setAiAdvice] = useState<AiToolAdvisorResult | null>(null);
  const [aiErr, setAiErr] = useState('');

  useEffect(() => {
    setAiAdvice(null);
    setAiErr('');
  }, [dropped]);

  const analyzeDropped = async () => {
    if (!dropped.length || aiBusy) return;
    setAiBusy(true);
    setAiErr('');
    try {
      const res = await adviseFilesWithAi({ files: dropped, uiLang: lang });
      setAiAdvice(res);
    } catch (err) {
      setAiErr(err instanceof Error ? err.message : isAr ? 'تعذر التحليل الذكي.' : 'AI analysis failed.');
    } finally {
      setAiBusy(false);
    }
  };

  const matchedTools = useMemo(() => {
    if (dropped.length === 0) return [];
    const firstExt = ext(dropped[0].name);
    const compatible = tools.filter(
      (t) =>
        (t.ext.includes(firstExt) ||
          ((t.slug === 'images-to-pdf' || t.slug === 'image-converter') && (firstExt === 'tif' || firstExt === 'tiff'))) &&
        (dropped.length >= t.min || t.multiple)
    );
    // Prioritize flagship Featured / AI / Unified Converter tools first
    const priority = new Map<string, number>([
      ['pdf-to-word', 1],
      ['ai-pdf-assistant', 2],
      ['pdf-compress', 3],
      ['pdf-sign', 4],
      ['pdf-organize', 5],
      ['pdf-to-excel', 6],
      ['pdf-ocr', 7],
      ['pdf-protect', 8],
      ['image-enhance-edit', 1],
      ['image-converter', 2],
      ['images-to-pdf', 3],
    ]);
    return compatible
      .sort((a, b) => (priority.get(a.slug) ?? 50) - (priority.get(b.slug) ?? 50))
      .slice(0, 8);
  }, [dropped, tools]);

  const faq = isAr
    ? [
        ['هل تُحفظ ملفاتي على الخادم؟', 'تُعالج الملفات مؤقتًا أثناء الطلب لإتمام التحويل وتُحذف الملفات المؤقتة فور انتهاء الطلب أو إلغائه.'],
        ['ما هو الحد الأقصى لحجم الملفات؟', `حتى ${MAX_MB} ميغابايت لكل ملف وبحد أقصى 30 ملفًا في العملية الواحدة.`],
        ['ما الميزات المتوفرة في استوديو PDF؟', 'تنظيم الصفحات وتدويرها بصرياً، التوقيع والتعليق وتعبئة النماذج، العلامة المائية، الترقيم، الحماية بكلمة مرور، إصلاح الملفات، المقارنة، ومساعد الذكاء الاصطناعي.'],
      ]
    : [
        ['Are my files stored on the server?', 'Files are held only in temporary server storage while processing your request and removed immediately once the job completes or is cancelled.'],
        ['What is the size limit?', `Up to ${MAX_MB} MB per file and 30 files per job by default (configurable by the host).`],
        ['What can I do in PDF Studio?', 'Visually reorder, rotate, or delete pages, sign and annotate PDFs, add Arabic/English watermarks and page numbers, password-protect or unlock PDFs, compare two versions, and analyze PDFs with AI.'],
      ];
  const exts = ['PDF', 'DOCX', 'XLSX', 'PPTX', 'JPG', 'PNG', 'WEBP', 'HEIC', 'BMP', 'SVG', 'CSV', 'HTML', 'EPUB'];

  return (
    <div>
      <header className="mx-auto flex max-w-5xl items-center justify-between gap-8 px-5 py-4">
        <a
          href={routePath('landing', '', lang)}
          className="text-lg font-semibold tracking-tight whitespace-nowrap shrink-0"
        >
          PDF<span className="text-accent">GO</span>
        </a>
        <nav aria-label={isAr ? 'روابط سريعة' : 'Primary'} className="hidden items-center gap-6 text-sm font-medium text-muted md:flex">
          <a href="#featured" className="whitespace-nowrap shrink-0 hover:text-fg">
            {isAr ? 'الخدمات المميزة' : 'Featured'}
          </a>
          <a href={routePath('tools', '', lang)} onClick={spaClick(() => go('all'))} className="whitespace-nowrap shrink-0 hover:text-fg">
            {isAr ? 'كل الأدوات' : 'Tools'}
          </a>
          <a href={routePath('tools', 'ai-pdf-assistant', lang)} onClick={spaClick(() => pickTool('ai-pdf-assistant', []))} className="whitespace-nowrap shrink-0 hover:text-fg">
            {isAr ? 'المساعد الذكي' : 'AI Assistant'}
          </a>
          <a href="#faq" className="whitespace-nowrap shrink-0 hover:text-fg">
            {isAr ? 'الأسئلة' : 'FAQ'}
          </a>
        </nav>
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton lang={lang} compact />
          <AccountButton lang={lang} compact />
          <a
            href={routePath('landing', '', isAr ? 'en' : 'ar')}
            onClick={spaClick(() => setLang(isAr ? 'en' : 'ar'))}
            className="inline-flex h-9 items-center justify-center rounded-md border border-line px-3 text-sm font-medium hover:bg-hover whitespace-nowrap shrink-0"
          >
            {isAr ? 'English' : 'العربية'}
          </a>
          <a
            href={routePath('tools', '', lang)}
            onClick={spaClick(() => go('all'))}
            className="inline-flex h-9 items-center justify-center rounded-md bg-accent px-3.5 text-sm font-medium text-white hover:opacity-90 whitespace-nowrap shrink-0"
          >
            {isAr ? 'افتح التطبيق' : 'Open app'}
          </a>
        </div>
      </header>

      <section className="mx-auto max-w-5xl px-5 pb-12 pt-10 md:pt-16">
        <h1 className="max-w-2xl text-balance text-4xl font-semibold leading-tight tracking-tight md:text-5xl">
          {isAr ? 'منصة متكاملة لتحرير وتحويل وتحليل مستندات PDF.' : 'Every document task, one clean PDF studio.'}
        </h1>
        <p className="mt-4 max-w-xl text-base text-muted md:text-lg">
          {isAr
            ? `حرّر ونظّم ووقّع وحلّل بالذكاء الاصطناعي، أو حوّل أكثر من ${tools.length || 50} صيغة مباشرة بدون تسجيل.`
            : `Edit, organize, sign, protect, analyze with AI, and convert across ${tools.length || 50}+ tools — no sign-up required.`}
        </p>

        {/* Real interactive Smart Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (e.dataTransfer.files?.length) setDropped(Array.from(e.dataTransfer.files).slice(0, 30));
          }}
          className={cx(
            'mt-8 rounded-xl border bg-surface p-5 shadow-sm transition',
            dragOver ? 'border-accent bg-accent/5' : 'border-line'
          )}
        >
          <input
            ref={dropInput}
            type="file"
            hidden
            multiple
            onChange={(e) => {
              if (e.target.files?.length) setDropped(Array.from(e.target.files).slice(0, 30));
              e.target.value = '';
            }}
          />
          {dropped.length === 0 ? (
            <div
              role="button"
              tabIndex={0}
              onClick={() => dropInput.current?.click()}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && dropInput.current?.click()}
              className="cursor-pointer rounded-lg border border-dashed border-line px-4 py-10 text-center transition hover:bg-hover"
            >
              <UploadCloud className="mx-auto mb-2.5 text-accent" size={26} />
              <p className="font-medium">
                {isAr ? 'اسحب أي ملف PDF أو مستند أو صورة هنا للبدء فوراً' : 'Drop any PDF, Office file, or image here to start immediately'}
              </p>
              <p className="mt-1 text-sm text-muted">
                {isAr
                  ? 'سنعرض لك الأدوات المناسبة لملفك تلقائياً — مع فحص ذكي بالذكاء الاصطناعي'
                  : 'We detect your file format and suggest compatible tools — with optional AI smart inspection'}
              </p>
            </div>
          ) : (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
                <div className="flex items-center gap-3 min-w-0">
                  <FileIcon ext={ext(dropped[0].name)} />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {dropped.length === 1
                        ? dropped[0].name
                        : isAr
                          ? `${dropped.length} ملفات جاهزة (${dropped[0].name}...)`
                          : `${dropped.length} files selected (${dropped[0].name}…)`}
                    </p>
                    <p className="text-xs text-muted tabular-nums">
                      {fmt(dropped.reduce((a, f) => a + f.size, 0))} · {ext(dropped[0].name).toUpperCase()}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Btn v="ghost" onClick={() => void analyzeDropped()} disabled={aiBusy}>
                    {aiBusy && <Loader2 size={14} className="animate-spin" />}
                    {isAr ? 'توصية الذكاء الاصطناعي' : 'AI Recommend'}
                  </Btn>
                  <Btn v="ghost" onClick={() => dropInput.current?.click()}>
                    {isAr ? 'تغيير' : 'Replace'}
                  </Btn>
                  <button
                    type="button"
                    aria-label={isAr ? 'إلغاء الملف' : 'Clear file'}
                    onClick={() => setDropped([])}
                    className="rounded p-1.5 text-muted hover:bg-hover hover:text-fg"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {aiErr && (
                <p className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-fg">
                  {aiErr}
                </p>
              )}

              {aiAdvice && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-bg p-3.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs font-semibold text-fg">{aiAdvice.summary}</p>
                    <p className="text-xs text-muted">{aiAdvice.advice}</p>
                  </div>
                  <Btn onClick={() => pickTool(aiAdvice.recommendedToolSlug, dropped)}>
                    {isAr ? `فتح: ${aiAdvice.recommendedToolLabel}` : `Open: ${aiAdvice.recommendedToolLabel}`}
                    <ArrowRight size={14} className="rtl:rotate-180" />
                  </Btn>
                </div>
              )}

              <p className="mt-3 mb-2 text-xs font-medium text-muted">
                {isAr ? 'اختر الإجراء المطلوب على ملفك:' : 'Choose what to do with your file:'}
              </p>
              {matchedTools.length > 0 ? (
                <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-4">
                  {matchedTools.map((mt) => (
                    <button
                      key={mt.slug}
                      onClick={() => pickTool(mt.slug, dropped)}
                      className="flex items-center justify-between rounded-lg border border-line bg-bg px-3 py-2.5 text-start text-sm font-medium transition hover:border-accent hover:bg-hover"
                    >
                      <span className="truncate">{isAr ? mt.ar : mt.title}</span>
                      <ArrowRight size={14} className="shrink-0 text-accent rtl:rotate-180" />
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted">
                  {isAr
                    ? 'لم يتم العثور على أداة مطابقة لهذا الامتداد — افتح قائمة الأدوات للاطلاع على الكل.'
                    : 'No direct tool match for this extension — open the full tools list.'}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="mt-6 flex flex-wrap gap-3">
          <Btn className="h-11 px-5" onClick={() => go('pdf_studio')}>
            {isAr ? 'افتح استوديو PDF' : 'Open PDF Studio'}
          </Btn>
          <Btn v="ghost" className="h-11 px-5" onClick={() => go('all')}>
            {isAr ? 'استعرض جميع الأدوات' : 'Browse all tools'}
          </Btn>
        </div>
      </section>

      {/* Featured AI-Powered Services Bento Grid */}
      <section id="featured" className="mx-auto max-w-5xl px-5 pb-14">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-balance">
              {isAr ? 'الخدمات المميزة والمدعومة بالذكاء الاصطناعي' : 'Featured AI-Powered Services'}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {isAr
                ? 'أكثر خدمات PDF والصور بحثاً وطلباً، مع فحص وتحسين ذكي للملفات قبل التنفيذ.'
                : 'Highest-demand PDF and image workflows backed by Gemini file analysis and smart presets.'}
            </p>
          </div>
          <a
            href={routePath('tools', '', lang)}
            onClick={spaClick(() => go('all'))}
            className="text-sm font-medium text-accent hover:underline whitespace-nowrap shrink-0"
          >
            {isAr ? `عرض كل الأدوات (${tools.length})` : `Explore all ${tools.length} tools`}
          </a>
        </div>

        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {FEATURED_SERVICES.map((fs) => {
            const t = tools.find((item) => item.slug === fs.slug);
            if (!t) return null;
            return (
              <a
                key={t.slug}
                href={routePath('tools', t.slug, lang)}
                onClick={spaClick(() => pickTool(t.slug, []))}
                className={cx(
                  'group flex flex-col justify-between rounded-xl border border-line bg-surface p-5 text-start transition hover:border-accent/60 hover:bg-hover',
                  fs.bentoSpan
                )}
              >
                <div>
                  <p className="text-xs font-medium text-muted tabular-nums">
                    {fs.index} · {isAr ? fs.kickerAr : fs.kickerEn}
                  </p>
                  <h3 className="mt-2 text-lg font-semibold tracking-tight text-fg">
                    {isAr ? t.ar : t.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">
                    {isAr ? fs.aiNoteAr : fs.aiNoteEn}
                  </p>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-xs font-medium text-accent">
                  <span>{isAr ? 'ابدأ الآن' : 'Launch tool'}</span>
                  <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" />
                </div>
              </a>
            );
          })}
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

      <section className="mx-auto grid max-w-5xl gap-8 border-b border-line px-5 py-12 md:grid-cols-3">
        {(isAr
          ? [
              [`+${tools.length || 53}`, 'أداة متخصصة في PDF والصور', 'من التحويل الدقيق إلى Word وExcel حتى التوقيع والترتيب وضغط الملفات.'],
              ['0', 'ملفات محفوظة بعد الانتهاء', 'تُحذف الملفات المرفوعة والملفات المؤقتة فور إتمام التحويل أو إلغائه.'],
              ['AR / EN', 'دعم عربي وذكاء اصطناعي', 'فحص ذكي للملفات الممسوحة ضوئياً وتلخيص وترجمة مع أرقام الصفحات.'],
            ]
          : [
              [`${tools.length || 53}+`, 'Dedicated PDF & image tools', 'Convert to Word and Excel, compress, merge, sign, OCR, and enhance images.'],
              ['0', 'Retained files after jobs', 'Uploaded files and temporary artifacts are deleted immediately after completion or abort.'],
              ['AR / EN', 'Bilingual AI & full RTL', 'Smart scanned-PDF detection, page-cited summaries, and native Arabic typography.'],
            ]
        ).map(([metric, title, desc]) => (
          <div key={title} className="space-y-1.5">
            <p className="text-2xl font-semibold tracking-tight text-accent tabular-nums">{metric}</p>
            <h3 className="font-medium text-fg">{title}</h3>
            <p className="text-sm leading-relaxed text-muted">{desc}</p>
          </div>
        ))}
      </section>

      {tools.length > 0 && (
        <section className="mx-auto max-w-5xl px-5 py-14">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-xl font-semibold tracking-tight">
              {isAr ? `دليل أدوات PDFGO (${tools.length} أداة)` : `All ${tools.length} PDFGO Tools`}
            </h2>
            <a
              href={routePath('tools', '', lang)}
              onClick={spaClick(() => go('all'))}
              className="text-sm font-medium text-accent hover:underline"
            >
              {isAr ? 'عرض مساحة العمل' : 'Open workspace'}
            </a>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {tools.map((t) => (
              <a
                key={t.slug}
                href={routePath('tools', t.slug, lang)}
                onClick={spaClick(() => pickTool(t.slug, []))}
                className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium transition hover:border-accent/50 hover:bg-hover"
              >
                <span className="truncate">{isAr ? t.ar : t.title}</span>
                <ArrowRight size={13} className="shrink-0 text-muted rtl:rotate-180" />
              </a>
            ))}
          </div>
        </section>
      )}

      <section id="faq" className="mx-auto max-w-3xl px-5 pb-20">
        <h2 className="mb-4 text-2xl font-semibold tracking-tight">{isAr ? 'الأسئلة الشائعة' : 'FAQ'}</h2>
        {faq.map(([q, a]) => (
          <details key={q} className="border-b border-line py-3">
            <summary className="cursor-pointer text-sm font-medium">{q}</summary>
            <p className="mt-2 text-sm text-muted">{a}</p>
          </details>
        ))}
      </section>

      <div className="mx-auto max-w-5xl px-5 pb-10">
        <AdSection lang={lang} />
      </div>

      <footer className="border-t border-line py-8 text-center text-xs text-muted">
        © {new Date().getFullYear()} PDFGO ·{' '}
        <a href={routePath('tools', '', lang)} onClick={spaClick(() => go('all'))} className="underline">
          {isAr ? 'فتح التطبيق' : 'Open app'}
        </a>{' '}
        ·{' '}
        <a href={routePath('privacy', '', lang)} onClick={spaClick(() => openLegal('privacy'))} className="underline">
          {isAr ? 'الخصوصية' : 'Privacy'}
        </a>{' '}
        ·{' '}
        <a href={routePath('terms', '', lang)} onClick={spaClick(() => openLegal('terms'))} className="underline">
          {isAr ? 'الشروط' : 'Terms'}
        </a>{' '}
        ·{' '}
        <a href={routePath('landing', '', isAr ? 'en' : 'ar')} onClick={spaClick(() => setLang(isAr ? 'en' : 'ar'))} className="underline">
          {isAr ? 'English' : 'العربية'}
        </a>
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
              <p>تُستخدم الملفات المرفوعة لغرض تنفيذ التحويل أو التحليل المطلوب فقط. تحتفظ محركات المعالجة بملفات عمل مؤقتة على القرص أثناء الطلب وتُحذف فور انتهائه أو إلغائه.</p>
              <p>يُحفظ سجل التحويلات وإعدادات السمة واللغة محليًا في متصفحك (localStorage) فقط، ويمكنك مسحه في أي وقت من صفحة الإعدادات.</p>
            </>
          ) : (
            <>
              <p>Uploaded files are used solely to perform the conversion or analysis you request. Temporary working files created during processing are removed immediately when the request finishes or disconnects.</p>
              <p>Recent job metadata (file names, tool, and size), theme, and language preferences are stored only in your browser&apos;s localStorage and can be cleared anytime from Settings.</p>
            </>
          )
        ) : isAr ? (
          <>
            <p>استخدام هذه الخدمة متاح للأغراض القانونية والشخصية والمكتبية. يجب التأكد من امتلاك الصلاحيات اللازمة للمستندات التي تقوم برفعها ومعالجتها، ولا تقبل أدوات التحويل الملفات المشفرة دون فك تشفيرها عبر أداة فك القفل أو إدخال كلمة المرور.</p>
            <p>تُقدَّم أدوات المعالجة ضمن الحدود التقنية المعلنة ({MAX_MB} ميغابايت لكل ملف و30 ملفًا كحد أقصى للدفعة).</p>
          </>
        ) : (
          <>
            <p>You may use PDFGO for lawful personal and business document workflows. Only upload files you have the right to process. Encrypted PDFs require unlocking via the Unlock PDF tool before running other conversions.</p>
            <p>Processing is provided within documented limits (up to {MAX_MB} MB per file, up to 30 files per batch, and standard fair-use rate limits).</p>
          </>
        )}
      </div>
      <div className="mt-8">
        <AdSection lang={lang} />
      </div>
    </div>
  );
}
