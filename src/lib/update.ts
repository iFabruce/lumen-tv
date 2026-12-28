import { translate } from './i18n';
import { bridge, updater } from './native';
import { createStore } from './storage';
import { toast } from './toast';

/** Published by Updater.kt or desktop/updater.mjs through window.lumenUpdate. */
export interface UpdateState {
  state: 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'installing' | 'permission' | 'error';
  version?: string;
  notes?: string;
  progress?: number;
  /** macOS: to download and put in place by hand. */
  manual?: boolean;
}
export const manualText = () => translate('Téléchargez-la, puis remplacez Lumen dans le dossier Applications.', 'Download it, then replace Lumen in your Applications folder.');
export const updateStore = createStore<UpdateState>('', { state: 'idle' }, false);

export function initUpdate() {
  if (!updater) return;
  (window as unknown as Record<string, unknown>).lumenUpdate = (s: UpdateState) => {
    updateStore.set(s);
    // Android closes the app to replace it; the desktop app comes back by itself.
    if (s.state === 'installing') toast(bridge ? translate('Installation en cours. Rouvrez Lumen dans un instant.', 'Installing. Reopen Lumen in a moment.') : translate('Installation. Lumen va redémarrer.', 'Installing. Lumen will restart.'), 'download');
  };
  updateStore.set(JSON.parse(updater.updateState()));
  const now = updater.appVersion();
  const before = localStorage.getItem('lumen.version');
  localStorage.setItem('lumen.version', now);
  if (before && before !== now) window.setTimeout(() => toast(translate(`Lumen est à jour : version ${now}`, "Lumen is up to date (version {0})", now), 'check'), 1500);
}
