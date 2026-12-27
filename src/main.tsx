import { language } from './lib/i18n';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initAccounts, syncProgress } from './lib/storage';
import { whenPlayerCloses } from './lib/native';
import { initTv } from './lib/tv';
import { initVoice, watchChannel } from './lib/voice';
import { initReminders } from './lib/reminders';
import { initUpdate } from './lib/update';
import './styles.css';

// Load the saved Xtream account first, so the app opens straight on the
// channels instead of flashing the login screen.
document.documentElement.lang = language;
initTv();
initVoice();
initReminders((id) => void watchChannel(id));
initUpdate();
syncProgress();
whenPlayerCloses(syncProgress);
initAccounts().finally(() => {
  // No StrictMode: its double mount would open two connections to the IPTV
  // server at once, which many providers (1 connection max) refuse.
  createRoot(document.getElementById('root')!).render(<App />);
});
