export interface Tool {
  slug: string;
  title: string;
  ar: string;
  subtitle: string;
  ar_subtitle?: string;
  ext: string[];
  out: string;
  group: string;
  multiple: boolean;
  min: number;
}

export interface Opts {
  ranges?: string;
  compression?: string;
  quality?: number;
  dpi?: number;
  ocr_lang?: string;
  password?: string;
  owner_password?: string;
  watermark_text?: string;
  watermark_opacity?: number;
  watermark_position?: string;
  page_order?: string;
  page_number_pos?: string;
  page_number_format?: string;
  page_number_start?: number;
  annotations?: string;
  target_format?: string;
  image_edits?: string;
}

export interface Job {
  id: string;
  tool: string;
  slug: string;
  input: string[];
  output: string;
  size: number;
  at: number;
  status: 'done' | 'error' | 'running';
  url?: string;
  error?: string;
}

export const GROUPS: Record<string, string> = {
  pdf_studio: 'PDF Studio',
  pdf_tools: 'PDF Tools',
  ai_tools: 'AI Assistant',
  to_pdf: 'To PDF',
  from_pdf: 'From PDF',
  images: 'Images',
};

export const GROUPS_AR: Record<string, string> = {
  pdf_studio: 'استوديو PDF',
  pdf_tools: 'أدوات PDF',
  ai_tools: 'الذكاء الاصطناعي',
  to_pdf: 'إلى PDF',
  from_pdf: 'من PDF',
  images: 'الصور',
};

export let MAX_MB = 100;
export let AI_AVAILABLE = true;

const SAMPLE_TOOLS: Tool[] = [
  {
    slug: 'pdf-compress',
    title: 'Compress PDF',
    ar: 'ضغط ملف PDF',
    subtitle: 'Shrink file size with low, medium, or high presets',
    ar_subtitle: 'تقليل حجم ملف PDF بثلاث مستويات ضغط ذكية',
    ext: ['pdf'],
    out: 'pdf',
    group: 'pdf_tools',
    multiple: false,
    min: 1,
  },
  {
    slug: 'pdf-organize',
    title: 'Organize & Rotate PDF',
    ar: 'ترتيب وتدوير صفحات PDF',
    subtitle: 'Reorder, rotate, and remove pages visually with live thumbnails',
    ar_subtitle: 'إعادة ترتيب وتدوير وحذف صفحات PDF عبر معاينة مرئية',
    ext: ['pdf'],
    out: 'pdf',
    group: 'pdf_studio',
    multiple: false,
    min: 1,
  },
  {
    slug: 'ai-pdf-assistant',
    title: 'AI PDF Assistant',
    ar: 'مساعد PDF الذكي',
    subtitle: 'Summarize, ask questions with page citations, extract key data, and translate',
    ar_subtitle: 'تلخيص المستند وطرح الأسئلة مع أرقام الصفحات واستخراج البيانات والترجمة',
    ext: ['pdf'],
    out: 'md',
    group: 'ai_tools',
    multiple: false,
    min: 1,
  },
  {
    slug: 'image-converter',
    title: 'Unified Image Converter',
    ar: 'محوّل الصور الموحد',
    subtitle: 'Convert JPG, PNG, WEBP, HEIC, BMP, or SVG to JPG, PNG, or WEBP',
    ar_subtitle: 'تحويل جميع صيغ الصور إلى JPG أو PNG أو WEBP من شاشة واحدة',
    ext: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'bmp', 'svg'],
    out: 'png',
    group: 'images',
    multiple: false,
    min: 1,
  },
  {
    slug: 'image-enhance-edit',
    title: 'Enhance & Edit Image (AI)',
    ar: 'تحسين وتعديل الصور بالذكاء الاصطناعي',
    subtitle: 'AI auto-enhance, upscale, denoise, crop, rotate, color filters, and draw/text editor',
    ar_subtitle: 'تحسين تلقائي ذكي ورفع الدقة وإزالة التشويش مع قص وتدوير وفلاتر ورسم ونصوص',
    ext: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'bmp', 'tiff', 'tif'],
    out: 'png',
    group: 'images',
    multiple: false,
    min: 1,
  },
];

export function fmt(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / 1024 ** idx;
  return `${val < 10 && idx > 0 ? val.toFixed(1) : Math.round(val)} ${units[idx]}`;
}

export async function fetchTools(): Promise<{ tools: Tool[]; live: boolean }> {
  try {
    const [toolsRes, healthRes] = await Promise.all([
      fetch('/api/tools'),
      fetch('/api/health').catch(() => null),
    ]);
    if (healthRes && healthRes.ok) {
      const health = (await healthRes.json()) as { max_upload_mb?: number; ai_available?: boolean };
      if (typeof health.max_upload_mb === 'number' && health.max_upload_mb > 0) {
        MAX_MB = health.max_upload_mb;
      }
      if (typeof health.ai_available === 'boolean') {
        AI_AVAILABLE = health.ai_available;
      }
    }
    if (!toolsRes.ok) {
      return { tools: SAMPLE_TOOLS, live: false };
    }
    const tools = (await toolsRes.json()) as Tool[];
    return { tools, live: true };
  } catch {
    return { tools: SAMPLE_TOOLS, live: false };
  }
}

function parseHeaderFilename(xhr: XMLHttpRequest, fallback: string): string {
  const xName = xhr.getResponseHeader('X-Output-Name');
  if (xName) {
    try {
      return decodeURIComponent(xName);
    } catch {
      return xName;
    }
  }
  const disp = xhr.getResponseHeader('Content-Disposition') || '';
  const utfMatch = disp.match(/filename\*=UTF-8''([^;]+)/i);
  if (utfMatch?.[1]) {
    try {
      return decodeURIComponent(utfMatch[1]);
    } catch {
      return utfMatch[1];
    }
  }
  const basicMatch = disp.match(/filename="?([^";]+)"?/i);
  return basicMatch?.[1] || fallback;
}

const UPGRADE_CODES = new Set(['limit_daily', 'limit_file_size', 'limit_files', 'pro_tool', 'auth_required']);

/** Tell the account UI that a request was refused because of the user's plan. */
function signalPlanLimit(code?: string) {
  if (code && UPGRADE_CODES.has(code) && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('pdfgo:upgrade', { detail: { code } }));
  }
}

export function convert(
  slug: string,
  files: File[],
  opts: Opts,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal
): Promise<{ blob: Blob; name: string; note?: string }> {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    fd.append('slug', slug);
    files.forEach((f) => fd.append('files', f));
    const keys: Array<keyof Opts> = [
      'ranges',
      'compression',
      'quality',
      'dpi',
      'ocr_lang',
      'password',
      'owner_password',
      'watermark_text',
      'watermark_opacity',
      'watermark_position',
      'page_order',
      'page_number_pos',
      'page_number_format',
      'page_number_start',
      'annotations',
      'target_format',
      'image_edits',
    ];
    for (const k of keys) {
      const val = opts[k];
      if (val !== undefined && val !== '') {
        fd.append(k, String(val));
      }
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/convert');
    xhr.responseType = 'blob';

    const onAbort = () => {
      xhr.abort();
      reject(new Error('Cancelled'));
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0 && onProgress) {
        onProgress(Math.min(1, ev.loaded / ev.total));
      }
    };

    xhr.onload = async () => {
      signal?.removeEventListener('abort', onAbort);
      const blob = xhr.response instanceof Blob ? xhr.response : new Blob();
      if (xhr.status >= 200 && xhr.status < 300) {
        if (onProgress) onProgress(1);
        const rawNote = xhr.getResponseHeader('X-Pdfgo-Note');
        let note: string | undefined;
        if (rawNote) {
          try {
            note = decodeURIComponent(rawNote);
          } catch {
            note = rawNote;
          }
        }
        resolve({ blob, name: parseHeaderFilename(xhr, `${slug}-result`), note });
        return;
      }
      let msg = `Conversion failed (${xhr.status})`;
      try {
        const text = await blob.text();
        const parsed = JSON.parse(text) as { detail?: string; code?: string };
        if (parsed?.detail) msg = parsed.detail;
        signalPlanLimit(parsed?.code);
      } catch {
        // keep default message
      }
      reject(new Error(msg));
    };

    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('Network error while uploading file'));
    };

    xhr.send(fd);
  });
}

export async function analyzePdfWithAi(params: {
  file: File;
  task: 'summarize' | 'qa' | 'extract' | 'translate';
  question?: string;
  targetLang?: string;
  uiLang: 'en' | 'ar';
  signal?: AbortSignal;
}): Promise<{ answer: string; pageCount: number; usedVisionFallback: boolean }> {
  const fd = new FormData();
  fd.append('file', params.file);
  fd.append('task', params.task);
  fd.append('ui_lang', params.uiLang);
  if (params.question) fd.append('question', params.question);
  if (params.targetLang) fd.append('target_lang', params.targetLang);

  const res = await fetch('/api/ai/pdf', {
    method: 'POST',
    body: fd,
    signal: params.signal,
  });
  const data = (await res.json()) as {
    code?: string;
    detail?: string;
    answer?: string;
    pageCount?: number;
    usedVisionFallback?: boolean;
  };
  if (!res.ok) {
    signalPlanLimit(data.code);
    throw new Error(data.detail || `AI analysis failed (${res.status})`);
  }
  return {
    answer: data.answer || '',
    pageCount: data.pageCount || 1,
    usedVisionFallback: Boolean(data.usedVisionFallback),
  };
}

export interface AiImageTuneResult {
  autoEnhance: boolean;
  denoise: boolean;
  upscale: 1 | 1.5 | 2;
  brightness: number;
  contrast: number;
  saturation: number;
  sharpen: number;
  filter: 'none' | 'vivid' | 'warm' | 'cool' | 'grayscale' | 'sepia';
  summary: string;
}

export async function tuneImageWithAi(params: {
  file: File;
  uiLang: 'en' | 'ar';
  signal?: AbortSignal;
}): Promise<AiImageTuneResult> {
  const fd = new FormData();
  fd.append('file', params.file);
  fd.append('ui_lang', params.uiLang);

  const res = await fetch('/api/ai/image-tune', {
    method: 'POST',
    body: fd,
    signal: params.signal,
  });
  const data = (await res.json()) as Partial<AiImageTuneResult> & { detail?: string; code?: string };
  if (!res.ok) {
    signalPlanLimit(data.code);
    throw new Error(data.detail || `AI image analysis failed (${res.status})`);
  }
  return {
    autoEnhance: Boolean(data.autoEnhance),
    denoise: Boolean(data.denoise),
    upscale: data.upscale === 2 ? 2 : data.upscale === 1.5 ? 1.5 : 1,
    brightness: Number(data.brightness) || 0,
    contrast: Number(data.contrast) || 0,
    saturation: Number(data.saturation) || 0,
    sharpen: Number(data.sharpen) || 0,
    filter: (data.filter as AiImageTuneResult['filter']) || 'none',
    summary: data.summary || '',
  };
}

export async function streamChatWithAi(params: {
  message: string;
  sessionId?: string;
  uiLang: 'en' | 'ar';
  currentTool?: { slug: string; title: string };
  onDelta: (delta: string) => void;
  signal?: AbortSignal;
}): Promise<{ sessionId?: string }> {
  const res = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: params.message,
      sessionId: params.sessionId,
      ui_lang: params.uiLang,
      currentTool: params.currentTool,
    }),
    signal: params.signal,
  });

  if (!res.ok) {
    let msg = `Chat failed (${res.status})`;
    let code: string | undefined;
    try {
      const text = await res.text();
      const parsed = JSON.parse(text) as { detail?: string; code?: string };
      if (parsed?.detail) msg = parsed.detail;
      code = parsed?.code;
    } catch {
      // keep default error
    }
    signalPlanLimit(code);
    throw new Error(msg);
  }

  if (!res.body) {
    throw new Error('Streaming response body is unavailable.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sessionId = params.sessionId;

  const processBlock = (block: string) => {
    for (const line of block.split('\n')) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload) continue;
      const evt = JSON.parse(payload) as {
        delta?: string;
        done?: boolean;
        sessionId?: string;
        error?: string;
      };
      if (evt.error) {
        throw new Error(evt.error);
      }
      if (evt.delta) {
        params.onDelta(evt.delta);
      }
      if (evt.done && evt.sessionId) {
        sessionId = evt.sessionId;
      }
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';
    for (const block of blocks) {
      if (block.trim()) processBlock(block);
    }
  }

  buffer += decoder.decode().replace(/\r\n/g, '\n');
  if (buffer.trim()) {
    for (const block of buffer.split('\n\n')) {
      if (block.trim()) processBlock(block);
    }
  }

  return { sessionId };
}

export interface AiToolAdvisorResult {
  summary: string;
  advice: string;
  recommendedToolSlug: string;
  recommendedToolLabel: string;
  suggestedPreset: {
    compression?: 'low' | 'medium' | 'high';
    ocr_lang?: 'ara+eng' | 'ara+eng+fra' | 'ara' | 'eng' | 'fra';
    dpi?: number;
    quality?: number;
    target_format?: 'png' | 'jpg' | 'webp';
    watermark_text?: string;
  };
  isScannedPdf: boolean;
  hasArabic: boolean;
  pageCount?: number;
}

export async function adviseFilesWithAi(params: {
  files: File[];
  toolSlug?: string;
  uiLang: 'en' | 'ar';
  signal?: AbortSignal;
}): Promise<AiToolAdvisorResult> {
  const fd = new FormData();
  params.files.slice(0, 10).forEach((f) => fd.append('files', f));
  if (params.toolSlug) fd.append('tool_slug', params.toolSlug);
  fd.append('ui_lang', params.uiLang);

  const res = await fetch('/api/ai/advise', {
    method: 'POST',
    body: fd,
    signal: params.signal,
  });
  const data = (await res.json()) as Partial<AiToolAdvisorResult> & { detail?: string; code?: string };
  if (!res.ok) {
    signalPlanLimit(data.code);
    throw new Error(data.detail || `AI file analysis failed (${res.status})`);
  }
  return {
    summary: data.summary || '',
    advice: data.advice || '',
    recommendedToolSlug: data.recommendedToolSlug || params.toolSlug || 'pdf-compress',
    recommendedToolLabel: data.recommendedToolLabel || '',
    suggestedPreset: data.suggestedPreset || {},
    isScannedPdf: Boolean(data.isScannedPdf),
    hasArabic: Boolean(data.hasArabic),
    pageCount: data.pageCount,
  };
}


