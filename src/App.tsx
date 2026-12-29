import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { OfflineBanner } from './components/OfflineBanner';
import { PWAInstallButton } from './components/PWAInstallButton';
import { mountPosEngine } from './pos/posEngine';
import { POS_BODY_HTML } from './pos/posTemplate';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(err: Error): ErrorBoundaryState {
    return { hasError: true, message: err?.message || 'Unknown error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-lg max-w-sm w-full p-6 text-center space-y-4">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center font-bold text-xl">
              !
            </div>
            <div className="space-y-1">
              <h1 className="text-base font-bold text-slate-900">မြန်မာ POS ဖွင့်ရာတွင် အခက်အခဲဖြစ်နေပါသည်</h1>
              <p className="text-xs text-slate-600 leading-relaxed">
                သင့်ဆိုင်ဒေတာများကို မဖျက်ပါ။ ပြန်လည်စမ်းသပ်ရန် အောက်ပါခလုတ်ကို နှိပ်ပါ။
              </p>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold"
            >
              ပြန်လည်စမ်းသပ်မည်
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function PosShell() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [bootStatus, setBootStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [bootError, setBootError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [slots, setSlots] = useState<{
    login: HTMLElement | null;
    header: HTMLElement | null;
    settings: HTMLElement | null;
  }>({ login: null, header: null, settings: null });

  const retryBoot = useCallback(() => {
    setBootError('');
    setBootStatus('loading');
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let dispose: (() => void) | undefined;
    try {
      host.innerHTML = POS_BODY_HTML;
      setSlots({
        login: host.querySelector('#pwa-install-slot-login'),
        header: host.querySelector('#pwa-install-slot-header'),
        settings: host.querySelector('#pwa-install-slot-settings'),
      });
      dispose = mountPosEngine();
      setBootStatus('ready');
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'POS စနစ် စတင်၍မရပါ');
      setBootStatus('error');
    }
    return () => {
      try {
        dispose?.();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [attempt]);

  return (
    <>
      <div
        ref={hostRef}
        className={bootStatus === 'ready' ? 'min-h-screen flex flex-col' : 'hidden'}
      />
      {bootStatus === 'loading' && (
        <div
          id="app-loading-screen"
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-50 p-6 text-center"
        >
          <div className="max-w-xs space-y-3">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-600 text-white flex items-center justify-center font-bold text-lg shadow-lg">
              POS
            </div>
            <p className="text-base font-bold text-slate-900">မြန်မာ POS ဖွင့်နေပါသည်...</p>
            <p className="text-xs text-slate-500">ခေတ္တစောင့်ဆိုင်းပေးပါ။</p>
          </div>
        </div>
      )}
      {bootStatus === 'error' && (
        <div
          id="app-error-screen"
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-50 p-6"
        >
          <div className="bg-white border border-slate-200 rounded-2xl shadow-lg max-w-sm w-full p-6 text-center space-y-4">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center font-bold text-xl">
              !
            </div>
            <div className="space-y-1.5">
              <h1 className="text-base font-bold text-slate-900">စနစ်ဖွင့်ရာတွင် အမှားဖြစ်ပွားပါသည်</h1>
              <p className="text-xs text-slate-600 leading-relaxed">
                သင့်ဒေတာများ လုံခြုံစွာ ရှိနေပါသည်။ ပြန်လည်စမ်းသပ်ပေးပါ။
              </p>
              {bootError && (
                <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 break-words">
                  {bootError}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={retryBoot}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold"
            >
              ပြန်လည်စမ်းသပ်မည်
            </button>
          </div>
        </div>
      )}
      {bootStatus === 'ready' && slots.login && createPortal(<PWAInstallButton />, slots.login)}
      {bootStatus === 'ready' && slots.header && createPortal(<PWAInstallButton />, slots.header)}
      {bootStatus === 'ready' && slots.settings && createPortal(<PWAInstallButton />, slots.settings)}
      <OfflineBanner />
    </>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <PosShell />
    </AppErrorBoundary>
  );
}
