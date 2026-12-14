import { useMemo, useRef, useState } from 'react';
import { UploadCloud, X, Download, RotateCcw, ChevronDown, AlertCircle, CheckCircle2, Trash2 } from 'lucide-react';
import { convert, fmt, MAX_MB, type Job, type Opts, type Tool } from './api';
import { Btn, FileIcon, cx, toast } from './ui';

type Phase = 'idle' | 'running' | 'done' | 'error';
const extOf = (n: string) => n.split('.').pop()?.toLowerCase() || '';
const IMG = ['jpg', 'png', 'webp'];

export default function Workspace({ tool, defaults, onJob }: { tool: Tool; defaults: Opts; onJob: (j: Job) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [phase, setPhase] = useState<Phase>('idle');
  const [up, setUp] = useState(0);
  const [over, setOver] = useState(false);
  const [adv, setAdv] = useState(false);
  const [opts, setOpts] = useState<Opts>({ ranges: '', ...defaults, dpi: 150, ocr_lang: 'ara+eng' });
  const [res, setRes] = useState<{ url: string; name: string; size: number } | null>(null);
  const [err, setErr] = useState('');
  const ctl = useRef<AbortController | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const set = (k: string, v: string | number) => setOpts((o) => ({ ...o, [k]: v }));

  const problems = useMemo(
    () =>
      files.map((f) =>
        !tool.ext.includes(extOf(f.name))
          ? `Unsupported format .${extOf(f.name) || '?'} — use ${tool.ext.join(', ').toUpperCase()}`
          : f.size > MAX_MB * 1024 * 1024
            ? `Exceeds ${MAX_MB} MB limit`
            : f.size === 0
              ? 'File is empty'
              : ''
      ),
    [files, tool]
  );
  const thumbs = useMemo(
    () => files.map((f) => (f.type.startsWith('image/') && f.type !== 'image/heic' ? URL.createObjectURL(f) : '')),
    [files]
  );
  const add = (list: FileList | null) => {
    if (!list?.length) return;
    let n = Array.from(list);
    if (!tool.multiple) {
      if (n.length > 1) toast('This tool accepts one file — using the first.');
      n = n.slice(0, 1);
      setFiles(n);
    } else {
      setFiles((f) => [...f, ...n].slice(0, 30));
    }
  };
  const valid = files.length >= tool.min && problems.every((p) => !p);
  const need = files.length < tool.min ? `Add at least ${tool.min} file${tool.min > 1 ? 's' : ''}` : '';

  const start = async () => {
    ctl.current = new AbortController();
    setPhase('running');
    setUp(0);
    setErr('');
    const base = {
      id: crypto.randomUUID(),
      tool: tool.title,
      slug: tool.slug,
      input: files.map((f) => f.name),
      at: Date.now(),
    };
    try {
      const { blob, name } = await convert(tool.slug, files, opts, setUp, ctl.current.signal);
      const url = URL.createObjectURL(blob);
      setRes({ url, name, size: blob.size });
      setPhase('done');
      onJob({ ...base, output: name, size: blob.size, status: 'done', url });
      toast('Processing complete');
    } catch (e) {
      const m = (e as Error).message;
      if (m === 'Cancelled') {
        setPhase('idle');
        return;
      }
      setErr(m);
      setPhase('error');
      onJob({ ...base, output: '', size: 0, status: 'error', error: m });
    }
  };
  const reset = () => {
    setFiles([]);
    setRes(null);
    setPhase('idle');
    setErr('');
  };
  const lbl = 'mb-1.5 block text-xs font-medium text-muted';
  const field = 'h-9 w-full rounded-md border border-line bg-surface px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-accent';
  const s = tool.slug;

  if (phase === 'done' && res) {
    return (
      <div className="mx-auto max-w-3xl">
        <div className="mb-5 flex items-center gap-2 text-emerald-600">
          <CheckCircle2 size={20} />
          <h2 className="text-lg font-semibold text-fg">Your file is ready</h2>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-line bg-surface p-4">
            <p className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">Original</p>
            {files.map((f, idx) => (
              <div key={f.name + idx} className="flex items-center gap-3 py-1.5">
                <FileIcon ext={extOf(f.name)} />
                <div className="min-w-0">
                  <p className="truncate text-sm">{f.name}</p>
                  <p className="text-xs text-muted">{fmt(f.size)}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="rounded-lg border border-line bg-surface p-4">
            <p className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">Output</p>
            <div className="flex items-center gap-3">
              <FileIcon ext={extOf(res.name)} />
              <div className="min-w-0">
                <p className="truncate text-sm">{res.name}</p>
                <p className="text-xs text-muted">
                  {fmt(res.size)} ·{' '}
                  {files.reduce((a, f) => a + f.size, 0) > res.size
                    ? `${Math.round(100 - (res.size / files.reduce((a, f) => a + f.size, 0)) * 100)}% smaller`
                    : tool.out.toUpperCase()}
                </p>
              </div>
            </div>
            <div className="mt-4 flex gap-2">
              <a href={res.url} download={res.name}>
                <Btn>
                  <Download size={16} />
                  Download
                </Btn>
              </a>
              <Btn v="ghost" onClick={reset}>
                <RotateCcw size={16} />
                Process another
              </Btn>
            </div>
          </div>
        </div>
        <div className="mt-4 overflow-hidden rounded-lg border border-line bg-surface">
          {tool.out === 'pdf' ? (
            <iframe title="Result preview" src={res.url} className="h-[480px] w-full" />
          ) : IMG.includes(tool.out) ? (
            <img alt="Result preview" src={res.url} className="mx-auto max-h-[480px]" />
          ) : (
            <p className="p-8 text-center text-sm text-muted">No inline preview for .{tool.out} files — download to open.</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl">
      <div
        role="button"
        tabIndex={0}
        aria-label="Upload files"
        onClick={() => phase !== 'running' && input.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          phase !== 'running' && add(e.dataTransfer.files);
        }}
        className={cx(
          'cursor-pointer rounded-lg border border-dashed px-6 text-center transition focus-visible:outline-2 focus-visible:outline-accent',
          files.length ? 'py-6' : 'py-16',
          over ? 'border-accent bg-accent/5' : 'border-line bg-surface hover:bg-hover',
          phase === 'running' && 'pointer-events-none opacity-50'
        )}
      >
        <UploadCloud className="mx-auto mb-3 text-muted" />
        <p className="font-medium">{over ? 'Drop to add' : tool.multiple ? 'Drag files here, or browse' : 'Drag a file here, or browse'}</p>
        <p className="mt-1 text-sm text-muted">
          {tool.ext.map((e) => e.toUpperCase()).join(', ')} · up to {MAX_MB} MB each{tool.multiple && ' · up to 30 files'}
        </p>
        {!files.length && (
          <span className="mt-4 inline-flex h-9 items-center rounded-md border border-line px-3.5 text-sm font-medium">Browse files</span>
        )}
        <input
          ref={input}
          type="file"
          hidden
          multiple={tool.multiple}
          accept={tool.ext.map((e) => '.' + e).join(',')}
          onChange={(e) => {
            add(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {files.length > 0 && (
        <ul className="mt-4 divide-y divide-line rounded-lg border border-line bg-surface">
          {files.map((f, i) => (
            <li key={f.name + i} className="flex items-center gap-3 px-3 py-2.5">
              {thumbs[i] ? <img src={thumbs[i]} alt="" className="size-9 rounded-md object-cover" /> : <FileIcon ext={extOf(f.name)} />}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{f.name}</p>
                {problems[i] ? (
                  <p className="flex items-center gap-1 text-xs text-red-600">
                    <AlertCircle size={12} />
                    {problems[i]}
                  </p>
                ) : (
                  <p className="text-xs text-muted">{fmt(f.size)}</p>
                )}
              </div>
              <button
                aria-label={`Remove ${f.name}`}
                disabled={phase === 'running'}
                onClick={() => setFiles(files.filter((_, j) => j !== i))}
                className="rounded p-1.5 text-muted hover:bg-hover hover:text-fg disabled:opacity-40"
              >
                <X size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 rounded-lg border border-line bg-surface p-4">
        <p className="mb-3 text-sm font-medium">
          Options <span className="font-normal text-muted">· output {tool.out.toUpperCase()}</span>
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {(s === 'pdf-split' || s === 'pdf-extract-pages') && (
            <div>
              <label className={lbl} htmlFor="r">
                Page ranges
              </label>
              <input id="r" className={field} placeholder="1,3,5-8" value={opts.ranges} onChange={(e) => set('ranges', e.target.value)} />
            </div>
          )}
          {s === 'pdf-compress' && (
            <div>
              <label className={lbl} htmlFor="c">
                Compression
              </label>
              <select id="c" className={field} value={opts.compression} onChange={(e) => set('compression', e.target.value)}>
                <option value="low">Low — best quality</option>
                <option value="medium">Medium — balanced</option>
                <option value="high">High — smallest file</option>
              </select>
            </div>
          )}
          {IMG.includes(tool.out) && (
            <div>
              <label className={lbl} htmlFor="q">
                Quality: {opts.quality}
              </label>
              <input
                id="q"
                type="range"
                min={40}
                max={100}
                className="w-full accent-[var(--accent)]"
                value={opts.quality}
                onChange={(e) => set('quality', +e.target.value)}
              />
            </div>
          )}
          {!(s === 'pdf-split' || s === 'pdf-extract-pages' || s === 'pdf-compress' || IMG.includes(tool.out)) && (
            <p className="text-sm text-muted sm:col-span-2">No options needed — defaults work for this tool.</p>
          )}
        </div>
        {((s.startsWith('pdf-to-') && IMG.includes(tool.out)) || s === 'pdf-ocr') && (
          <>
            <button onClick={() => setAdv(!adv)} aria-expanded={adv} className="mt-4 flex items-center gap-1 text-sm text-muted hover:text-fg">
              <ChevronDown size={14} className={adv ? 'rotate-180' : ''} />
              Advanced settings
            </button>
            {adv && (
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                {IMG.includes(tool.out) && (
                  <div>
                    <label className={lbl} htmlFor="d">
                      Resolution (DPI)
                    </label>
                    <select id="d" className={field} value={opts.dpi} onChange={(e) => set('dpi', +e.target.value)}>
                      {[72, 150, 200, 300].map((d) => (
                        <option key={d}>{d}</option>
                      ))}
                    </select>
                  </div>
                )}
                {s === 'pdf-ocr' && (
                  <div>
                    <label className={lbl} htmlFor="o">
                      OCR language
                    </label>
                    <select id="o" className={field} value={opts.ocr_lang} onChange={(e) => set('ocr_lang', e.target.value)}>
                      <option value="ara+eng">Arabic + English</option>
                      <option value="eng">English</option>
                      <option value="ara">Arabic</option>
                    </select>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {phase === 'error' && (
        <div role="alert" className="mt-4 rounded-lg border border-red-500/30 bg-red-500/5 p-4 text-sm">
          <p className="flex items-center gap-2 font-medium text-red-600">
            <AlertCircle size={16} />
            Processing failed
          </p>
          <p className="mt-1 text-muted">{err}</p>
        </div>
      )}

      <div className="mt-5 flex items-center gap-3">
        {phase === 'running' ? (
          <>
            <div className="flex-1">
              <div className="mb-1.5 flex justify-between text-xs text-muted">
                <span>{up < 1 ? `Uploading ${Math.round(up * 100)}%` : 'Processing on server…'}</span>
              </div>
              <div className="relative h-1.5 overflow-hidden rounded bg-hover" role="progressbar" aria-valuenow={up < 1 ? Math.round(up * 100) : undefined}>
                {up < 1 ? (
                  <div className="h-full rounded bg-accent transition-all" style={{ width: up * 100 + '%' }} />
                ) : (
                  <div className="absolute h-full w-1/3 rounded bg-accent" style={{ animation: 'slide 1.2s linear infinite' }} />
                )}
              </div>
            </div>
            <Btn v="ghost" onClick={() => ctl.current?.abort()}>
              Cancel
            </Btn>
          </>
        ) : (
          <>
            <Btn disabled={!valid} onClick={start} title={need}>
              {phase === 'error' ? 'Try again' : 'Start processing'}
            </Btn>
            {files.length > 0 && (
              <Btn v="ghost" onClick={reset}>
                <Trash2 size={16} />
                Clear all
              </Btn>
            )}
            {need && <span className="text-sm text-muted">{need}</span>}
          </>
        )}
      </div>
    </div>
  );
}
