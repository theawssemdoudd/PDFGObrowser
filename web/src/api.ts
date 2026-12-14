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
  pdf_tools: 'PDF Tools',
  to_pdf: 'To PDF',
  from_pdf: 'From PDF',
  images: 'Images',
};

export const GROUPS_AR: Record<string, string> = {
  pdf_tools: 'أدوات PDF',
  to_pdf: 'إلى PDF',
  from_pdf: 'من PDF',
  images: 'الصور',
};

export let MAX_MB = 100;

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
    slug: 'pdf-merge',
    title: 'Merge PDFs',
    ar: 'دمج ملفات PDF',
    subtitle: 'Combine multiple PDF documents in order',
    ar_subtitle: 'دمج عدة ملفات PDF في مستند واحد مرتب',
    ext: ['pdf'],
    out: 'pdf',
    group: 'pdf_tools',
    multiple: true,
    min: 2,
  },
  {
    slug: 'word-to-pdf',
    title: 'Word → PDF',
    ar: 'Word إلى PDF',
    subtitle: 'Convert DOC & DOCX documents preserving layout',
    ar_subtitle: 'تحويل مستندات وورد DOC و DOCX مع الحفاظ على التنسيق',
    ext: ['doc', 'docx'],
    out: 'pdf',
    group: 'to_pdf',
    multiple: false,
    min: 1,
  },
  {
    slug: 'pdf-to-jpg',
    title: 'PDF → JPG',
    ar: 'PDF إلى صور JPG',
    subtitle: 'Render PDF pages as crisp JPG images',
    ar_subtitle: 'تحويل صفحات PDF إلى صور JPG عالية الجودة',
    ext: ['pdf'],
    out: 'jpg',
    group: 'from_pdf',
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
      const health = (await healthRes.json()) as { max_upload_mb?: number };
      if (typeof health.max_upload_mb === 'number' && health.max_upload_mb > 0) {
        MAX_MB = health.max_upload_mb;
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
    if (opts.ranges !== undefined) fd.append('ranges', String(opts.ranges));
    if (opts.compression !== undefined) fd.append('compression', String(opts.compression));
    if (opts.quality !== undefined) fd.append('quality', String(opts.quality));
    if (opts.dpi !== undefined) fd.append('dpi', String(opts.dpi));
    if (opts.ocr_lang !== undefined) fd.append('ocr_lang', String(opts.ocr_lang));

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
        const parsed = JSON.parse(text) as { detail?: string };
        if (parsed?.detail) msg = parsed.detail;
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
