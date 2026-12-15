import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Eye,
  EyeOff,
  Loader2,
  Sparkles,
  ArrowRight,
} from 'lucide-react';
import { adviseFilesWithAi, convert, fmt, MAX_MB, type AiToolAdvisorResult, type Job, type Opts, type Tool } from './api';
import { FEATURED_SLUGS } from './featured';
import ImageStudio from './ImageStudio';
import { AiPdfPanel, PdfOrganizeEditor, PdfSignAnnotateEditor, renderPdfThumbs } from './PdfStudio';
import { Btn, FileIcon, cx, toast } from './ui';

type Phase = 'idle' | 'running' | 'done' | 'error';
const extOf = (n: string) => n.split('.').pop()?.toLowerCase() || '';
const IMG = ['jpg', 'jpeg', 'png', 'webp'];
const IMAGE_CONVERTER_SLUGS = new Set([
  'image-converter',
  'image-enhance-edit',
  'png-to-jpg',
  'webp-to-jpg',
  'heic-to-jpg',
  'jpg-to-png',
  'heic-to-png',
  'jpg-to-webp',
  'svg-to-png',
  'svg-to-jpg',
]);

export default function Workspace({
  tool,
  defaults,
  initialFiles,
  lang,
  onJob,
  onOpenTool,
}: {
  tool: Tool;
  defaults: Opts;
  initialFiles?: File[];
  lang: 'en' | 'ar';
  onJob: (j: Job) => void;
  onOpenTool?: (slug: string, seedFiles?: File[]) => void;
}) {
  const isAr = lang === 'ar';
  const [files, setFiles] = useState<File[]>(() => initialFiles || []);
  const [phase, setPhase] = useState<Phase>('idle');
  const [up, setUp] = useState(0);
  const [over, setOver] = useState(false);
  const [adv, setAdv] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const [pdfMeta, setPdfMeta] = useState<Record<string, { pages: number; thumb: string }>>({});
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<AiToolAdvisorResult | null>(null);
  const [aiErr, setAiErr] = useState('');

  const defaultTargetFmt = useMemo(() => {
    if (tool.slug.endsWith('-to-jpg')) return 'jpg';
    if (tool.slug.endsWith('-to-webp')) return 'webp';
    return 'png';
  }, [tool.slug]);

  const [opts, setOpts] = useState<Opts>(() => {
    let saved: Partial<Opts> = {};
    try {
      saved = JSON.parse(localStorage.getItem(`pdfgo_opts_${tool.slug}`) || '{}') as Partial<Opts>;
    } catch {
      saved = {};
    }
    return {
      ranges: '',
      ...defaults,
      dpi: 150,
      ocr_lang: 'ara+eng',
      watermark_text: isAr ? 'سري — PDFGO' : 'CONFIDENTIAL',
      watermark_opacity: 0.25,
      watermark_position: 'diagonal',
      page_number_pos: 'bottom-center',
      page_number_format: 'n_of_total',
      page_number_start: 1,
      password: '',
      target_format: defaultTargetFmt,
      ...saved,
      page_order: '',
      annotations: '',
      image_edits: '',
    };
  });

  const [res, setRes] = useState<{ url: string; name: string; size: number; note?: string } | null>(null);
  const [err, setErr] = useState('');
  const ctl = useRef<AbortController | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const renderedKeysRef = useRef<Set<string>>(new Set());

  const set = useCallback(
    (k: keyof Opts, v: string | number) => {
      setOpts((o) => {
        const next = { ...o, [k]: v };
        if (k !== 'password' && k !== 'page_order' && k !== 'annotations' && k !== 'image_edits') {
          try {
            const { password: _p, page_order: _po, annotations: _an, image_edits: _ie, ...persistable } = next;
            localStorage.setItem(`pdfgo_opts_${tool.slug}`, JSON.stringify(persistable));
          } catch {
            // ignore storage errors
          }
        }
        return next;
      });
    },
    [tool.slug]
  );

  const setPageOrder = useCallback((val: string) => set('page_order', val), [set]);
  const setAnnotations = useCallback((val: string) => set('annotations', val), [set]);
  const setImageEdits = useCallback((val: string) => set('image_edits', val), [set]);

  useEffect(() => {
    if (initialFiles && initialFiles.length > 0) {
      setFiles(tool.multiple ? initialFiles.slice(0, 30) : initialFiles.slice(0, 1));
    }
  }, [initialFiles, tool.multiple]);

  useEffect(() => {
    setAiResult(null);
    setAiErr('');
  }, [files, tool.slug]);

  const runAiInspect = async () => {
    if (!files.length || aiBusy) return;
    setAiBusy(true);
    setAiErr('');
    try {
      const advice = await adviseFilesWithAi({
        files,
        toolSlug: tool.slug,
        uiLang: lang,
      });
      setAiResult(advice);
      const p = advice.suggestedPreset;
      if (p.compression) set('compression', p.compression);
      if (p.ocr_lang) set('ocr_lang', p.ocr_lang);
      if (p.dpi) set('dpi', p.dpi);
      if (p.quality) set('quality', p.quality);
      if (p.target_format) set('target_format', p.target_format);
      if (p.watermark_text && tool.slug === 'pdf-watermark') set('watermark_text', p.watermark_text);
      toast(isAr ? 'تم فحص الملف وضبط الإعدادات المقترحة' : 'AI inspected your file and applied optimal presets');
    } catch (err) {
      setAiErr(err instanceof Error ? err.message : isAr ? 'تعذر الفحص الذكي.' : 'AI inspection failed.');
    } finally {
      setAiBusy(false);
    }
  };

  // Render first-page thumbnail & page count for uploaded PDFs (except organize/sign which have dedicated full previews)
  useEffect(() => {
    if (tool.slug === 'pdf-organize' || tool.slug === 'pdf-sign' || tool.slug === 'ai-pdf-assistant') return;
    let dead = false;
    files.forEach((f) => {
      if (extOf(f.name) !== 'pdf') return;
      const key = `${f.name}:${f.size}:${f.lastModified}`;
      if (renderedKeysRef.current.has(key)) return;
      renderedKeysRef.current.add(key);
      renderPdfThumbs(f, 0.25, 1, () => dead)
        .then(({ thumbs, totalPages }) => {
          if (dead) {
            renderedKeysRef.current.delete(key);
            return;
          }
          setPdfMeta((prev) => ({
            ...prev,
            [key]: { pages: totalPages, thumb: thumbs[0] || '' },
          }));
        })
        .catch(() => {
          // ignore preview errors; server validation handles corrupt/encrypted PDFs cleanly
        });
    });
    return () => {
      dead = true;
    };
  }, [files, tool.slug]);

  const problems = useMemo(
    () =>
      files.map((f) => {
        const e = extOf(f.name);
        const allowed =
          tool.ext.includes(e) ||
          ((tool.slug === 'images-to-pdf' || tool.slug === 'image-converter') && (e === 'tif' || e === 'tiff'));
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

  if (tool.slug === 'ai-pdf-assistant') {
    return <AiPdfPanel initialFile={files[0] || null} lang={lang} onJob={onJob} />;
  }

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

  const extraMissing = (() => {
    if (tool.slug === 'pdf-protect' && (!opts.password || opts.password.length < 4)) {
      return isAr ? 'أدخل كلمة مرور من 4 أحرف على الأقل' : 'Enter a password (min 4 characters)';
    }
    if (tool.slug === 'pdf-unlock' && !opts.password) {
      return isAr ? 'أدخل كلمة مرور الملف لفك القفل' : 'Enter the PDF password to unlock';
    }
    if (tool.slug === 'pdf-watermark' && !opts.watermark_text?.trim()) {
      return isAr ? 'أدخل نص العلامة المائية' : 'Enter watermark text';
    }
    if (tool.slug === 'pdf-sign' && files.length > 0 && !opts.annotations) {
      return isAr ? 'أضف توقيعاً أو نصاً أو تظليلاً على الصفحة' : 'Place at least one signature, text note, or highlight';
    }
    return '';
  })();

  const valid = files.length >= tool.min && problems.every((p) => !p) && !extraMissing;
  const need =
    files.length < tool.min
      ? isAr
        ? `أضف ${tool.min} ملفات على الأقل`
        : `Add at least ${tool.min} file${tool.min > 1 ? 's' : ''}`
      : extraMissing;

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
  const isImageConverter = IMAGE_CONVERTER_SLUGS.has(s);
  const effectiveImgOut = isImageConverter ? String(opts.target_format || tool.out) : tool.out;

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
            <p className="mb-3 text-xs font-medium text-muted">{isAr ? 'الأصل' : 'Original'}</p>
            {files.map((f, idx) => (
              <div key={f.name + idx} className="flex items-center gap-3 py-1.5">
                <FileIcon ext={extOf(f.name)} />
                <div className="min-w-0">
                  <p className="truncate text-sm">{f.name}</p>
                  <p className="text-xs text-muted tabular-nums">{fmt(f.size)}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="rounded-lg border border-line bg-surface p-4">
            <p className="mb-3 text-xs font-medium text-muted">{isAr ? 'الناتج' : 'Output'}</p>
            <div className="flex items-center gap-3">
              <FileIcon ext={outExt} />
              <div className="min-w-0">
                <p className="truncate text-sm">{res.name}</p>
                <p className="text-xs text-muted tabular-nums">
                  {fmt(res.size)} ·{' '}
                  {ratioSaved > 0
                    ? isAr
                      ? `أصغر بنسبة ${ratioSaved}%`
                      : `${ratioSaved}% smaller`
                    : outExt.toUpperCase()}
                </p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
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
          ) : outExt === 'html' ? (
            <iframe title={isAr ? 'معاينة التقرير' : 'Report preview'} src={res.url} sandbox="" className="h-[480px] w-full bg-white" />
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
          files.length ? 'py-6' : 'py-14',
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
          {files.map((f, i) => {
            const pKey = `${f.name}:${f.size}:${f.lastModified}`;
            const meta = pdfMeta[pKey];
            return (
              <li key={f.name + i} className="flex items-center gap-3 px-3 py-2.5">
                {thumbs[i] ? (
                  <img src={thumbs[i]} alt="" className="size-10 rounded-md object-cover border border-line" />
                ) : meta?.thumb ? (
                  <img src={meta.thumb} alt="" className="h-10 w-8 rounded border border-line bg-white object-contain" />
                ) : (
                  <FileIcon ext={extOf(f.name)} />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{f.name}</p>
                  {problems[i] ? (
                    <p className="flex items-center gap-1 text-xs text-red-600">
                      <AlertCircle size={12} />
                      {problems[i]}
                    </p>
                  ) : (
                    <p className="text-xs text-muted tabular-nums">
                      {fmt(f.size)}
                      {meta?.pages ? ` · ${meta.pages} ${isAr ? 'صفحة' : meta.pages === 1 ? 'page' : 'pages'}` : ''}
                    </p>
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
            );
          })}
        </ul>
      )}

      {s === 'pdf-organize' && files[0] && !problems[0] && (
        <PdfOrganizeEditor file={files[0]} lang={lang} onChange={setPageOrder} />
      )}

      {s === 'pdf-sign' && files[0] && !problems[0] && (
        <PdfSignAnnotateEditor file={files[0]} lang={lang} onChange={setAnnotations} />
      )}

      {s === 'image-enhance-edit' && files[0] && !problems[0] && (
        <ImageStudio file={files[0]} lang={lang} onChange={setImageEdits} />
      )}

      {files.length > 0 && problems.every((p) => !p) && s !== 'image-enhance-edit' && (
        <section className="mt-4 rounded-lg border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-fg">
                {FEATURED_SLUGS.has(s)
                  ? isAr
                    ? 'دعم الذكاء الاصطناعي لهذه الخدمة المميزة'
                    : 'AI Smart Support for this Featured Service'
                  : isAr
                    ? 'فحص وضبط ذكي بالذكاء الاصطناعي'
                    : 'AI File Inspection & Smart Preset'}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                {isAr
                  ? 'يفحص الملف ويكتشف الصفحات الممسوحة والنصوص العربية ويضبط الإعدادات الأنسب تلقائياً.'
                  : 'Inspects file structure, detects scanned or Arabic pages, and tunes presets automatically.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {files[0] && extOf(files[0].name) === 'pdf' && onOpenTool && (
                <Btn v="ghost" onClick={() => onOpenTool('ai-pdf-assistant', [files[0]])}>
                  {isAr ? 'تلخيص أو سؤال PDF' : 'Summarize / Ask AI'}
                </Btn>
              )}
              <Btn v="ghost" onClick={() => void runAiInspect()} disabled={aiBusy || phase === 'running'}>
                {aiBusy ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} className="text-accent" />}
                {isAr ? 'فحص ذكي للملف' : 'AI Smart Inspect'}
              </Btn>
            </div>
          </div>

          {aiErr && (
            <p className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-fg">
              {aiErr}
            </p>
          )}

          {aiResult && (
            <div className="mt-3 space-y-2 border-t border-line pt-3">
              <p className="text-xs font-medium text-muted tabular-nums">
                {[
                  aiResult.pageCount ? `${aiResult.pageCount} ${isAr ? 'صفحة' : 'pages'}` : '',
                  aiResult.hasArabic ? (isAr ? 'محتوى عربي' : 'Arabic text') : '',
                  aiResult.isScannedPdf ? (isAr ? 'PDF ممسوح ضوئياً' : 'Scanned PDF') : '',
                ]
                  .filter(Boolean)
                  .join(' · ') || (isAr ? 'نتيجة الفحص الذكي' : 'AI inspection result')}
              </p>
              <p className="text-sm font-medium text-fg">{aiResult.summary}</p>
              <p className="text-xs leading-relaxed text-muted">{aiResult.advice}</p>
              {aiResult.recommendedToolSlug && aiResult.recommendedToolSlug !== s && onOpenTool && (
                <div className="pt-1">
                  <Btn onClick={() => onOpenTool(aiResult.recommendedToolSlug, files)}>
                    {isAr
                      ? `الانتقال إلى الأداة الأنسب: ${aiResult.recommendedToolLabel}`
                      : `Switch to recommended: ${aiResult.recommendedToolLabel}`}
                    <ArrowRight size={14} className="rtl:rotate-180" />
                  </Btn>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {s !== 'pdf-organize' && s !== 'pdf-sign' && (
        <div className="mt-4 rounded-lg border border-line bg-surface p-4">
          <p className="mb-3 text-sm font-medium">
            {isAr ? 'الإعدادات' : 'Options'}{' '}
            <span className="font-normal text-muted">· {isAr ? 'المخرج' : 'output'} {effectiveImgOut.toUpperCase()}</span>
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

            {s === 'pdf-ocr' && (
              <div>
                <label className={lbl} htmlFor="ocr-l">
                  {isAr ? 'لغات التعرف الضوئي (OCR)' : 'OCR languages'}
                </label>
                <select id="ocr-l" className={field} value={opts.ocr_lang} onChange={(e) => set('ocr_lang', e.target.value)}>
                  <option value="ara+eng">{isAr ? 'العربية + الإنجليزية' : 'Arabic + English'}</option>
                  <option value="ara+eng+fra">{isAr ? 'العربية + الإنجليزية + الفرنسية' : 'Arabic + English + French'}</option>
                  <option value="ara">{isAr ? 'العربية فقط' : 'Arabic only'}</option>
                  <option value="eng">{isAr ? 'الإنجليزية فقط' : 'English only'}</option>
                  <option value="fra">{isAr ? 'الفرنسية فقط' : 'French only'}</option>
                </select>
              </div>
            )}

            {isImageConverter && (
              <div>
                <label className={lbl} htmlFor="img-fmt">
                  {isAr ? 'صيغة الإخراج' : 'Output format'}
                </label>
                <select
                  id="img-fmt"
                  className={field}
                  value={opts.target_format || tool.out}
                  onChange={(e) => set('target_format', e.target.value)}
                >
                  <option value="png">PNG</option>
                  <option value="jpg">JPG</option>
                  <option value="webp">WEBP</option>
                </select>
              </div>
            )}

            {IMG.includes(effectiveImgOut) && effectiveImgOut !== 'png' && (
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

            {s === 'pdf-watermark' && (
              <>
                <div className="sm:col-span-2">
                  <label className={lbl} htmlFor="wm-text">
                    {isAr ? 'نص العلامة المائية (عربي أو إنجليزي)' : 'Watermark text'}
                  </label>
                  <input
                    id="wm-text"
                    className={field}
                    value={opts.watermark_text || ''}
                    onChange={(e) => set('watermark_text', e.target.value)}
                    placeholder={isAr ? 'مثال: سري للغاية' : 'e.g. CONFIDENTIAL'}
                  />
                </div>
                <div>
                  <label className={lbl} htmlFor="wm-pos">
                    {isAr ? 'الموضع' : 'Position'}
                  </label>
                  <select id="wm-pos" className={field} value={opts.watermark_position} onChange={(e) => set('watermark_position', e.target.value)}>
                    <option value="diagonal">{isAr ? 'مائل في المنتصف' : 'Diagonal center'}</option>
                    <option value="top">{isAr ? 'أعلى الصفحة' : 'Top header'}</option>
                    <option value="bottom">{isAr ? 'أسفل الصفحة' : 'Bottom footer'}</option>
                  </select>
                </div>
                <div>
                  <label className={lbl} htmlFor="wm-op">
                    {isAr ? `الشفافية: ${Math.round((opts.watermark_opacity || 0.25) * 100)}%` : `Opacity: ${Math.round((opts.watermark_opacity || 0.25) * 100)}%`}
                  </label>
                  <input
                    id="wm-op"
                    type="range"
                    min={10}
                    max={80}
                    className="w-full accent-[var(--accent)]"
                    value={Math.round((opts.watermark_opacity || 0.25) * 100)}
                    onChange={(e) => set('watermark_opacity', Number(e.target.value) / 100)}
                  />
                </div>
              </>
            )}

            {s === 'pdf-page-numbers' && (
              <>
                <div>
                  <label className={lbl} htmlFor="pn-fmt">
                    {isAr ? 'تنسيق الترقيم' : 'Format'}
                  </label>
                  <select id="pn-fmt" className={field} value={opts.page_number_format} onChange={(e) => set('page_number_format', e.target.value)}>
                    <option value="n_of_total">1 / N</option>
                    <option value="page_n">Page 1</option>
                    <option value="plain">1, 2, 3</option>
                    <option value="ar_page">صفحة 1 من N</option>
                  </select>
                </div>
                <div>
                  <label className={lbl} htmlFor="pn-pos">
                    {isAr ? 'الموضع' : 'Position'}
                  </label>
                  <select id="pn-pos" className={field} value={opts.page_number_pos} onChange={(e) => set('page_number_pos', e.target.value)}>
                    <option value="bottom-center">{isAr ? 'أسفل الوسط' : 'Bottom center'}</option>
                    <option value="bottom-right">{isAr ? 'أسفل اليمين' : 'Bottom right'}</option>
                    <option value="bottom-left">{isAr ? 'أسفل اليسار' : 'Bottom left'}</option>
                    <option value="top-center">{isAr ? 'أعلى الوسط' : 'Top center'}</option>
                    <option value="top-right">{isAr ? 'أعلى اليمين' : 'Top right'}</option>
                  </select>
                </div>
                <div>
                  <label className={lbl} htmlFor="pn-start">
                    {isAr ? 'البدء من رقم' : 'Start numbering at'}
                  </label>
                  <input
                    id="pn-start"
                    type="number"
                    min={1}
                    max={9999}
                    className={field}
                    value={opts.page_number_start || 1}
                    onChange={(e) => set('page_number_start', Math.max(1, Number(e.target.value) || 1))}
                  />
                </div>
              </>
            )}

            {(s === 'pdf-protect' || s === 'pdf-unlock') && (
              <div className="sm:col-span-2">
                <label className={lbl} htmlFor="pdf-pwd">
                  {s === 'pdf-protect'
                    ? isAr
                      ? 'كلمة المرور لحماية الملف (4 أحرف فأكثر)'
                      : 'Password to lock PDF (4+ characters)'
                    : isAr
                      ? 'كلمة مرور الملف الحالية'
                      : 'Current PDF password'}
                </label>
                <div className="relative">
                  <input
                    id="pdf-pwd"
                    type={showPwd ? 'text' : 'password'}
                    className={cx(field, 'pe-10')}
                    value={opts.password || ''}
                    onChange={(e) => set('password', e.target.value)}
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    aria-label={showPwd ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPwd((v) => !v)}
                    className="absolute end-2 top-2 rounded p-1 text-muted hover:text-fg"
                  >
                    {showPwd ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
            )}

            {!(
              s === 'pdf-split' ||
              s === 'pdf-extract-pages' ||
              s === 'pdf-compress' ||
              s === 'pdf-ocr' ||
              s === 'pdf-watermark' ||
              s === 'pdf-page-numbers' ||
              s === 'pdf-protect' ||
              s === 'pdf-unlock' ||
              isImageConverter ||
              IMG.includes(effectiveImgOut)
            ) && (
              <p className="text-sm text-muted sm:col-span-2">
                {isAr ? 'لا توجد إعدادات إضافية مطلوبة — الإعدادات الافتراضية مناسبة لهذه الأداة.' : 'No options needed — defaults work for this tool.'}
              </p>
            )}
          </div>

          {s.startsWith('pdf-to-') && IMG.includes(tool.out) && (
            <>
              <button type="button" onClick={() => setAdv(!adv)} aria-expanded={adv} className="mt-4 flex items-center gap-1 text-sm text-muted hover:text-fg">
                <ChevronDown size={14} className={adv ? 'rotate-180' : ''} />
                {isAr ? 'إعدادات متقدمة' : 'Advanced settings'}
              </button>
              {adv && (
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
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
                </div>
              )}
            </>
          )}
        </div>
      )}

      {phase === 'error' && (
        <div role="alert" className="mt-4 rounded-lg border border-red-500/30 bg-red-500/5 p-4 text-sm">
          <p className="flex items-center gap-2 font-medium text-red-600">
            <AlertCircle size={16} />
            {isAr ? 'فشلت المعالجة' : 'Processing failed'}
          </p>
          <p className="mt-1 text-muted">{err}</p>
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-3">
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
