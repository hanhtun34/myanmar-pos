import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Auto-update service worker for offline PWA support (safe inside iframe previews)
if (typeof window !== 'undefined' && 'serviceWorker' in navigator && window.isSecureContext) {
  try {
    registerSW({
      immediate: true,
      onRegisterError() {
        // Ignored when host iframe/scope restricts service worker registration
      },
    });
  } catch {
    // Ignore synchronous registration restrictions in embedded previews
  }
}

createRoot(document.getElementById('root')!).render(<App />);
