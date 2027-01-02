// src/frontend_src/main.tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import { pairFromLink } from './utilities/deviceAuthorization'; // Must load before anything calls the server.
import { isServerAvailable } from './utilities/serverAvailability';
import './main.css';

const isOverlayWindow = new URLSearchParams(window.location.search).get('overlay') === 'true';
const isTauri = '__TAURI_INTERNALS__' in window;

if (isOverlayWindow) {
  document.getElementById('splash')?.remove();
  document.documentElement.classList.add('overlay-mode');
  document.body.classList.add('overlay-mode');
  document.documentElement.style.background = 'transparent';
  document.body.style.background = 'transparent';
}

/** The desktop app starts its own backend, so wait for it before anything reads saved data. */
async function waitForBackend(): Promise<void> {
  const started = Date.now();
  while (!(await isServerAvailable(true))) {
    const status = document.getElementById('splash-status');
    if (status && Date.now() - started > 30000) {
      status.textContent = 'The backend is taking unusually long to start. Try restarting the app.';
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

// A pairing link opened in a tab that already shows the app only changes the hash.
window.addEventListener('hashchange', () => {
  if (window.location.hash.startsWith('#pair=')) window.location.reload();
});

// Loaded on demand so the splash can paint first, and each window only loads what it shows.
async function loadView(pairingError: string | null): Promise<React.ReactNode> {
  if (isOverlayWindow) {
    const { CompanionOverlay } = await import('./components/CompanionOverlay');
    return <CompanionOverlay />;
  }
  const [{ default: App }, { ToastProvider, useToast }, { ToastContainer }] = await Promise.all([
    import('./components/App'),
    import('./contexts/ToastContext'),
    import('./components/ToastContainer'),
  ]);
  function PairingNotice() {
    const { addToast } = useToast();
    const shown = React.useRef(false);
    React.useEffect(() => {
      if (pairingError && !shown.current) addToast(pairingError, 'error');
      shown.current = true;
    }, [addToast]);
    return null;
  }
  return (
    <ToastProvider>
      <PairingNotice />
      <App />
      <ToastContainer />
    </ToastProvider>
  );
}

async function start(): Promise<void> {
  const pairingError = await pairFromLink();
  if (isTauri) await waitForBackend();
  if (!isOverlayWindow) {
    const { startReplicaSync } = await import('./utilities/replicaSync');
    await startReplicaSync().catch((error) => console.warn('[replicaSync] Could not start:', error));
  }
  const view = await loadView(pairingError);
  ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode>{view}</React.StrictMode>);
}

void start();