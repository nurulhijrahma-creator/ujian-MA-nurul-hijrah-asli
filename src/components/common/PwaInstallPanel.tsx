import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download, Smartphone, Share, X, Copy, Check } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export const PwaInstallPanel: React.FC = () => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [showIOSModal, setShowIOSModal] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const currentUrl = typeof window !== 'undefined' ? window.location.origin : '';

  useEffect(() => {
    if (currentUrl) {
      QRCode.toDataURL(currentUrl, {
        width: 148,
        margin: 1,
        color: { dark: '#064e3b', light: '#ffffff' },
      })
        .then((url) => setQrDataUrl(url))
        .catch(() => {});
    }

    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(standalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handlePrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handlePrompt);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handlePrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, [currentUrl]);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const res = await deferredPrompt.userChoice;
      if (res.outcome === 'accepted') {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
      return;
    }
    if (isIOS) {
      setShowIOSModal(true);
      return;
    }
    setShowIOSModal(true);
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(currentUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <section
      aria-label="Install Aplikasi CBT di HP"
      className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm"
    >
      <div className="flex flex-col sm:flex-row items-center gap-6">
        <div className="shrink-0 flex flex-col items-center">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-2.5">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="QR Code menuju aplikasi CBT MA Nurul Hijrah"
                className="h-32 w-32 rounded-lg object-contain bg-white"
              />
            ) : (
              <div className="h-32 w-32 rounded-lg bg-slate-100 flex items-center justify-center text-xs text-slate-500">
                Memuat QR...
              </div>
            )}
          </div>
          <span className="mt-2 text-xs font-medium text-slate-500">
            Scan QR dari kamera HP
          </span>
        </div>

        <div className="flex-1 text-center sm:text-left">
          <div className="flex items-center justify-center sm:justify-start gap-2 text-emerald-900">
            <Smartphone className="h-5 w-5 text-emerald-700" aria-hidden="true" />
            <h2 className="text-lg font-bold text-slate-900">
              Install Aplikasi CBT di HP
            </h2>
          </div>
          <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
            Tambahkan aplikasi ujian ini ke layar utama HP siswa (Android / iPhone) agar dapat
            dibuka langsung seperti aplikasi resmi, hemat kuota, dan selalu memuat jadwal terbaru.
          </p>

          <ol className="mt-3 space-y-1 text-xs sm:text-sm text-slate-600">
            <li>
              <strong className="text-slate-800">1. Android (Chrome):</strong> Ketuk menu titik tiga{' '}
              <span className="font-mono text-slate-700">⋮</span> lalu pilih{' '}
              <strong className="text-emerald-800">Tambahkan ke Layar Utama / Install App</strong>.
            </li>
            <li>
              <strong className="text-slate-800">2. iPhone / iPad (Safari):</strong> Ketuk tombol{' '}
              <strong className="text-emerald-800">Share</strong> lalu pilih{' '}
              <strong className="text-emerald-800">Add to Home Screen</strong>.
            </li>
          </ol>

          <div className="mt-4 flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
            {!isInstalled && (
              <button
                type="button"
                onClick={handleInstallClick}
                className="inline-flex items-center gap-2 rounded-lg bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#065f46] transition-colors min-h-[44px]"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>{deferredPrompt ? 'Install Aplikasi Sekarang' : 'Panduan Install di HP'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleCopyUrl}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors min-h-[44px]"
            >
              {copiedUrl ? (
                <>
                  <Check className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <span className="text-emerald-800">Tautan Disalin</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  <span>Salin Tautan Ujian</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {showIOSModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl border border-slate-200">
            <div className="flex items-center justify-between">
              <h3 id="pwa-guide-title" className="text-lg font-bold text-slate-900">
                Cara Install CBT di Layar Utama HP
              </h3>
              <button
                type="button"
                aria-label="Tutup panduan"
                onClick={() => setShowIOSModal(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm text-slate-600">
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-emerald-900">
                <p className="font-semibold">Untuk HP Android (Google Chrome):</p>
                <p className="mt-1">
                  Buka alamat <span className="font-mono text-xs break-all">{currentUrl}</span> di Chrome, ketuk ikon menu <strong>⋮</strong> di pojok kanan atas, lalu pilih <strong>Install aplikasi</strong>.
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-slate-800">
                <p className="font-semibold flex items-center gap-1.5">
                  <Share className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  Untuk iPhone / iPad (Safari):
                </p>
                <p className="mt-1">
                  Ketuk tombol <strong>Bagikan (Share)</strong> di bilah bawah Safari, gulir ke bawah, lalu ketuk <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowIOSModal(false)}
              className="mt-5 w-full rounded-lg bg-[#047857] py-2.5 text-sm font-semibold text-white hover:bg-[#065f46]"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
