import { useEffect, useRef } from 'react';
import { ExternalLink } from 'lucide-react';

const NATIVE_SCRIPT_SRC = 'https://bauval.org/21/c43bcf6a18abac0aff71de5391cd238a';
const DIRECT_LINK_URL = 'https://araplhn.org/4/2be068ff4a5c159842fcb203e26e0fcf';

const BANNER_468_SRCDOC = `<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:0;overflow:hidden;display:flex;justify-content:center;align-items:center;background:transparent;">
<script>
atOptions = {
  'key' : 'cfe09eabf941dea904648cabd1077e3e',
  'format' : 'iframe',
  'height' : 60,
  'width' : 468,
  'params' : {}
};
</script>
<script data-cfasync="false" src="https://bauval.org/22/cfe09eabf941dea904648cabd1077e3e"></script>
</body>
</html>`;

export function Banner468Ad() {
  return (
    <div className="mx-auto flex w-full max-w-[468px] items-center justify-center overflow-hidden rounded-md border border-line/70 bg-surface">
      <iframe
        title="Sponsored banner"
        srcDoc={BANNER_468_SRCDOC}
        width={468}
        height={60}
        loading="lazy"
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-top-navigation-by-user-activation"
        className="block h-[60px] w-[468px] max-w-full border-0"
      />
    </div>
  );
}

export function NativeAdSlot() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = '';

    const container = document.createElement('div');
    container.id = 'container-c43bcf6a18abac0aff71de5391cd238a';

    const script = document.createElement('script');
    script.async = true;
    script.setAttribute('fetchpriority', 'high');
    script.setAttribute('data-cfasync', 'false');
    script.src = NATIVE_SCRIPT_SRC;

    host.appendChild(script);
    host.appendChild(container);

    return () => {
      host.innerHTML = '';
    };
  }, []);

  return <div ref={hostRef} className="w-full min-h-[24px]" />;
}

export function AdSection({ lang }: { lang: 'en' | 'ar' }) {
  const isAr = lang === 'ar';
  return (
    <aside
      aria-label={isAr ? 'إعلانات ممولة' : 'Sponsored advertisements'}
      className="mx-auto mt-8 w-full max-w-5xl rounded-lg border border-line bg-surface/80 p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-muted">
        <span>{isAr ? 'إعلان' : 'Advertisement'}</span>
        <a
          href={DIRECT_LINK_URL}
          target="_blank"
          rel="noopener noreferrer sponsored"
          className="inline-flex items-center gap-1 text-accent hover:underline"
        >
          <span>{isAr ? 'رابط ممول' : 'Sponsored link'}</span>
          <ExternalLink size={12} />
        </a>
      </div>
      <div className="space-y-3">
        <Banner468Ad />
        <NativeAdSlot />
      </div>
    </aside>
  );
}
