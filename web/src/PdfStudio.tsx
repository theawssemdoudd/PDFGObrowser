import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Download,
  Eraser,
  FileText,
  Highlighter,
  Languages,
  Loader2,
  MessageSquare,
  PenTool,
  RotateCcw,
  RotateCw,
  Table2,
  Trash2,
  Type as TypeIcon,
  AlertCircle,
} from 'lucide-react';
import { analyzePdfWithAi, fmt, type Job } from './api';
import { Btn, cx, toast } from './ui';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfPreviewInfo {
  pageCount: number;
  firstThumb: string;
  error?: string;
}

export async function renderPdfThumbs(
  file: File,
  scale = 0.42,
  maxPages = 60,
  cancelled?: () => boolean
): Promise<{ thumbs: string[]; totalPages: number }> {
  const buf = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
  try {
    const doc = await loadingTask.promise;
    const totalPages = doc.numPages;
    const count = Math.min(totalPages, maxPages);
    const thumbs: string[] = [];
    for (let i = 1; i <= count; i++) {
      if (cancelled?.()) break;
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        thumbs.push(canvas.toDataURL('image/png'));
      }
      page.cleanup();
    }
    return { thumbs, totalPages };
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

export function PdfOrganizeEditor({
  file,
  lang,
  onChange,
}: {
  file: File;
  lang: 'en' | 'ar';
  onChange: (pageOrderJson: string) => void;
}) {
  const isAr = lang === 'ar';
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [pages, setPages] = useState<Array<{ index: number; rotate: number; thumb: string }>>([]);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  useEffect(() => {
    let dead = false;
    setLoading(true);
    setErr('');
    renderPdfThumbs(file, 0.4, 80, () => dead)
      .then(({ thumbs, totalPages }) => {
        if (dead) return;
        const next = Array.from({ length: totalPages }, (_, index) => ({
          index,
          rotate: 0,
          thumb: thumbs[index] || '',
        }));
        setPages(next);
        setLoading(false);
      })
      .catch(() => {
        if (dead) return;
        setErr(isAr ? 'تعذرت معاينة صفحات هذا الملف — تأكد أنه غير مشفر.' : 'Could not preview PDF pages — ensure the file is valid and unlocked.');
        setLoading(false);
      });
    return () => {
      dead = true;
    };
  }, [file, isAr]);

  useEffect(() => {
    if (pages.length > 0) {
      onChange(JSON.stringify(pages.map((p) => ({ index: p.index, rotate: p.rotate }))));
    } else {
      onChange('');
    }
  }, [pages, onChange]);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= pages.length || from === to) return;
    setPages((prev) => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  };

  const rotatePage = (idx: number) => {
    setPages((prev) =>
      prev.map((p, i) => (i === idx ? { ...p, rotate: (p.rotate + 90) % 360 } : p))
    );
  };

  const removePage = (idx: number) => {
    if (pages.length <= 1) {
      toast(isAr ? 'يجب الإبقاء على صفحة واحدة على الأقل' : 'Keep at least one page', true);
      return;
    }
    setPages((prev) => prev.filter((_, i) => i !== idx));
  };

  if (loading) {
    return (
      <div className="mt-4 flex items-center justify-center gap-2 rounded-lg border border-line bg-surface p-8 text-sm text-muted">
        <Loader2 size={16} className="animate-spin" />
        <span>{isAr ? 'جارٍ تحميل معاينة الصفحات...' : 'Loading page thumbnails…'}</span>
      </div>
    );
  }

  if (err) {
    return (
      <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-600">
        <AlertCircle size={16} />
        <span>{err}</span>
      </div>
    );
  }

  return (
    <div className="mt-4 rounded-lg border border-line bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">
          {isAr ? `ترتيب الصفحات (${pages.length} صفحة)` : `Page Order (${pages.length} pages)`}
        </p>
        <p className="text-xs text-muted">
          {isAr ? 'اسحب الصفحات لإعادة الترتيب أو استخدم أزرار التدوير والحذف' : 'Drag pages to reorder, or rotate and remove pages'}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
        {pages.map((p, i) => (
          <div
            key={`${p.index}-${i}`}
            draggable
            onDragStart={() => setDragIdx(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragIdx !== null) move(dragIdx, i);
              setDragIdx(null);
            }}
            className={cx(
              'group flex flex-col rounded-lg border border-line bg-bg p-2 transition',
              dragIdx === i && 'border-accent opacity-60'
            )}
          >
            <div className="relative flex aspect-[3/4] items-center justify-center overflow-hidden rounded bg-white">
              {p.thumb ? (
                <img
                  src={p.thumb}
                  alt={`Page ${p.index + 1}`}
                  style={{ transform: `rotate(${p.rotate}deg)` }}
                  className="max-h-full max-w-full object-contain transition-transform"
                />
              ) : (
                <span className="text-xs text-muted">#{p.index + 1}</span>
              )}
              <span className="absolute start-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-medium text-white tabular-nums">
                {p.index + 1}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between gap-1">
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label={isAr ? 'تحريك لليسار' : 'Move left'}
                  disabled={i === 0}
                  onClick={() => move(i, i - 1)}
                  className="rounded p-1 text-muted hover:bg-hover hover:text-fg disabled:opacity-30"
                >
                  <ArrowLeft size={13} className="rtl:rotate-180" />
                </button>
                <button
                  type="button"
                  aria-label={isAr ? 'تحريك لليمين' : 'Move right'}
                  disabled={i === pages.length - 1}
                  onClick={() => move(i, i + 1)}
                  className="rounded p-1 text-muted hover:bg-hover hover:text-fg disabled:opacity-30"
                >
                  <ArrowRight size={13} className="rtl:rotate-180" />
                </button>
              </div>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label={isAr ? 'تدوير 90 درجة' : 'Rotate 90°'}
                  onClick={() => rotatePage(i)}
                  className="rounded p-1 text-muted hover:bg-hover hover:text-fg"
                >
                  <RotateCw size={13} />
                </button>
                <button
                  type="button"
                  aria-label={isAr ? 'حذف الصفحة' : 'Remove page'}
                  onClick={() => removePage(i)}
                  className="rounded p-1 text-muted hover:bg-red-500/10 hover:text-red-600"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface OverlayAnnotation {
  id: string;
  type: 'image' | 'text' | 'highlight' | 'whiteout';
  pageIndex: number;
  x: number;
  y: number;
  w?: number;
  h?: number;
  text?: string;
  fontSize?: number;
  color?: string;
  opacity?: number;
  dataUrl?: string;
}

export function PdfSignAnnotateEditor({
  file,
  lang,
  onChange,
}: {
  file: File;
  lang: 'en' | 'ar';
  onChange: (annotationsJson: string) => void;
}) {
  const isAr = lang === 'ar';
  const [totalPages, setTotalPages] = useState(1);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageUrl, setPageUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<'sign' | 'text' | 'highlight' | 'whiteout'>('sign');
  const [items, setItems] = useState<OverlayAnnotation[]>([]);

  // Text / form input state
  const [textVal, setTextVal] = useState('');
  const [fontSize, setFontSize] = useState(14);
  const [color, setColor] = useState('#111827');

  // Signature pad state
  const sigCanvasRef = useRef<HTMLCanvasElement>(null);
  const [drawing, setDrawing] = useState(false);
  const [sigDataUrl, setSigDataUrl] = useState('');

  useEffect(() => {
    let dead = false;
    setLoading(true);
    (async () => {
      const buf = await file.arrayBuffer();
      const task = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
      try {
        const doc = await task.promise;
        if (dead) return;
        setTotalPages(doc.numPages);
        const safeIdx = Math.min(pageIndex, doc.numPages - 1);
        const page = await doc.getPage(safeIdx + 1);
        const viewport = page.getViewport({ scale: 1.35 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport, canvas }).promise;
          if (!dead) setPageUrl(canvas.toDataURL('image/png'));
        }
        page.cleanup();
      } catch {
        if (!dead) setPageUrl('');
      } finally {
        await task.destroy().catch(() => {});
        if (!dead) setLoading(false);
      }
    })();
    return () => {
      dead = true;
    };
  }, [file, pageIndex]);

  useEffect(() => {
    onChange(items.length ? JSON.stringify(items) : '');
  }, [items, onChange]);

  const startStroke = (clientX: number, clientY: number) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * canvas.width;
    const y = ((clientY - rect.top) / rect.height) * canvas.height;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    setDrawing(true);
  };

  const moveStroke = (clientX: number, clientY: number) => {
    if (!drawing) return;
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * canvas.width;
    const y = ((clientY - rect.top) / rect.height) * canvas.height;
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const endStroke = () => {
    if (!drawing) return;
    setDrawing(false);
    const canvas = sigCanvasRef.current;
    if (canvas) {
      setSigDataUrl(canvas.toDataURL('image/png'));
    }
  };

  const clearSignature = () => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    setSigDataUrl('');
  };

  const handlePageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = Math.max(0, Math.min(0.92, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(0.94, (e.clientY - rect.top) / rect.height));

    if (mode === 'sign') {
      if (!sigDataUrl) {
        toast(isAr ? 'ارسم توقيعك في المربع أعلاه أولاً ثم انقر على الصفحة' : 'Draw your signature above first, then click on the page', true);
        return;
      }
      setItems((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          type: 'image',
          pageIndex,
          x: Math.max(0, nx - 0.11),
          y: Math.max(0, ny - 0.04),
          w: 0.22,
          h: 0.08,
          dataUrl: sigDataUrl,
        },
      ]);
      return;
    }

    if (mode === 'text') {
      if (!textVal.trim()) {
        toast(isAr ? 'اكتب النص المطلوب أولاً ثم انقر على الصفحة' : 'Type your text above first, then click on the page', true);
        return;
      }
      setItems((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          type: 'text',
          pageIndex,
          x: nx,
          y: ny,
          text: textVal.trim(),
          fontSize,
          color,
        },
      ]);
      return;
    }

    if (mode === 'highlight') {
      setItems((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          type: 'highlight',
          pageIndex,
          x: Math.max(0, nx - 0.12),
          y: Math.max(0, ny - 0.015),
          w: 0.24,
          h: 0.032,
          color: '#facc15',
          opacity: 0.38,
        },
      ]);
      return;
    }

    if (mode === 'whiteout') {
      setItems((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          type: 'whiteout',
          pageIndex,
          x: Math.max(0, nx - 0.1),
          y: Math.max(0, ny - 0.018),
          w: 0.2,
          h: 0.036,
        },
      ]);
    }
  };

  const pageItems = items.filter((it) => it.pageIndex === pageIndex);

  return (
    <div className="mt-4 space-y-3 rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1 rounded-lg bg-bg p-1">
          {[
            ['sign', isAr ? 'توقيع' : 'Signature', PenTool],
            ['text', isAr ? 'نص / نموذج' : 'Text / Form', TypeIcon],
            ['highlight', isAr ? 'تظليل' : 'Highlight', Highlighter],
            ['whiteout', isAr ? 'طمس نص' : 'Whiteout', Eraser],
          ].map(([k, label, Icon]) => {
            const Ic = Icon as typeof PenTool;
            return (
              <button
                key={k as string}
                type="button"
                onClick={() => setMode(k as typeof mode)}
                className={cx(
                  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition',
                  mode === k ? 'bg-surface text-fg shadow-sm' : 'text-muted hover:text-fg'
                )}
              >
                <Ic size={14} />
                {label as string}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            disabled={pageIndex === 0}
            onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
            className="rounded border border-line px-2 py-1 disabled:opacity-40"
          >
            {isAr ? 'السابق' : 'Prev'}
          </button>
          <span className="tabular-nums text-muted">
            {isAr ? `صفحة ${pageIndex + 1} من ${totalPages}` : `Page ${pageIndex + 1} / ${totalPages}`}
          </span>
          <button
            type="button"
            disabled={pageIndex >= totalPages - 1}
            onClick={() => setPageIndex((p) => Math.min(totalPages - 1, p + 1))}
            className="rounded border border-line px-2 py-1 disabled:opacity-40"
          >
            {isAr ? 'التالي' : 'Next'}
          </button>
        </div>
      </div>

      {mode === 'sign' && (
        <div className="rounded-md border border-line bg-bg p-3">
          <div className="mb-2 flex items-center justify-between text-xs text-muted">
            <span>{isAr ? 'ارسم توقيعك أدناه ثم انقر على موضع التوقيع في الصفحة:' : 'Draw your signature below, then click anywhere on the page to place it:'}</span>
            <button type="button" onClick={clearSignature} className="inline-flex items-center gap-1 text-accent hover:underline">
              <RotateCcw size={12} />
              {isAr ? 'مسح' : 'Clear'}
            </button>
          </div>
          <canvas
            ref={sigCanvasRef}
            width={420}
            height={110}
            onMouseDown={(e) => startStroke(e.clientX, e.clientY)}
            onMouseMove={(e) => moveStroke(e.clientX, e.clientY)}
            onMouseUp={endStroke}
            onMouseLeave={endStroke}
            onTouchStart={(e) => {
              const t = e.touches[0];
              if (t) startStroke(t.clientX, t.clientY);
            }}
            onTouchMove={(e) => {
              const t = e.touches[0];
              if (t) moveStroke(t.clientX, t.clientY);
            }}
            onTouchEnd={endStroke}
            className="h-24 w-full max-w-md cursor-crosshair touch-none rounded border border-dashed border-line bg-white"
          />
        </div>
      )}

      {mode === 'text' && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-bg p-3">
          <input
            type="text"
            value={textVal}
            onChange={(e) => setTextVal(e.target.value)}
            placeholder={isAr ? 'اكتب النص ثم انقر على الصفحة لوضعه...' : 'Type text, then click page to place…'}
            className="h-9 min-w-52 flex-1 rounded-md border border-line bg-surface px-2.5 text-sm"
          />
          <select
            value={fontSize}
            onChange={(e) => setFontSize(Number(e.target.value))}
            className="h-9 rounded-md border border-line bg-surface px-2 text-sm"
            aria-label="Font size"
          >
            <option value={11}>11px</option>
            <option value={14}>14px</option>
            <option value={18}>18px</option>
            <option value={24}>24px</option>
          </select>
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            aria-label="Text color"
            className="h-9 w-10 cursor-pointer rounded border border-line bg-surface p-0.5"
          />
        </div>
      )}

      {(mode === 'highlight' || mode === 'whiteout') && (
        <p className="rounded-md border border-line bg-bg px-3 py-2 text-xs text-muted">
          {mode === 'highlight'
            ? isAr
              ? 'انقر على أي سطر في الصفحة لإضافة تظليل أصفر فوقه.'
              : 'Click anywhere on the page to place a yellow highlight strip.'
            : isAr
              ? 'انقر على أي نص لطمسه بمربع أبيض قبل وضع نص جديد فوقه.'
              : 'Click on existing text to cover it with a whiteout box.'}
        </p>
      )}

      <div className="overflow-auto rounded-md border border-line bg-bg p-2">
        {loading ? (
          <div className="flex h-64 items-center justify-center gap-2 text-sm text-muted">
            <Loader2 size={16} className="animate-spin" />
            <span>{isAr ? 'جارٍ عرض الصفحة...' : 'Rendering page…'}</span>
          </div>
        ) : pageUrl ? (
          <div
            onClick={handlePageClick}
            className="relative mx-auto w-fit cursor-crosshair select-none shadow-sm"
          >
            <img src={pageUrl} alt={`Page ${pageIndex + 1}`} className="block max-w-full" draggable={false} />
            {pageItems.map((it) => (
              <div
                key={it.id}
                onClick={(e) => e.stopPropagation()}
                style={{
                  left: `${it.x * 100}%`,
                  top: `${it.y * 100}%`,
                  width: it.w ? `${it.w * 100}%` : undefined,
                  height: it.h ? `${it.h * 100}%` : undefined,
                }}
                className="group absolute"
              >
                {it.type === 'image' && it.dataUrl && (
                  <img src={it.dataUrl} alt="Signature" className="h-full w-full object-contain border border-dashed border-accent/60 bg-white/40" />
                )}
                {it.type === 'text' && (
                  <span
                    style={{ color: it.color, fontSize: `${it.fontSize || 14}px` }}
                    className="whitespace-nowrap rounded bg-white/75 px-1 font-medium text-slate-900 ring-1 ring-accent/40"
                  >
                    {it.text}
                  </span>
                )}
                {it.type === 'highlight' && (
                  <div className="h-full w-full bg-yellow-400/40 ring-1 ring-yellow-500/60" />
                )}
                {it.type === 'whiteout' && (
                  <div className="h-full w-full bg-white ring-1 ring-slate-300" />
                )}
                <button
                  type="button"
                  aria-label="Remove item"
                  onClick={() => setItems((prev) => prev.filter((x) => x.id !== it.id))}
                  className="absolute -end-2 -top-2 hidden size-5 items-center justify-center rounded-full bg-red-600 text-[11px] text-white group-hover:flex"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="p-8 text-center text-sm text-muted">
            {isAr ? 'تعذر عرض معاينة الصفحة.' : 'Could not render page preview.'}
          </p>
        )}
      </div>

      {items.length > 0 && (
        <div className="flex items-center justify-between text-xs text-muted">
          <span>
            {isAr ? `تمت إضافة ${items.length} عناصر على المستند` : `${items.length} item(s) placed across document`}
          </span>
          <button type="button" onClick={() => setItems([])} className="text-red-600 hover:underline">
            {isAr ? 'مسح الكل' : 'Clear all annotations'}
          </button>
        </div>
      )}
    </div>
  );
}

export function AiPdfPanel({
  initialFile,
  lang,
  onJob,
}: {
  initialFile?: File | null;
  lang: 'en' | 'ar';
  onJob: (j: Job) => void;
}) {
  const isAr = lang === 'ar';
  const [file, setFile] = useState<File | null>(initialFile || null);
  const [task, setTask] = useState<'summarize' | 'qa' | 'extract' | 'translate'>('summarize');
  const [question, setQuestion] = useState('');
  const [targetLang, setTargetLang] = useState(isAr ? 'Arabic' : 'English');
  const [running, setRunning] = useState(false);
  const [answer, setAnswer] = useState('');
  const [meta, setMeta] = useState<{ pageCount: number; usedVisionFallback: boolean } | null>(null);
  const [err, setErr] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (initialFile) setFile(initialFile);
  }, [initialFile]);

  const runAnalysis = async () => {
    if (!file) return;
    if (task === 'qa' && !question.trim()) {
      setErr(isAr ? 'اكتب سؤالك حول المستند أولاً.' : 'Please enter a question about the document.');
      return;
    }
    abortRef.current = new AbortController();
    setRunning(true);
    setErr('');
    try {
      const res = await analyzePdfWithAi({
        file,
        task,
        question,
        targetLang,
        uiLang: lang,
        signal: abortRef.current.signal,
      });
      setAnswer(res.answer);
      setMeta({ pageCount: res.pageCount, usedVisionFallback: res.usedVisionFallback });
      const blob = new Blob([res.answer], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      onJob({
        id: crypto.randomUUID(),
        tool: isAr ? 'مساعد PDF الذكي' : 'AI PDF Assistant',
        slug: 'ai-pdf-assistant',
        input: [file.name],
        output: `${file.name.replace(/\.pdf$/i, '')}_${task}.md`,
        size: blob.size,
        at: Date.now(),
        status: 'done',
        url,
      });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      setErr((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const downloadMarkdown = () => {
    if (!answer || !file) return;
    const blob = new Blob([answer], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${file.name.replace(/\.pdf$/i, '')}_${task}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f) setFile(f);
        }}
        className="cursor-pointer rounded-lg border border-dashed border-line bg-surface p-6 text-center transition hover:bg-hover"
      >
        <input
          ref={inputRef}
          type="file"
          hidden
          accept=".pdf"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) setFile(f);
            e.target.value = '';
          }}
        />
        {file ? (
          <div className="flex items-center justify-between gap-3 text-start">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{file.name}</p>
              <p className="text-xs text-muted">{fmt(file.size)}</p>
            </div>
            <span className="text-xs font-medium text-accent">{isAr ? 'تغيير الملف' : 'Change PDF'}</span>
          </div>
        ) : (
          <div>
            <p className="font-medium">{isAr ? 'ارفع ملف PDF لتحليله بالذكاء الاصطناعي' : 'Drop or select a PDF for AI analysis'}</p>
            <p className="mt-1 text-xs text-muted">
              {isAr ? 'يدعم التلخيص وطرح الأسئلة مع أرقام الصفحات واستخراج البيانات والترجمة' : 'Summarize, ask Q&A with page citations, extract structured data, or translate'}
            </p>
          </div>
        )}
      </div>

      <div className="rounded-lg border border-line bg-surface p-4 space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {[
            ['summarize', isAr ? 'تلخيص المستند' : 'Summarize', FileText],
            ['qa', isAr ? 'اسأل سؤالاً' : 'Ask Q&A', MessageSquare],
            ['extract', isAr ? 'استخراج البيانات' : 'Extract Info', Table2],
            ['translate', isAr ? 'ترجمة المستند' : 'Translate', Languages],
          ].map(([k, label, Icon]) => {
            const Ic = Icon as typeof FileText;
            return (
              <button
                key={k as string}
                type="button"
                onClick={() => setTask(k as typeof task)}
                className={cx(
                  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition',
                  task === k ? 'bg-accent text-white' : 'border border-line text-muted hover:bg-hover hover:text-fg'
                )}
              >
                <Ic size={15} />
                {label as string}
              </button>
            );
          })}
        </div>

        {task === 'qa' && (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted" htmlFor="ai-q">
              {isAr ? 'سؤالك حول المستند' : 'Your question about the PDF'}
            </label>
            <input
              id="ai-q"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={isAr ? 'مثال: ما هي الشروط المالية أو المواعيد النهائية المذكورة؟' : 'e.g. What are the payment terms and key deadlines?'}
              className="h-10 w-full rounded-md border border-line bg-bg px-3 text-sm"
            />
          </div>
        )}

        {task === 'translate' && (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted" htmlFor="ai-lang">
              {isAr ? 'اللغة المستهدفة' : 'Target language'}
            </label>
            <select
              id="ai-lang"
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value)}
              className="h-10 w-full rounded-md border border-line bg-bg px-3 text-sm sm:w-64"
            >
              <option value="Arabic">العربية (Arabic)</option>
              <option value="English">English</option>
              <option value="French">Français (French)</option>
              <option value="Spanish">Español (Spanish)</option>
              <option value="German">Deutsch (German)</option>
            </select>
          </div>
        )}

        <div className="flex items-center gap-3">
          {running ? (
            <>
              <Btn disabled>
                <Loader2 size={15} className="animate-spin" />
                {isAr ? 'جارٍ التحليل...' : 'Analyzing…'}
              </Btn>
              <Btn v="ghost" onClick={() => abortRef.current?.abort()}>
                {isAr ? 'إلغاء' : 'Cancel'}
              </Btn>
            </>
          ) : (
            <Btn disabled={!file} onClick={runAnalysis}>
              {isAr ? 'تشغيل المساعد الذكي' : 'Analyze PDF'}
            </Btn>
          )}
        </div>
      </div>

      {err && (
        <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-600">
          {err}
        </div>
      )}

      {answer && (
        <div className="rounded-lg border border-line bg-surface p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <div className="text-xs text-muted">
              {meta && (
                <span>
                  {isAr ? `${meta.pageCount} صفحات` : `${meta.pageCount} page(s)`}
                  {meta.usedVisionFallback
                    ? isAr
                      ? ' · تحليل بصري مباشر للملف الممسوح'
                      : ' · Direct scanned PDF analysis'
                    : ''}
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <Btn
                v="ghost"
                onClick={() => {
                  navigator.clipboard.writeText(answer).then(() => toast(isAr ? 'تم نسخ النتيجة' : 'Copied to clipboard'));
                }}
              >
                <Copy size={14} />
                {isAr ? 'نسخ' : 'Copy'}
              </Btn>
              <Btn v="ghost" onClick={downloadMarkdown}>
                <Download size={14} />
                {isAr ? 'تحميل .MD' : 'Download .MD'}
              </Btn>
            </div>
          </div>
          <div dir="auto" className="whitespace-pre-wrap text-sm leading-relaxed text-fg">
            {answer}
          </div>
        </div>
      )}
    </div>
  );
}
