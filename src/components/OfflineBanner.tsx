import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineBanner: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="sync-pill-cool fixed bottom-16 lg:bottom-4 left-4 z-[60] flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold shadow-lg"
    >
      <span className="mat-ico-chip w-6 h-6 rounded-lg">
        <WifiOff className="w-3.5 h-3.5 shrink-0" />
      </span>
      <span>Offline မုဒ် — စက်တွင်းဒေတာဖြင့် ရောင်းချနေပါသည်</span>
    </div>
  );
};
