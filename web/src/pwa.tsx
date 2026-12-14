import { useEffect, useState } from 'react';
import { Download, Smartphone, WifiOff } from 'lucide-react';
import { Btn } from './ui';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return { isInstallable: !!deferredPrompt, isInstalled, isIOS, install };
}

export function PWAInstallButton({ lang, compact = false }: { lang: 'en' | 'ar'; compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const isAr = lang === 'ar';

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <Btn v={compact ? 'ghost' : 'primary'} onClick={() => void install()} className="whitespace-nowrap shrink-0">
        <Download size={15} />
        {isAr ? 'تثبيت التطبيق' : 'Install app'}
      </Btn>
    );
  }

  if (isIOS) {
    return (
      <>
        <Btn v="ghost" onClick={() => setShowIOSGuide(true)} className="whitespace-nowrap shrink-0">
          <Smartphone size={15} />
          {isAr ? 'تثبيت على iOS' : 'Install on iOS'}
        </Btn>
        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
            <div className="w-full max-w-sm rounded-xl border border-line bg-surface p-5 shadow-xl">
              <h3 className="text-base font-semibold">
                {isAr ? 'تثبيت PDFGO على iPhone / iPad' : 'Install PDFGO on iPhone / iPad'}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">
                {isAr
                  ? '1. اضغط على زر المشاركة (Share) في شريط Safari.\n2. مرر للأسفل واختر "إضافة إلى الشاشة الرئيسية" (Add to Home Screen).'
                  : '1. Tap the Share button in Safari.\n2. Scroll down and tap "Add to Home Screen".'}
              </p>
              <Btn v="ghost" onClick={() => setShowIOSGuide(false)} className="mt-4 w-full">
                {isAr ? 'إغلاق' : 'Close'}
              </Btn>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineIndicator({ lang }: { lang: 'en' | 'ar' }) {
  const [online, setOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const isAr = lang === 'ar';

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  if (online) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 start-4 z-50 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500 px-3 py-1.5 text-xs font-medium text-white shadow-lg"
    >
      <WifiOff size={14} />
      <span>{isAr ? 'وضع عدم الاتصال — التنظيم المحلي متاح، والتحويل يتطلب إنترنت' : 'Offline mode — cached UI active; conversions require connection'}</span>
    </div>
  );
}
