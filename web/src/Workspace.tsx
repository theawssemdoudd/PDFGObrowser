import { useEffect, useMemo, useRef, useState } from 'react';
import {
  UploadCloud,
  X,
  Download,
  RotateCcw,
  ChevronDown,
  AlertCircle,
  CheckCircle2,
  Trash2,
  ArrowUp,
  ArrowDown,
  Info,
} from 'lucide-react';
import { convert, fmt, MAX_MB, type Job, type Opts, type Tool } from './api';
import { Btn, FileIcon, cx, toast } from './ui';

type Phase = 'idle' | 'running' | 'done' | 'error';
const extOf = (n: string) => n.split('.').pop()?.toLowerCase() || '';
const IMG = ['jpg', 'jpeg', 'png', 'webp'];

export default function Workspace({
  tool,
  defaults,
  lang,
  onJob,
}: {
  tool: Tool;
  defaults: Opts;
  lang: 'en' | 'ar';
  onJob: (j: Job) => void;
}) {
  const isAr = lang === 'ar';
  const [files, setFiles] = useState<File[]>([]);
  const [phase, setPhase] = useState<Phase>('idle');
  const [up, setUp] = useState(0);
  const [over, setOver] = useState(false);
  const [adv, setAdv] = useState(false);
  const [opts, setOpts] = useState<Opts>({ ranges: '', ...defaults, dpi: 150, ocr_lang: 'ara+eng' });
  const [res, setRes] = useState<{ url: string; name: string; size: number; note?: string } | null>(null);
  const [err, setErr] = useState('');
  const ctl = useRef<AbortController | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const set = (k: string, v: string | number) => setOpts((o) => ({ ...o, [k]: v }));

  const problems = useMemo(
    () =>
      files.map((f) => {
        const e = extOf(f.name);
        const allowed = tool.ext.includes(e) || (tool.slug === 'images-to-pdf' && (e === 'tif' || e === 'tiff'));
        if (!allowed) {
          return isAr
            ? `صيغة غير مدعومة .${e || '?'} — استخدم ${tool.ext.join(', ').toUpperCase()}`
            : `Unsupported format .${e || '?'} — use ${tool.ext.join(', ').toUpperCase()}`;
        }
        if (f.size > MAX_MB * 1024 * 1024) {
          return isAr ? `يتجاوز حد ${MAX_MB} ميغابايت` : `Exceeds ${MAX_MB} MB limit`;
        }
        if (f.size === 0) {
          return isAr ? 'الملف فارغ' : 'File is empty';
        }
        return '';
      }),
    [files, tool, isAr]
  );

  const thumbs = useMemo(
    () => files.map((f) => (f.type.startsWith('image/') && f.type !== 'image/heic' ? URL.createObjectURL(f) : '')),
    [files]
  );

  useEffect(() => {
    return () => {
      thumbs.forEach((u) => {
        if (u) URL.revokeObjectURL(u);
      });
    };
  }, [thumbs]);

  useEffect(() => {
    return () => {
      if (res?.url) URL.revokeObjectURL(res.url);
    };
  }, [res?.url]);

  const add = (list: FileList | null) => {
    if (!list?.length) return;
    let n = Array.from(list);
    if (!tool.multiple) {
      if (n.length > 1) {
        toast(isAr ? 'تقبل هذه الأداة ملفًا واحدًا فقط — تم اختيار الأول.' : 'This tool accepts one file — using the first.');
      }
      n = n.slice(0, 1);
      setFiles(n);
    } else {
      setFiles((f) => [...f, ...n].slice(0, 30));
    }
  };

  const move = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= files.length) return;
    setFiles((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const valid = files.length >= tool.min && problems.every((p) => !p);
  const need =
    files.length < tool.min
      ? isAr
        ? `أضف ${tool.min} ملفات على الأقل`
        : `Add at least ${tool.min} file${tool.min > 1 ? 's' : ''}`
      : '';

  const start = async () => {
    ctl.current = new AbortController();
    setPhase('running');
    setUp(0);
    setErr('');
    const base = {
      id: crypto.randomUUID(),
      tool: isAr ? tool.ar : tool.title,
      slug: tool.slug,
      input: files.map((f) => f.name),
      at: Date.now(),
    };
    try {
      const { blob, name, note } = await convert(tool.slug, files, opts, setUp, ctl.current.signal);
      const url = URL.createObjectURL(blob);
      setRes({ url, name, size: blob.size, note });
      setPhase('done');
      onJob({ ...base, output: name, size: blob.size, status: 'done', url });
      toast(isAr ? 'اكتملت المعالجة بنجاح' : 'Processing complete');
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
    if (res?.url) URL.revokeObjectURL(res.url);
    setFiles([]);
    setRes(null);
    setPhase('idle');
    setErr('');
  };

  const lbl = 'mb-1.5 block text-xs font-medium text-muted';
  const field = 'h-9 w-full rounded-md border border-line bg-surface px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-accent';
  const s = tool.slug;

  if (phase === 'done' && res) {
    const outExt = extOf(res.name);
    const totalInputSize = files.reduce((a, f) => a + f.size, 0);
    const ratioSaved = totalInputSize > res.size ? Math.round(100 - (res.size / totalInputSize) * 100) : 0;

    return (
      <div className="mx-auto max-w-3xl">
        <div className="mb-5 flex items-center gap-2 text-emerald-600">
          <CheckCircle2 size={20} />
          <h2 className="text-lg font-semibold text-fg">{isAr ? 'ملفك جاهز للتحميل' : 'Your file is ready'}</h2>
        </div>
        {res.note && (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-line bg-surface px-3.5 py-2.5 text-sm text-muted">
            <Info size={16} className="shrink-0 text-accent" />
            <span>{res.note}</span>
          </div>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-line bg-surface p-4">
            <p className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">{isAr ? 'الأصل' : 'Original'}</p>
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
            <p className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">{isAr ? 'الناتج' : 'Output'}</p>
            <div className="flex items-center gap-3">
              <FileIcon ext={outExt} />
              <div className="min-w-0">
                <p className="truncate text-sm">{res.name}</p>
                <p className="text-xs text-muted">
                  {fmt(res.size)} ·{' '}
                  {ratioSaved > 0
                    ? isAr
                      ? `أصغر بنسبة ${ratioSaved}%`
                      : `${ratioSaved}% smaller`
                    : outExt.toUpperCase()}
                </p>
              </div>
            </div>
            <div className="mt-4 flex gap-2">
              <a href={res.url} download={res.name}>
                <Btn>
                  <Download size={16} />
                  {isAr ? 'تحميل' : 'Download'}
                </Btn>
              </a>
              <Btn v="ghost" onClick={reset}>
                <RotateCcw size={16} />
                {isAr ? 'معالجة ملف آخر' : 'Process another'}
              </Btn>
            </div>
          </div>
        </div>
        <div className="mt-4 overflow-hidden rounded-lg border border-line bg-surface">
          {outExt === 'pdf' ? (
            <iframe title={isAr ? 'معاينة النتيجة' : 'Result preview'} src={res.url} className="h-[480px] w-full" />
          ) : IMG.includes(outExt) ? (
            <img alt={isAr ? 'معاينة النتيجة' : 'Result preview'} src={res.url} className="mx-auto max-h-[480px]" />
          ) : (
            <p className="p-8 text-center text-sm text-muted">
              {isAr
                ? `لا تتوفر معاينة مباشرة لصيغة .${outExt} — قم بالتحميل لفتح الملف.`
                : `No inline preview for .${outExt} files — download to open.`}
            </p>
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
        aria-label={isAr ? 'رفع الملفات' : 'Upload files'}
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
        <p className="font-medium">
          {over
            ? isAr
              ? 'أفلت الملفات للإضافة'
              : 'Drop to add'
            : tool.multiple
              ? isAr
                ? 'اسحب الملفات هنا أو استعرض جهازك'
                : 'Drag files here, or browse'
              : isAr
                ? 'اسحب ملفًا هنا أو استعرض جهازك'
                : 'Drag a file here, or browse'}
        </p>
        <p className="mt-1 text-sm text-muted">
          {tool.ext.map((e) => e.toUpperCase()).join(', ')} · {isAr ? `حتى ${MAX_MB} ميغابايت لكل ملف` : `up to ${MAX_MB} MB each`}
          {tool.multiple && (isAr ? ' · حتى 30 ملفًا' : ' · up to 30 files')}
        </p>
        {!files.length && (
          <span className="mt-4 inline-flex h-9 items-center rounded-md border border-line px-3.5 text-sm font-medium">
            {isAr ? 'اختيار الملفات' : 'Browse files'}
          </span>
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
              {tool.multiple && files.length > 1 && (
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={isAr ? `تحريك ${f.name} للأعلى` : `Move ${f.name} up`}
                    disabled={phase === 'running' || i === 0}
                    onClick={() => move(i, -1)}
                    className="rounded p-1.5 text-muted hover:bg-hover hover:text-fg disabled:opacity-30"
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    type="button"
                    aria-label={isAr ? `تحريك ${f.name} للأسفل` : `Move ${f.name} down`}
                    disabled={phase === 'running' || i === files.length - 1}
                    onClick={() => move(i, 1)}
                    className="rounded p-1.5 text-muted hover:bg-hover hover:text-fg disabled:opacity-30"
                  >
                    <ArrowDown size={15} />
                  </button>
                </div>
              )}
              <button
                type="button"
                aria-label={isAr ? `إزالة ${f.name}` : `Remove ${f.name}`}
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
          {isAr ? 'الإعدادات' : 'Options'} <span className="font-normal text-muted">· {isAr ? 'المخرج' : 'output'} {tool.out.toUpperCase()}</span>
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {(s === 'pdf-split' || s === 'pdf-extract-pages') && (
            <div>
              <label className={lbl} htmlFor="r">
                {isAr ? 'نطاق الصفحات' : 'Page ranges'}
              </label>
              <input id="r" className={field} placeholder="1,3,5-8" value={opts.ranges} onChange={(e) => set('ranges', e.target.value)} />
            </div>
          )}
          {s === 'pdf-compress' && (
            <div>
              <label className={lbl} htmlFor="c">
                {isAr ? 'مستوى الضغط' : 'Compression'}
              </label>
              <select id="c" className={field} value={opts.compression} onChange={(e) => set('compression', e.target.value)}>
                <option value="low">{isAr ? 'منخفض — أفضل جودة' : 'Low — best quality'}</option>
                <option value="medium">{isAr ? 'متوسط — متوازن' : 'Medium — balanced'}</option>
                <option value="high">{isAr ? 'عالي — أصغر حجم' : 'High — smallest file'}</option>
              </select>
            </div>
          )}
          {IMG.includes(tool.out) && (
            <div>
              <label className={lbl} htmlFor="q">
                {isAr ? `الجودة: ${opts.quality}` : `Quality: ${opts.quality}`}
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
            <p className="text-sm text-muted sm:col-span-2">
              {isAr ? 'لا توجد إعدادات إضافية مطلوبة — الإعدادات الافتراضية مناسبة لهذه الأداة.' : 'No options needed — defaults work for this tool.'}
            </p>
          )}
        </div>
        {((s.startsWith('pdf-to-') && IMG.includes(tool.out)) || s === 'pdf-ocr') && (
          <>
            <button type="button" onClick={() => setAdv(!adv)} aria-expanded={adv} className="mt-4 flex items-center gap-1 text-sm text-muted hover:text-fg">
              <ChevronDown size={14} className={adv ? 'rotate-180' : ''} />
              {isAr ? 'إعدادات متقدمة' : 'Advanced settings'}
            </button>
            {adv && (
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                {IMG.includes(tool.out) && (
                  <div>
                    <label className={lbl} htmlFor="d">
                      {isAr ? 'الدقة (DPI)' : 'Resolution (DPI)'}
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
                      {isAr ? 'لغة التعرف الضوئي' : 'OCR language'}
                    </label>
                    <select id="o" className={field} value={opts.ocr_lang} onChange={(e) => set('ocr_lang', e.target.value)}>
                      <option value="ara+eng">{isAr ? 'العربية + الإنجليزية' : 'Arabic + English'}</option>
                      <option value="eng">{isAr ? 'الإنجليزية' : 'English'}</option>
                      <option value="ara">{isAr ? 'العربية' : 'Arabic'}</option>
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
            {isAr ? 'فشلت المعالجة' : 'Processing failed'}
          </p>
          <p className="mt-1 text-muted">{err}</p>
        </div>
      )}

      <div className="mt-5 flex items-center gap-3">
        {phase === 'running' ? (
          <>
            <div className="flex-1">
              <div className="mb-1.5 flex justify-between text-xs text-muted">
                <span>
                  {up < 1
                    ? isAr
                      ? `جارٍ الرفع ${Math.round(up * 100)}%`
                      : `Uploading ${Math.round(up * 100)}%`
                    : isAr
                      ? 'جارٍ المعالجة على الخادم...'
                      : 'Processing on server…'}
                </span>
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
              {isAr ? 'إلغاء' : 'Cancel'}
            </Btn>
          </>
        ) : (
          <>
            <Btn disabled={!valid} onClick={start} title={need}>
              {phase === 'error' ? (isAr ? 'إعادة المحاولة' : 'Try again') : isAr ? 'بدء المعالجة' : 'Start processing'}
            </Btn>
            {files.length > 0 && (
              <Btn v="ghost" onClick={reset}>
                <Trash2 size={16} />
                {isAr ? 'مسح الكل' : 'Clear all'}
              </Btn>
            )}
            {need && <span className="text-sm text-muted">{need}</span>}
          </>
        )}
      </div>
    </div>
  );
}
