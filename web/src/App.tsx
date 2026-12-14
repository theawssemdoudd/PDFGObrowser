import { useEffect, useMemo, useState } from 'react';
import { LayoutGrid, Files, Settings as Cog, Search, Download, Trash2, ArrowLeft, ShieldCheck, Zap, Lock, Plus, History, FileX } from 'lucide-react';
import { fetchTools, fmt, GROUPS, type Job, type Tool } from './api';
import { Btn, Empty, FileIcon, Status, Toaster, cx, toast } from './ui';
import Workspace from './Workspace';

type View = 'landing' | 'tools' | 'files' | 'settings';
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

function initialSlugFromPath(): string {
  const m = window.location.pathname.match(/^\/tools\/([^/]+)\/?$/);
  return m?.[1] || '';
}

export default function App() {
  const [initialSlug] = useState<string>(initialSlugFromPath);
  const [view, setView] = useState<View>(() => (initialSlug ? 'tools' : 'landing'));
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

  useEffect(() => {
    fetchTools().then((r) => {
      setTools(r.tools);
      setLive(r.live);
      if (initialSlug) {
        const matched = r.tools.find((item) => item.slug === initialSlug);
        if (matched) setTool(matched);
      }
    });
  }, [initialSlug]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);
  useEffect(() => {
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
  }, [lang]);
  useEffect(() => {
    if (keep) localStorage.setItem('pdfgo_jobs', JSON.stringify(jobs.map(({ url, ...j }) => j)));
    else localStorage.removeItem('pdfgo_jobs');
  }, [jobs, keep]);

  const nav = (v: View) => {
    setView(v);
    setTool(null);
    if (window.location.pathname !== '/') {
      window.history.replaceState(null, '', '/');
    }
  };
  const pickTool = (t: Tool) => {
    setTool(t);
    window.history.replaceState(null, '', `/tools/${t.slug}`);
  };
  const tn = (t: Tool) => (lang === 'ar' ? t.ar : t.title);
  const onJob = (j: Job) => setJobs((x) => [j, ...x].slice(0, 200));

  if (view === 'landing') return <><Landing tools={tools} go={() => nav('tools')} /><Toaster /></>;
  const items = [
    ['tools', 'Tools', LayoutGrid],
    ['files', 'Files', Files],
    ['settings', 'Settings', Cog],
  ] as const;
  return (
    <div className="min-h-screen md:flex">
      <aside className="border-b border-line bg-surface md:sticky md:top-0 md:h-screen md:w-56 md:shrink-0 md:border-b-0 md:border-e">
        <div className="flex items-center justify-between px-4 py-3 md:block md:py-5">
          <button onClick={() => setView('landing')} className="text-base font-semibold tracking-tight">
            PDF<span className="text-accent">GO</span>
          </button>
          <nav aria-label="Main" className="flex gap-1 md:mt-6 md:flex-col">
            {items.map(([k, l, I]) => (
              <button
                key={k}
                onClick={() => nav(k)}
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
            Backend not reachable — showing a sample tool list. Start the server (<code>npm run dev</code> in the repo root) to process files.
          </p>
        )}
        {view === 'tools' &&
          (tool ? (
            <>
              <button
                onClick={() => {
                  setTool(null);
                  if (window.location.pathname !== '/') window.history.replaceState(null, '', '/');
                }}
                className="mb-3 flex items-center gap-1 text-sm text-muted hover:text-fg"
              >
                <ArrowLeft size={14} className="rtl:rotate-180" />
                All tools
              </button>
              <h1 className="mb-1 text-xl font-semibold">{tn(tool)}</h1>
              <p className="mb-6 text-sm text-muted">{lang === 'ar' && tool.ar_subtitle ? tool.ar_subtitle : tool.subtitle}</p>
              <Workspace key={tool.slug} tool={tool} defaults={defs} onJob={onJob} />
            </>
          ) : (
            <ToolsHome tools={tools} jobs={jobs} tn={tn} lang={lang} pick={pickTool} name={name} go={() => nav('files')} />
          ))}
        {view === 'files' && <FilesView jobs={jobs} setJobs={setJobs} go={() => nav('tools')} />}
        {view === 'settings' && (
          <SettingsView
            {...{ theme, setTheme, lang, setLang, name, setName, keep, setKeep, defs, setDefs }}
            clear={() => {
              setJobs([]);
              toast('History cleared');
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
  const [q, setQ] = useState('');
  const [g, setG] = useState('all');
  const list = tools.filter(
    (t) =>
      (g === 'all' || t.group === g) &&
      (t.title + t.ar + t.subtitle + (t.ar_subtitle || '') + t.ext.join(' ')).toLowerCase().includes(q.toLowerCase())
  );
  const done = jobs.filter((j) => j.status === 'done');
  const today = done.filter((j) => Date.now() - j.at < 864e5).length;
  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-xl font-semibold">Welcome, {name}</h1>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['Today', today],
          ['All time', done.length],
          ['Failed', jobs.length - done.length],
          ['Data processed', fmt(done.reduce((a, j) => a + j.size, 0))],
        ].map(([l, v]) => (
          <div key={l as string} className="rounded-lg border border-line bg-surface p-3.5">
            <p className="text-xs text-muted">{l}</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">{v}</p>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted">Files are processed in memory and are not stored on the server. Stats are kept in this browser.</p>
      <div className="mt-8 flex flex-wrap items-center gap-3">
        <div className="relative min-w-52 flex-1">
          <Search size={15} className="absolute start-3 top-2.5 text-muted" />
          <input
            aria-label="Search tools"
            placeholder="Search tools or formats…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="h-9 w-full rounded-md border border-line bg-surface ps-9 pe-3 text-sm focus-visible:outline-2 focus-visible:outline-accent"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {[['all', 'All'], ...Object.entries(GROUPS)].map(([k, l]) => (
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
              <span className="block text-xs text-muted">{lang === 'ar' && t.ar_subtitle ? t.ar_subtitle : t.subtitle}</span>
            </span>
          </button>
        ))}
      </div>
      {!list.length && (
        <div className="mt-4">
          <Empty icon={FileX} title="No matching tools" text="Try a different name or format, e.g. “docx”." />
        </div>
      )}
      <div className="mt-10 mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <History size={15} />
          Recent
        </h2>
        <button onClick={go} className="text-sm text-accent">
          View all
        </button>
      </div>
      {jobs.length ? <JobList jobs={jobs.slice(0, 5)} /> : <Empty icon={History} title="Nothing processed yet" text="Pick a tool above to get started." />}
    </div>
  );
}

function JobList({ jobs, sel, toggle, del }: { jobs: Job[]; sel?: Set<string>; toggle?: (id: string) => void; del?: (id: string) => void }) {
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
      {jobs.map((j) => (
        <li key={j.id} className="flex items-center gap-3 px-3 py-2.5">
          {toggle && (
            <input
              type="checkbox"
              aria-label={`Select ${j.output || j.input[0]}`}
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
            <a aria-label="Download" href={j.url} download={j.output} className="rounded p-1.5 text-muted hover:bg-hover hover:text-fg">
              <Download size={16} />
            </a>
          ) : (
            j.status === 'done' && (
              <span className="hidden text-xs text-muted sm:inline" title="Downloads are only available during the session in which the file was created">
                Expired
              </span>
            )
          )}
          {del && (
            <button aria-label="Delete" onClick={() => del(j.id)} className="rounded p-1.5 text-muted hover:bg-red-500/10 hover:text-red-600">
              <Trash2 size={16} />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function FilesView({ jobs, setJobs, go }: { jobs: Job[]; setJobs: (f: (j: Job[]) => Job[]) => void; go: () => void }) {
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
      <h1 className="mb-5 text-xl font-semibold">Files</h1>
      <div className="mb-4 flex flex-wrap gap-2">
        <input aria-label="Search files" placeholder="Search files…" value={q} onChange={(e) => setQ(e.target.value)} className={cx(field, 'min-w-48 flex-1')} />
        <select aria-label="Filter by status" value={st} onChange={(e) => setSt(e.target.value)} className={field}>
          <option value="all">All statuses</option>
          <option value="done">Done</option>
          <option value="error">Failed</option>
        </select>
        <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)} className={field}>
          <option value="new">Newest</option>
          <option value="old">Oldest</option>
          <option value="size">Largest</option>
        </select>
      </div>
      {sel.size > 0 && (
        <div className="mb-3 flex items-center gap-2 rounded-md bg-hover px-3 py-2 text-sm">
          <span className="flex-1">{sel.size} selected</span>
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
            Download
          </Btn>
          <Btn v="danger" onClick={() => del([...sel])}>
            <Trash2 size={15} />
            Delete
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
            Select all ({list.length})
          </label>
          <JobList
            jobs={list}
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
        <Empty icon={FileX} title={jobs.length ? 'No files match' : 'No files yet'} text={jobs.length ? 'Adjust your search or filters.' : 'Processed files appear here.'} />
      )}
      {!jobs.length && (
        <div className="mt-4 text-center">
          <Btn onClick={go}>
            <Plus size={16} />
            Process a file
          </Btn>
        </div>
      )}
    </div>
  );
}

function SettingsView(p: {
  theme: string;
  setTheme: (t: 'light' | 'dark') => void;
  lang: string;
  setLang: (l: 'en' | 'ar') => void;
  name: string;
  setName: (n: string) => void;
  keep: boolean;
  setKeep: (k: boolean) => void;
  defs: { compression: string; quality: number };
  setDefs: (d: { compression: string; quality: number }) => void;
  clear: () => void;
}) {
  const sec = 'rounded-lg border border-line bg-surface p-4';
  const field = 'h-9 w-full rounded-md border border-line bg-transparent px-2.5 text-sm';
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-xl font-semibold">Settings</h1>
      <section className={sec}>
        <h2 className="mb-3 text-sm font-medium">Profile</h2>
        <label className="mb-1.5 block text-xs text-muted" htmlFor="n">
          Display name
        </label>
        <input id="n" className={field} value={p.name} onChange={(e) => p.setName(e.target.value)} />
      </section>
      <section className={sec}>
        <h2 className="mb-3 text-sm font-medium">Appearance &amp; language</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs text-muted" htmlFor="t">
              Theme
            </label>
            <select id="t" className={field} value={p.theme} onChange={(e) => p.setTheme(e.target.value as 'light' | 'dark')}>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-muted" htmlFor="l">
              Language (tool names, text direction)
            </label>
            <select id="l" className={field} value={p.lang} onChange={(e) => p.setLang(e.target.value as 'en' | 'ar')}>
              <option value="en">English</option>
              <option value="ar">العربية</option>
            </select>
          </div>
        </div>
      </section>
      <section className={sec}>
        <h2 className="mb-3 text-sm font-medium">Processing defaults</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs text-muted" htmlFor="c">
              PDF compression
            </label>
            <select id="c" className={field} value={p.defs.compression} onChange={(e) => p.setDefs({ ...p.defs, compression: e.target.value })}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-muted" htmlFor="q">
              Image quality: {p.defs.quality}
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
        <h2 className="mb-3 text-sm font-medium">Privacy &amp; account</h2>
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>
            Keep processing history in this browser
            <span className="block text-xs text-muted">File names and sizes only. File contents are never saved.</span>
          </span>
          <input type="checkbox" role="switch" className="size-4 accent-[var(--accent)]" checked={p.keep} onChange={(e) => p.setKeep(e.target.checked)} />
        </label>
        <div className="mt-4 flex items-center justify-between border-t border-line pt-4 text-sm">
          <span>
            Clear history
            <span className="block text-xs text-muted">Remove locally saved conversion logs and stats.</span>
          </span>
          <Btn v="danger" onClick={p.clear}>
            <Trash2 size={15} />
            Clear
          </Btn>
        </div>
      </section>
    </div>
  );
}

function Landing({ tools, go }: { tools: Tool[]; go: () => void }) {
  const faq = [
    ['Are my files stored?', 'Files are processed in server memory and returned to you; the server keeps no copy.'],
    ['What is the size limit?', 'Up to 100 MB per file and 30 files per job by default (configurable by the host).'],
    ['Which formats work?', 'PDF, Word, Excel, PowerPoint, images (JPG, PNG, WEBP, HEIC, SVG), text, HTML, Markdown and more.'],
  ];
  const exts = ['PDF', 'DOCX', 'XLSX', 'PPTX', 'JPG', 'PNG', 'WEBP', 'HEIC', 'SVG', 'CSV', 'HTML', 'EPUB'];
  return (
    <div>
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4">
        <span className="font-semibold tracking-tight">
          PDF<span className="text-accent">GO</span>
        </span>
        <Btn v="ghost" onClick={go}>
          Open app
        </Btn>
      </header>
      <section className="mx-auto max-w-5xl px-5 pb-16 pt-16 md:pt-24">
        <h1 className="max-w-2xl text-4xl font-semibold leading-tight tracking-tight md:text-5xl">Every document task, one quiet workspace.</h1>
        <p className="mt-5 max-w-xl text-lg text-muted">
          Merge, compress, split and convert {tools.length || 40}+ file types. Drop a file, pick a tool, download the result.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Btn className="h-11 px-5" onClick={go}>
            Start processing
          </Btn>
          <a href="#tools">
            <Btn v="ghost" className="h-11 px-5">
              Explore tools
            </Btn>
          </a>
        </div>
        <div aria-hidden className="mt-14 rounded-xl border border-line bg-surface p-4 shadow-sm">
          <div className="rounded-lg border border-dashed border-line py-8 text-center text-sm text-muted">Drop files to compress</div>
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
          <p className="mb-4 text-sm font-medium">Supported formats</p>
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
        {[
          [Zap, 'Fast by default', 'One screen from upload to download — no accounts, no queues.'],
          [Lock, 'Private by design', 'Files are processed in memory and never stored on the server.'],
          [ShieldCheck, 'Predictable', 'Clear limits, validation before upload, and readable errors.'],
        ].map(([I, t, d]) => {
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
        <h2 className="mb-6 text-2xl font-semibold tracking-tight">Pricing</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {[
            ['Free', 'Core tools, 100 MB per file.'],
            ['Pro', 'Sample tier — higher limits and batch jobs. Pricing to be defined.'],
          ].map(([t, d]) => (
            <div key={t} className="rounded-lg border border-line bg-surface p-5">
              <h3 className="font-medium">{t}</h3>
              <p className="mt-1 text-sm text-muted">{d}</p>
            </div>
          ))}
        </div>
      </section>
      <section className="mx-auto max-w-3xl px-5 pb-20">
        <h2 className="mb-4 text-2xl font-semibold tracking-tight">FAQ</h2>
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
          Open app
        </button>
      </footer>
    </div>
  );
}
