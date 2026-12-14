import { useEffect, useState, type ButtonHTMLAttributes } from 'react';
import { FileText, Image as Img, FileArchive, FileSpreadsheet, File as F, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';

export const cx = (...a: (string | false | undefined)[]) => a.filter(Boolean).join(' ');

export function Btn({ v = 'primary', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { v?: 'primary' | 'ghost' | 'danger' }) {
  const s = {
    primary: 'bg-accent text-white hover:opacity-90',
    ghost: 'border border-line hover:bg-hover',
    danger: 'border border-line text-red-600 hover:bg-red-500/10',
  }[v];
  return (
    <button
      {...p}
      className={cx(
        'inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-md px-3.5 text-sm font-medium transition active:scale-[.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40',
        s,
        className
      )}
    />
  );
}

export function FileIcon({ ext }: { ext: string }) {
  const e = ext.toLowerCase();
  const I =
    e === 'pdf' || ['doc', 'docx', 'txt', 'rtf', 'md'].includes(e)
      ? FileText
      : ['jpg', 'jpeg', 'png', 'webp', 'heic', 'svg', 'bmp'].includes(e)
        ? Img
        : ['zip'].includes(e)
          ? FileArchive
          : ['xls', 'xlsx', 'csv'].includes(e)
            ? FileSpreadsheet
            : F;
  const c =
    e === 'pdf'
      ? 'text-red-600 bg-red-500/10'
      : I === Img
        ? 'text-emerald-600 bg-emerald-500/10'
        : I === FileSpreadsheet
          ? 'text-green-600 bg-green-500/10'
          : 'text-accent bg-accent/10';
  return (
    <span className={cx('grid size-9 shrink-0 place-items-center rounded-md', c)} title={e.toUpperCase()}>
      <I size={18} />
    </span>
  );
}

export function Status({ s, lang = 'en' }: { s: 'done' | 'error' | 'running'; lang?: 'en' | 'ar' }) {
  const isAr = lang === 'ar';
  const m = {
    done: [isAr ? 'مكتمل' : 'Done', 'text-emerald-600 bg-emerald-500/10', CheckCircle2],
    error: [isAr ? 'فشل' : 'Failed', 'text-red-600 bg-red-500/10', AlertCircle],
    running: [isAr ? 'قيد المعالجة' : 'Processing', 'text-accent bg-accent/10', Loader2],
  } as const;
  const [t, c, I] = m[s];
  return (
    <span className={cx('inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium', c, 'rounded px-1.5 py-0.5')}>
      <I size={12} className={s === 'running' ? 'animate-spin' : ''} />
      {t}
    </span>
  );
}

export const toast = (m: string, error = false) =>
  window.dispatchEvent(new CustomEvent('toast', { detail: { m, error } }));

export function Toaster() {
  const [t, set] = useState<{ id: number; m: string; error: boolean }[]>([]);
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail;
      const id = Date.now() + Math.random();
      set((x) => [...x, { id, ...d }]);
      setTimeout(() => set((x) => x.filter((i) => i.id !== id)), 3500);
    };
    window.addEventListener('toast', h);
    return () => window.removeEventListener('toast', h);
  }, []);
  return (
    <div role="status" aria-live="polite" className="fixed bottom-4 end-4 z-50 flex flex-col gap-2">
      {t.map((i) => (
        <div
          key={i.id}
          className={cx(
            'rounded-md border bg-surface px-3.5 py-2.5 text-sm shadow-lg',
            i.error ? 'border-red-500/40 text-red-600' : 'border-line'
          )}
        >
          {i.m}
        </div>
      ))}
    </div>
  );
}

export function Empty({ icon: I, title, text }: { icon: typeof F; title: string; text: string }) {
  return (
    <div className="grid place-items-center rounded-lg border border-dashed border-line px-6 py-14 text-center">
      <I className="mb-3 text-muted" />
      <p className="font-medium">{title}</p>
      <p className="mt-1 text-sm text-muted">{text}</p>
    </div>
  );
}
