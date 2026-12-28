import { translate } from './i18n';
import { bridge } from './native';
import { createStore } from './storage';
import { toast } from './toast';

/** Published by Updater.kt through window.lumenUpdate. */
export interface UpdateState {
  state: 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'installing' | 'permission' | 'error';
  version?: string;
  notes?: string;
  progress?: number;
}
export const updateStore = createStore<UpdateState>('', { state: 'idle' }, false);

export function initUpdate() {
  if (!bridge) return;
  (window as unknown as Record<string, unknown>).lumenUpdate = (s: UpdateState) => {
    updateStore.set(s);
    // Android closes the app to replace it.
    if (s.state === 'installing') toast(translate('Installation en cours. Rouvrez Lumen dans un instant.', 'Installing. Reopen Lumen in a moment.'), 'download');
  };
  updateStore.set(JSON.parse(bridge.updateState()));
  const now = bridge.appVersion();
  const before = localStorage.getItem('lumen.version');
  localStorage.setItem('lumen.version', now);
  if (before && before !== now) window.setTimeout(() => toast(translate(`Lumen est à jour : version ${now}`, "Lumen is up to date (version {0})", now), 'check'), 1500);
}
