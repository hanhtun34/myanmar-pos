import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => {
          void install();
        }}
        className="action-ico-btn sync-pill-cool inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold shadow-xs"
        title="ဖုန်း / ကွန်ပျူတာတွင် App အဖြစ် ထည့်သွင်းမည်"
      >
        <span className="mat-ico-chip w-5 h-5 rounded-md">
          <Download className="w-3 h-3" />
        </span>
        <span>App ထည့်သွင်းမည်</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="action-ico-btn sync-pill-cool inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold"
        >
          <span className="mat-ico-chip w-5 h-5 rounded-md">
            <Share className="w-3 h-3" />
          </span>
          <span>iOS ထည့်သွင်းနည်း</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          >
            <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  iPhone / iPad တွင် App အဖြစ် ထည့်နည်း
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="ပိတ်မည်"
                  className="action-ico-btn p-1 rounded-lg hover:bg-slate-100 text-slate-500"
                >
                  <span className="mat-ico-chip mat-ico-silver w-7 h-7 rounded-lg">
                    <X className="w-3.5 h-3.5" />
                  </span>
                </button>
              </div>
              <ol className="text-xs text-slate-700 space-y-2 leading-relaxed list-decimal list-inside">
                <li>
                  Safari အောက်ခြေရှိ <strong>Share</strong> ခလုတ်ကို နှိပ်ပါ။
                </li>
                <li>
                  <strong>Add to Home Screen</strong> ကို ရွေးချယ်ပါ။
                </li>
                <li>
                  <strong>Add</strong> ကို နှိပ်လိုက်လျှင် Offline အသုံးပြုနိုင်သော{' '}
                  <strong>မြန်မာ POS</strong> App ပေါ်လာပါမည်။
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full rounded-xl bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                နားလည်ပါပြီ
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
