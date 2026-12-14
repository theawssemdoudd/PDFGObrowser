import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Crop,
  Eye,
  FlipHorizontal,
  FlipVertical,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  PenTool,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type as TypeIcon,
  Undo2,
  Wand2,
} from 'lucide-react';
import { tuneImageWithAi } from './api';
import { Btn, cx, toast } from './ui';

type FilterName = 'none' | 'vivid' | 'warm' | 'cool' | 'grayscale' | 'sepia';
type StudioTab = 'enhance' | 'crop' | 'draw';

interface CropBox {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

interface StrokeItem {
  color: string;
  sizePct: number;
  points: Array<{ x: number; y: number }>;
}

interface TextOverlayItem {
  text: string;
  x: number;
  y: number;
  color: string;
  sizePct: number;
}

interface EditState {
  autoEnhance: boolean;
  denoise: boolean;
  upscale: 1 | 1.5 | 2;
  brightness: number;
  contrast: number;
  saturation: number;
  hue: number;
  sharpen: number;
  blur: number;
  filter: FilterName;
  rotate: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
  crop: CropBox | null;
  resizeWidth: string;
  resizeHeight: string;
}

const DEFAULT_STATE: EditState = {
  autoEnhance: false,
  denoise: false,
  upscale: 1,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  hue: 0,
  sharpen: 0,
  blur: 0,
  filter: 'none',
  rotate: 0,
  flipH: false,
  flipV: false,
  crop: null,
  resizeWidth: '',
  resizeHeight: '',
};

const COLORS = ['#111827', '#ef4444', '#2563eb', '#16a34a', '#f59e0b', '#ffffff'];

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function buildCssFilter(s: EditState): string {
  const parts: string[] = [];
  if (s.autoEnhance) {
    parts.push('contrast(1.08)', 'saturate(1.06)');
  }
  if (s.filter === 'grayscale') parts.push('grayscale(1)');
  else if (s.filter === 'sepia') parts.push('sepia(0.9)');
  else if (s.filter === 'warm') parts.push('sepia(0.22)', 'saturate(1.14)');
  else if (s.filter === 'cool') parts.push('hue-rotate(10deg)', 'saturate(0.95)', 'brightness(1.02)');
  else if (s.filter === 'vivid') parts.push('saturate(1.32)', 'contrast(1.08)');

  if (s.brightness !== 0) parts.push(`brightness(${Math.max(0.25, 1 + s.brightness / 100).toFixed(2)})`);
  if (s.contrast !== 0) parts.push(`contrast(${Math.max(0.3, 1 + s.contrast / 60).toFixed(2)})`);
  if (s.saturation !== 0) parts.push(`saturate(${Math.max(0, 1 + s.saturation / 100).toFixed(2)})`);
  if (s.hue !== 0) parts.push(`hue-rotate(${s.hue}deg)`);
  if (s.blur > 0.2) parts.push(`blur(${(s.blur * 0.6).toFixed(1)}px)`);
  return parts.length > 0 ? parts.join(' ') : 'none';
}

function drawOverlays(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  strokes: StrokeItem[],
  textItems: TextOverlayItem[]
) {
  const baseDim = Math.max(120, Math.min(w, h));
  for (const stroke of strokes) {
    if (stroke.points.length < 1) continue;
    ctx.save();
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const lw = Math.max(2, stroke.sizePct * baseDim);
    ctx.lineWidth = lw;
    if (stroke.points.length === 1) {
      ctx.beginPath();
      ctx.arc(stroke.points[0].x * w, stroke.points[0].y * h, lw / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(stroke.points[0].x * w, stroke.points[0].y * h);
      for (let i = 1; i < stroke.points.length; i++) {
        ctx.lineTo(stroke.points[i].x * w, stroke.points[i].y * h);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  for (const item of textItems) {
    if (!item.text.trim()) continue;
    ctx.save();
    const px = Math.max(14, Math.round(item.sizePct * baseDim));
    ctx.font = `700 ${px}px Cairo, system-ui, sans-serif`;
    ctx.fillStyle = item.color;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.shadowColor = item.color === '#ffffff' ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.45)';
    ctx.shadowBlur = Math.max(2, Math.round(px * 0.12));
    ctx.fillText(item.text, item.x * w, item.y * h);
    ctx.restore();
  }
}

export default function ImageStudio({
  file,
  lang,
  onChange,
}: {
  file: File;
  lang: 'en' | 'ar';
  onChange: (editsJson: string) => void;
}) {
  const isAr = lang === 'ar';
  const [state, setState] = useState<EditState>(DEFAULT_STATE);
  const [tab, setTab] = useState<StudioTab>('enhance');
  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [natSize, setNatSize] = useState<{ w: number; h: number } | null>(null);
  const [previewErr, setPreviewErr] = useState(false);

  const [compareOn, setCompareOn] = useState(true);
  const [comparePct, setComparePct] = useState(50);

  const [cropEditing, setCropEditing] = useState(false);
  const [draftCrop, setDraftCrop] = useState<CropBox>({ xPct: 0.08, yPct: 0.08, wPct: 0.84, hPct: 0.84 });
  const cropDragStart = useRef<{ x: number; y: number } | null>(null);

  const [drawMode, setDrawMode] = useState<'brush' | 'text'>('brush');
  const [drawColor, setDrawColor] = useState('#ef4444');
  const [brushSize, setBrushSize] = useState(4);
  const [textDraft, setTextDraft] = useState('');
  const [strokes, setStrokes] = useState<StrokeItem[]>([]);
  const [textItems, setTextItems] = useState<TextOverlayItem[]>([]);
  const activeStrokeRef = useRef<StrokeItem | null>(null);

  const [aiLoading, setAiLoading] = useState(false);
  const [aiNote, setAiNote] = useState('');
  const [aiErr, setAiErr] = useState('');
  const aiAbortRef = useRef<AbortController | null>(null);

  const beforeCanvasRef = useRef<HTMLCanvasElement>(null);
  const afterCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  // Load image into memory when file changes
  useEffect(() => {
    setState(DEFAULT_STATE);
    setStrokes([]);
    setTextItems([]);
    setCropEditing(false);
    setAiNote('');
    setAiErr('');
    setPreviewErr(false);
    setImgEl(null);
    setNatSize(null);

    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setImgEl(img);
      setNatSize({ w: img.naturalWidth || 800, h: img.naturalHeight || 600 });
      setPreviewErr(false);
    };
    img.onerror = () => {
      setPreviewErr(true);
      setImgEl(null);
    };
    img.src = url;
    return () => {
      URL.revokeObjectURL(url);
      aiAbortRef.current?.abort();
    };
  }, [file]);

  const orientedDims = useMemo(() => {
    if (!natSize) return { w: 800, h: 600 };
    const swapped = state.rotate === 90 || state.rotate === 270;
    return swapped ? { w: natSize.h, h: natSize.w } : { w: natSize.w, h: natSize.h };
  }, [natSize, state.rotate]);

  const activeCrop: CropBox = useMemo(() => {
    if (cropEditing) return { xPct: 0, yPct: 0, wPct: 1, hPct: 1 };
    return state.crop || { xPct: 0, yPct: 0, wPct: 1, hPct: 1 };
  }, [cropEditing, state.crop]);

  const outputPreviewDims = useMemo(() => {
    const baseW = Math.max(1, Math.round(orientedDims.w * (state.crop ? state.crop.wPct : 1)));
    const baseH = Math.max(1, Math.round(orientedDims.h * (state.crop ? state.crop.hPct : 1)));
    const rw = Number(state.resizeWidth);
    const rh = Number(state.resizeHeight);
    if (rw > 0 && rh > 0) return { w: rw, h: rh };
    if (rw > 0) return { w: rw, h: Math.max(1, Math.round((rw / baseW) * baseH)) };
    if (rh > 0) return { w: Math.max(1, Math.round((rh / baseH) * baseW)), h: rh };
    if (state.upscale > 1) {
      return {
        w: Math.min(8000, Math.round(baseW * state.upscale)),
        h: Math.min(8000, Math.round(baseH * state.upscale)),
      };
    }
    return { w: baseW, h: baseH };
  }, [orientedDims, state.crop, state.resizeWidth, state.resizeHeight, state.upscale]);

  // Draw live Before & After preview canvases
  useEffect(() => {
    if (!imgEl || !natSize) return;
    const beforeCanvas = beforeCanvasRef.current;
    const afterCanvas = afterCanvasRef.current;
    if (!beforeCanvas || !afterCanvas) return;

    const cropW = Math.max(1, orientedDims.w * activeCrop.wPct);
    const cropH = Math.max(1, orientedDims.h * activeCrop.hPct);
    const maxPreview = 840;
    const scale = Math.min(1, maxPreview / Math.max(cropW, cropH));
    const cw = Math.max(1, Math.round(cropW * scale));
    const ch = Math.max(1, Math.round(cropH * scale));

    beforeCanvas.width = cw;
    beforeCanvas.height = ch;
    afterCanvas.width = cw;
    afterCanvas.height = ch;

    const renderBase = (canvas: HTMLCanvasElement, filterStr: string, withOverlays: boolean) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, cw, ch);
      ctx.save();
      ctx.filter = filterStr;
      // Map full oriented space into cropped viewport
      ctx.translate(-activeCrop.xPct * orientedDims.w * scale, -activeCrop.yPct * orientedDims.h * scale);
      ctx.translate((orientedDims.w * scale) / 2, (orientedDims.h * scale) / 2);
      ctx.rotate((state.rotate * Math.PI) / 180);
      ctx.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);
      ctx.drawImage(
        imgEl,
        (-natSize.w * scale) / 2,
        (-natSize.h * scale) / 2,
        natSize.w * scale,
        natSize.h * scale
      );
      ctx.restore();

      if (withOverlays) {
        drawOverlays(ctx, cw, ch, strokes, textItems);
      }
    };

    renderBase(beforeCanvas, 'none', false);
    renderBase(afterCanvas, buildCssFilter(state), !cropEditing);
  }, [imgEl, natSize, orientedDims, activeCrop, state, strokes, textItems, cropEditing]);

  // Build crisp overlay PNG data URL & emit serialized image_edits JSON
  useEffect(() => {
    const t = setTimeout(() => {
      let overlayDataUrl: string | undefined;
      if (strokes.length > 0 || textItems.length > 0) {
        const targetW = clamp(outputPreviewDims.w, 300, 1800);
        const targetH = Math.max(
          100,
          Math.round((targetW / Math.max(1, outputPreviewDims.w)) * outputPreviewDims.h)
        );
        const off = document.createElement('canvas');
        off.width = targetW;
        off.height = targetH;
        const ctx = off.getContext('2d');
        if (ctx) {
          drawOverlays(ctx, targetW, targetH, strokes, textItems);
          overlayDataUrl = off.toDataURL('image/png');
        }
      }

      const payload = {
        autoEnhance: state.autoEnhance,
        denoise: state.denoise,
        upscale: state.upscale,
        brightness: state.brightness,
        contrast: state.contrast,
        saturation: state.saturation,
        hue: state.hue,
        sharpen: state.sharpen,
        blur: state.blur,
        filter: state.filter,
        rotate: state.rotate,
        flipH: state.flipH,
        flipV: state.flipV,
        crop: state.crop,
        resizeWidth: Number(state.resizeWidth) > 0 ? Number(state.resizeWidth) : undefined,
        resizeHeight: Number(state.resizeHeight) > 0 ? Number(state.resizeHeight) : undefined,
        overlayDataUrl,
      };
      onChange(JSON.stringify(payload));
    }, 120);
    return () => clearTimeout(t);
  }, [state, strokes, textItems, outputPreviewDims, onChange]);

  const applyPreset = (kind: 'clarity' | 'lowlight' | 'vivid') => {
    if (kind === 'clarity') {
      setState((s) => ({
        ...s,
        autoEnhance: true,
        denoise: true,
        brightness: 4,
        contrast: 20,
        saturation: -12,
        sharpen: 48,
        blur: 0,
        filter: 'none',
      }));
      toast(isAr ? 'تم تطبيق وضع وضوح المستندات' : 'Applied Document Clarity preset');
    } else if (kind === 'lowlight') {
      setState((s) => ({
        ...s,
        autoEnhance: true,
        denoise: true,
        brightness: 24,
        contrast: 12,
        saturation: 8,
        sharpen: 18,
        blur: 0,
        filter: 'none',
      }));
      toast(isAr ? 'تم تطبيق تحسين الإضاءة المنخفضة' : 'Applied Low-Light Boost preset');
    } else {
      setState((s) => ({
        ...s,
        autoEnhance: true,
        denoise: false,
        brightness: 4,
        contrast: 14,
        saturation: 26,
        sharpen: 24,
        blur: 0,
        filter: 'vivid',
      }));
      toast(isAr ? 'تم تطبيق الألوان الحية' : 'Applied Vivid Colors preset');
    }
  };

  const handleAiTune = async () => {
    aiAbortRef.current?.abort();
    const ctl = new AbortController();
    aiAbortRef.current = ctl;
    setAiLoading(true);
    setAiErr('');
    setAiNote('');
    try {
      const res = await tuneImageWithAi({ file, uiLang: lang, signal: ctl.signal });
      setState((s) => ({
        ...s,
        autoEnhance: res.autoEnhance,
        denoise: res.denoise,
        upscale: res.upscale,
        brightness: res.brightness,
        contrast: res.contrast,
        saturation: res.saturation,
        sharpen: res.sharpen,
        filter: res.filter,
      }));
      setAiNote(res.summary);
      toast(isAr ? 'تم تحليل الصورة وضبط التحسينات بالذكاء الاصطناعي' : 'AI auto-tune applied');
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      const msg = (e as Error).message || 'AI Smart Tune failed';
      setAiErr(msg);
      toast(msg);
    } finally {
      setAiLoading(false);
    }
  };

  const resetAll = () => {
    setState(DEFAULT_STATE);
    setStrokes([]);
    setTextItems([]);
    setCropEditing(false);
    setAiNote('');
    setAiErr('');
    toast(isAr ? 'تمت إعادة ضبط جميع التعديلات' : 'All edits reset');
  };

  const getStageCoords = (clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return { x: 0.5, y: 0.5 };
    const rect = el.getBoundingClientRect();
    return {
      x: clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1),
      y: clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1),
    };
  };

  const onStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tab === 'crop' && cropEditing) {
      const pt = getStageCoords(e.clientX, e.clientY);
      cropDragStart.current = pt;
      setDraftCrop({ xPct: pt.x, yPct: pt.y, wPct: 0.05, hPct: 0.05 });
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (tab === 'draw') {
      const pt = getStageCoords(e.clientX, e.clientY);
      if (drawMode === 'text') {
        const content = textDraft.trim();
        if (!content) {
          toast(isAr ? 'اكتب النص في الحقل أعلاه أولاً ثم انقر على الصورة' : 'Type text above first, then click on the image');
          return;
        }
        setTextItems((prev) => [
          ...prev,
          {
            text: content,
            x: pt.x,
            y: pt.y,
            color: drawColor,
            sizePct: Math.max(0.03, brushSize * 0.012),
          },
        ]);
        return;
      }
      const nextStroke: StrokeItem = {
        color: drawColor,
        sizePct: Math.max(0.004, brushSize * 0.0025),
        points: [pt],
      };
      activeStrokeRef.current = nextStroke;
      setStrokes((prev) => [...prev, nextStroke]);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const onStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tab === 'crop' && cropEditing && cropDragStart.current) {
      const pt = getStageCoords(e.clientX, e.clientY);
      const start = cropDragStart.current;
      const xPct = Math.min(start.x, pt.x);
      const yPct = Math.min(start.y, pt.y);
      const wPct = Math.max(0.08, Math.min(1 - xPct, Math.abs(pt.x - start.x)));
      const hPct = Math.max(0.08, Math.min(1 - yPct, Math.abs(pt.y - start.y)));
      setDraftCrop({ xPct, yPct, wPct, hPct });
      return;
    }

    if (tab === 'draw' && drawMode === 'brush' && activeStrokeRef.current) {
      const pt = getStageCoords(e.clientX, e.clientY);
      const current = activeStrokeRef.current;
      const last = current.points[current.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.004) {
        current.points = [...current.points, pt];
        setStrokes((prev) => [...prev.slice(0, -1), { ...current }]);
      }
    }
  };

  const onStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (cropDragStart.current) {
      cropDragStart.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
    if (activeStrokeRef.current) {
      activeStrokeRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const setAspectCrop = (ratio: number | null) => {
    setCropEditing(true);
    setCompareOn(false);
    if (!ratio) {
      setDraftCrop({ xPct: 0.08, yPct: 0.08, wPct: 0.84, hPct: 0.84 });
      return;
    }
    const imgRatio = orientedDims.w / Math.max(1, orientedDims.h);
    let wPct = 0.8;
    let hPct = (wPct * imgRatio) / ratio;
    if (hPct > 0.85) {
      hPct = 0.85;
      wPct = (hPct * ratio) / imgRatio;
    }
    setDraftCrop({
      xPct: (1 - wPct) / 2,
      yPct: (1 - hPct) / 2,
      wPct,
      hPct,
    });
  };

  const commitCrop = () => {
    setState((s) => ({ ...s, crop: draftCrop }));
    setCropEditing(false);
    toast(isAr ? 'تم تطبيق القص' : 'Crop applied');
  };

  const addTextAtCenter = useCallback(() => {
    const content = textDraft.trim();
    if (!content) return;
    setTextItems((prev) => [
      ...prev,
      {
        text: content,
        x: 0.5,
        y: 0.5,
        color: drawColor,
        sizePct: Math.max(0.03, brushSize * 0.012),
      },
    ]);
    setTextDraft('');
  }, [textDraft, drawColor, brushSize]);

  const chip = (active: boolean) =>
    cx(
      'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer',
      active
        ? 'border-accent bg-accent/10 text-accent'
        : 'border-line bg-surface text-fg hover:bg-hover'
    );

  return (
    <div className="mt-4 space-y-4">
      {/* Quick AI & Preset Bar */}
      <div className="rounded-lg border border-line bg-surface p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setState((s) => ({ ...s, autoEnhance: !s.autoEnhance }))}
              className={chip(state.autoEnhance)}
            >
              <Sparkles size={14} />
              {isAr ? 'تحسين تلقائي' : 'Auto Enhance'}
            </button>
            <button type="button" onClick={() => applyPreset('clarity')} className={chip(false)}>
              {isAr ? 'وضوح المستندات' : 'Document Clarity'}
            </button>
            <button type="button" onClick={() => applyPreset('lowlight')} className={chip(false)}>
              {isAr ? 'تحسين الإضاءة' : 'Low-Light Boost'}
            </button>
            <button type="button" onClick={() => applyPreset('vivid')} className={chip(false)}>
              {isAr ? 'ألوان حية' : 'Vivid'}
            </button>
            <button
              type="button"
              onClick={() => setState((s) => ({ ...s, denoise: !s.denoise }))}
              className={chip(state.denoise)}
            >
              {isAr ? 'إزالة التحبب' : 'Denoise'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex items-center rounded-md border border-line bg-bg p-0.5 text-xs">
              <span className="px-2 text-muted flex items-center gap-1">
                <Maximize2 size={12} />
                {isAr ? 'تكبير' : 'Upscale'}
              </span>
              {([1, 1.5, 2] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => setState((s) => ({ ...s, upscale: u }))}
                  className={cx(
                    'rounded px-2 py-1 font-medium transition',
                    state.upscale === u ? 'bg-accent text-white' : 'text-muted hover:text-fg'
                  )}
                >
                  {u}×
                </button>
              ))}
            </div>

            <Btn v="ghost" onClick={handleAiTune} disabled={aiLoading}>
              {aiLoading ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} className="text-accent" />}
              {isAr ? 'ضبط Gemini الذكي' : 'AI Smart Tune'}
            </Btn>

            <button
              type="button"
              onClick={resetAll}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-line px-2.5 text-xs text-muted hover:bg-hover hover:text-fg"
            >
              <RotateCcw size={13} />
              {isAr ? 'إعادة ضبط' : 'Reset'}
            </button>
          </div>
        </div>

        {aiNote && (
          <p className="mt-2.5 flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            <Sparkles size={13} className="shrink-0" />
            <span>{aiNote}</span>
          </p>
        )}
        {aiErr && (
          <p className="mt-2.5 flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            <AlertCircle size={13} className="shrink-0" />
            <span>{aiErr}</span>
          </p>
        )}
      </div>

      {/* Live Preview Stage */}
      <div className="rounded-lg border border-line bg-surface p-3.5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-muted">
            <ImageIcon size={14} />
            <span className="tabular-nums">
              {isAr ? 'الأبعاد المتوقعة:' : 'Output:'} {outputPreviewDims.w} × {outputPreviewDims.h} px
            </span>
          </div>
          {!cropEditing && !previewErr && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCompareOn((v) => !v)}
                className={chip(compareOn)}
              >
                <Eye size={13} />
                {isAr ? 'مقارنة قبل / بعد' : 'Before / After'}
              </button>
              {compareOn && (
                <input
                  type="range"
                  min={5}
                  max={95}
                  aria-label={isAr ? 'مؤشر المقارنة' : 'Comparison slider'}
                  value={comparePct}
                  onChange={(e) => setComparePct(Number(e.target.value))}
                  className="w-24 accent-[var(--accent)]"
                />
              )}
            </div>
          )}
        </div>

        {previewErr ? (
          <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-line py-10 text-center text-sm text-muted">
            <AlertCircle size={22} className="mb-2 text-amber-500" />
            <p>
              {isAr
                ? 'المعاينة الفورية غير مدعومة لهذه الصيغة في المتصفح (مثل HEIC/TIFF)، لكن التحسين والمعالجة على الخادم سيعملان بشكل كامل.'
                : 'Live browser preview is unavailable for this format (e.g. HEIC/TIFF), but server enhancement and export work fully.'}
            </p>
          </div>
        ) : (
          <div className="flex justify-center overflow-hidden rounded-md border border-line bg-bg/60 p-2">
            <div
              ref={stageRef}
              dir="ltr"
              onPointerDown={onStagePointerDown}
              onPointerMove={onStagePointerMove}
              onPointerUp={onStagePointerUp}
              onPointerCancel={onStagePointerUp}
              className={cx(
                'relative inline-block max-h-[420px] select-none touch-none overflow-hidden rounded',
                (cropEditing || (tab === 'draw' && drawMode === 'brush')) && 'cursor-crosshair',
                tab === 'draw' && drawMode === 'text' && 'cursor-text'
              )}
            >
              <canvas
                ref={beforeCanvasRef}
                className="block max-h-[420px] max-w-full h-auto w-auto"
              />
              <canvas
                ref={afterCanvasRef}
                className="pointer-events-none absolute inset-0 h-full w-full"
                style={
                  compareOn && !cropEditing
                    ? { clipPath: `inset(0 0 0 ${comparePct}%)` }
                    : undefined
                }
              />

              {compareOn && !cropEditing && (
                <>
                  <div
                    className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_6px_rgba(0,0,0,0.5)]"
                    style={{ left: `${comparePct}%` }}
                  />
                  <span className="pointer-events-none absolute start-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">
                    {isAr ? 'الأصل' : 'Before'}
                  </span>
                  <span className="pointer-events-none absolute end-2 top-2 rounded bg-accent px-1.5 py-0.5 text-[10px] font-medium text-white">
                    {isAr ? 'بعد التحسين' : 'After'}
                  </span>
                </>
              )}

              {cropEditing && (
                <div
                  className="pointer-events-none absolute border-2 border-accent bg-accent/10 shadow-[0_0_0_9999px_rgba(0,0,0,0.48)]"
                  style={{
                    left: `${draftCrop.xPct * 100}%`,
                    top: `${draftCrop.yPct * 100}%`,
                    width: `${draftCrop.wPct * 100}%`,
                    height: `${draftCrop.hPct * 100}%`,
                  }}
                />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Editor Tabs */}
      <div className="rounded-lg border border-line bg-surface p-4">
        <div className="mb-4 flex flex-wrap gap-1 rounded-lg bg-hover p-1">
          {[
            ['enhance', isAr ? 'التحسين والألوان' : 'Enhance & Color', SlidersHorizontal],
            ['crop', isAr ? 'قص وتدوير وحجم' : 'Crop & Transform', Crop],
            ['draw', isAr ? 'رسم ونصوص' : 'Draw & Text', PenTool],
          ].map(([k, label, Icon]) => {
            const TabIcon = Icon as typeof SlidersHorizontal;
            const active = tab === k;
            return (
              <button
                key={String(k)}
                type="button"
                onClick={() => {
                  const next = k as StudioTab;
                  setTab(next);
                  if (next !== 'crop') setCropEditing(false);
                }}
                className={cx(
                  'flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition',
                  active ? 'bg-surface text-fg shadow-xs' : 'text-muted hover:text-fg'
                )}
              >
                <TabIcon size={14} />
                <span>{String(label)}</span>
              </button>
            );
          })}
        </div>

        {tab === 'enhance' && (
          <div className="space-y-4">
            <div>
              <p className="mb-2 text-xs font-medium text-muted">{isAr ? 'فلاتر جاهزة' : 'Color filters'}</p>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ['none', isAr ? 'أصلي' : 'Original'],
                    ['vivid', isAr ? 'زاهي' : 'Vivid'],
                    ['warm', isAr ? 'دافئ' : 'Warm'],
                    ['cool', isAr ? 'بارد' : 'Cool'],
                    ['grayscale', isAr ? 'أبيض وأسود' : 'B&W'],
                    ['sepia', isAr ? 'كلاسيكي' : 'Sepia'],
                  ] as const
                ).map(([fKey, fLabel]) => (
                  <button
                    key={fKey}
                    type="button"
                    onClick={() => setState((s) => ({ ...s, filter: fKey }))}
                    className={chip(state.filter === fKey)}
                  >
                    {fLabel}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {(
                [
                  ['brightness', isAr ? 'السطوع' : 'Brightness', -50, 50],
                  ['contrast', isAr ? 'التباين' : 'Contrast', -50, 50],
                  ['saturation', isAr ? 'التشبع اللوني' : 'Saturation', -100, 100],
                  ['sharpen', isAr ? 'الحدة والوضوح' : 'Sharpness', 0, 100],
                  ['hue', isAr ? 'درجة اللون' : 'Hue shift', -180, 180],
                  ['blur', isAr ? 'التمويه' : 'Blur', 0, 15],
                ] as const
              ).map(([key, label, min, max]) => (
                <div key={key}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <label htmlFor={`sl-${key}`} className="font-medium text-muted">
                      {label}
                    </label>
                    <span className="tabular-nums text-fg">{state[key]}</span>
                  </div>
                  <input
                    id={`sl-${key}`}
                    type="range"
                    min={min}
                    max={max}
                    value={state[key]}
                    onChange={(e) => setState((s) => ({ ...s, [key]: Number(e.target.value) }))}
                    className="w-full accent-[var(--accent)]"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'crop' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setState((s) => ({ ...s, rotate: (((s.rotate + 270) % 360) as 0 | 90 | 180 | 270) }))}
                className={chip(false)}
              >
                <RotateCcw size={14} />
                {isAr ? 'تدوير -90°' : 'Rotate -90°'}
              </button>
              <button
                type="button"
                onClick={() => setState((s) => ({ ...s, rotate: (((s.rotate + 90) % 360) as 0 | 90 | 180 | 270) }))}
                className={chip(false)}
              >
                <RotateCw size={14} />
                {isAr ? 'تدوير +90°' : 'Rotate +90°'}
              </button>
              <button
                type="button"
                onClick={() => setState((s) => ({ ...s, flipH: !s.flipH }))}
                className={chip(state.flipH)}
              >
                <FlipHorizontal size={14} />
                {isAr ? 'قلب أفقي' : 'Flip H'}
              </button>
              <button
                type="button"
                onClick={() => setState((s) => ({ ...s, flipV: !s.flipV }))}
                className={chip(state.flipV)}
              >
                <FlipVertical size={14} />
                {isAr ? 'قلب عمودي' : 'Flip V'}
              </button>
            </div>

            <div className="border-t border-line pt-3">
              <p className="mb-2 text-xs font-medium text-muted">
                {isAr ? 'القص (اسحب فوق الصورة لتحديد منطقة القص)' : 'Crop (drag over preview image to select region)'}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCropEditing(false);
                    setState((s) => ({ ...s, crop: null }));
                  }}
                  className={chip(!state.crop && !cropEditing)}
                >
                  {isAr ? 'كامل الصورة' : 'Full image'}
                </button>
                <button type="button" onClick={() => setAspectCrop(null)} className={chip(cropEditing)}>
                  {isAr ? 'قص حر' : 'Free crop'}
                </button>
                <button type="button" onClick={() => setAspectCrop(1)} className={chip(false)}>
                  1:1
                </button>
                <button type="button" onClick={() => setAspectCrop(4 / 3)} className={chip(false)}>
                  4:3
                </button>
                <button type="button" onClick={() => setAspectCrop(16 / 9)} className={chip(false)}>
                  16:9
                </button>
                {cropEditing && (
                  <Btn onClick={commitCrop}>
                    <Check size={14} />
                    {isAr ? 'تطبيق القص' : 'Apply crop'}
                  </Btn>
                )}
              </div>
            </div>

            <div className="border-t border-line pt-3">
              <p className="mb-2 text-xs font-medium text-muted">
                {isAr ? 'تغيير الأبعاد المخصص (بالبكسل — اختياري)' : 'Custom resize dimensions (px — optional)'}
              </p>
              <div className="grid grid-cols-2 gap-3 max-w-sm">
                <div>
                  <label htmlFor="rw" className="mb-1 block text-xs text-muted">
                    {isAr ? 'العرض' : 'Width'}
                  </label>
                  <input
                    id="rw"
                    type="number"
                    min={16}
                    max={8000}
                    placeholder={String(outputPreviewDims.w)}
                    value={state.resizeWidth}
                    onChange={(e) => setState((s) => ({ ...s, resizeWidth: e.target.value }))}
                    className="h-9 w-full rounded-md border border-line bg-surface px-2.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="rh" className="mb-1 block text-xs text-muted">
                    {isAr ? 'الارتفاع' : 'Height'}
                  </label>
                  <input
                    id="rh"
                    type="number"
                    min={16}
                    max={8000}
                    placeholder={String(outputPreviewDims.h)}
                    value={state.resizeHeight}
                    onChange={(e) => setState((s) => ({ ...s, resizeHeight: e.target.value }))}
                    className="h-9 w-full rounded-md border border-line bg-surface px-2.5 text-sm"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'draw' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setDrawMode('brush')} className={chip(drawMode === 'brush')}>
                <PenTool size={14} />
                {isAr ? 'قلم رسم' : 'Brush'}
              </button>
              <button type="button" onClick={() => setDrawMode('text')} className={chip(drawMode === 'text')}>
                <TypeIcon size={14} />
                {isAr ? 'إضافة نص' : 'Add text'}
              </button>

              <div className="flex items-center gap-1.5 ps-2">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={c}
                    onClick={() => setDrawColor(c)}
                    className={cx(
                      'size-5 rounded-full border transition',
                      drawColor === c ? 'scale-110 ring-2 ring-accent border-white' : 'border-line'
                    )}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>

              <div className="flex items-center gap-2 ps-2">
                <span className="text-xs text-muted">{isAr ? 'الحجم' : 'Size'}</span>
                <input
                  type="range"
                  min={2}
                  max={14}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                  className="w-24 accent-[var(--accent)]"
                />
              </div>

              <div className="ms-auto flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={strokes.length === 0 && textItems.length === 0}
                  onClick={() => {
                    if (drawMode === 'text' && textItems.length > 0) {
                      setTextItems((p) => p.slice(0, -1));
                    } else if (strokes.length > 0) {
                      setStrokes((p) => p.slice(0, -1));
                    } else if (textItems.length > 0) {
                      setTextItems((p) => p.slice(0, -1));
                    }
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-line px-2.5 text-xs text-muted hover:bg-hover hover:text-fg disabled:opacity-40"
                >
                  <Undo2 size={13} />
                  {isAr ? 'تراجع' : 'Undo'}
                </button>
                <button
                  type="button"
                  disabled={strokes.length === 0 && textItems.length === 0}
                  onClick={() => {
                    setStrokes([]);
                    setTextItems([]);
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-line px-2.5 text-xs text-muted hover:bg-hover hover:text-fg disabled:opacity-40"
                >
                  <Trash2 size={13} />
                  {isAr ? 'مسح' : 'Clear'}
                </button>
              </div>
            </div>

            {drawMode === 'text' && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  type="text"
                  value={textDraft}
                  onChange={(e) => setTextDraft(e.target.value)}
                  placeholder={isAr ? 'اكتب النص ثم انقر على الصورة أو اضغط إدراج...' : 'Type text then click on preview or Insert...'}
                  className="h-9 min-w-52 flex-1 rounded-md border border-line bg-surface px-3 text-sm"
                />
                <Btn v="ghost" onClick={addTextAtCenter} disabled={!textDraft.trim()}>
                  {isAr ? 'إدراج في الوسط' : 'Insert center'}
                </Btn>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
