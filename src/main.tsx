import { initLanguage } from './lib/i18n';

// Module-level navigation and remote labels are resolved when the app loads.
void initLanguage().then(() => import('./start'));
