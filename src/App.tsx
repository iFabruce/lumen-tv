import { Portal } from './lib/portal';
import { Playlist } from './lib/playlist';
import { translate } from './lib/i18n';
import { useEffect, useMemo, useState } from 'react';
import { Xtream } from './lib/xtream';
import { accountsStore, useStore, useUi } from './lib/storage';
import { Icon, Mark, type IconName } from './components/Icon';
import { Toaster } from './components/Toaster';
import { Login } from './views/Login';
import { HomeView } from './views/HomeView';
import { LiveView } from './views/LiveView';
import { GuideView } from './views/GuideView';
import { MoviesView } from './views/MoviesView';
import { SeriesView } from './views/SeriesView';
import { SportView } from './views/SportView';
import { Ambient } from './components/Ambient';
import { AccountNotice } from './components/AccountNotice';
import { UpdatePrompt } from './components/UpdatePrompt';
import { RemotePairing } from './views/RemotePairing';
import { SettingsModal } from './views/Settings';
import { setVoiceHost, type Tab } from './lib/voice';
import { updateStore } from './lib/update';
import { bridge, isNative, isTv, updater } from './lib/native';
import { enterPage } from './lib/tv';

const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'home', label: translate('Accueil', 'Home'), icon: 'home' },
  { id: 'live', label: translate('Direct', 'Live TV'), icon: 'tv' },
  { id: 'guide', label: translate('Guide TV', 'TV guide'), icon: 'guide' },
  { id: 'sport', label: translate('Matchs', 'Sports'), icon: 'ball' },
  { id: 'movies', label: translate('Films', 'Movies'), icon: 'film' },
  { id: 'series', label: translate('Séries', 'Series'), icon: 'layers' },
];

export default function App() {
  const [accs] = useStore(accountsStore);
  const active = accs.list.find((a) => a.id === accs.activeId);
  const api = useMemo(() => (active ? (active.source === 'portal' ? new Portal(active) : active.source ? new Playlist(active) : new Xtream(active)) : null), [active]);
  return (
    <>
      <Ambient />
      {api ? <Shell key={api.acc.id} api={api} /> : <Login />}
      <UpdatePrompt />
      <Toaster />
    </>
  );
}

function Shell({ api }: { api: Xtream }) {
  const [saved, setTab] = useUi('tab', 'home');
  // The TV opens on the home page, like any streaming app.
  const [fresh, setFresh] = useState(isTv);
  const tab = api.acc.source ? 'live' : fresh ? 'home' : saved;
  const go = (t: string) => {
    setFresh(false);
    setTab(t);
    enterPage();
  };
  useEffect(enterPage, []);
  const [settings, setSettings] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [update] = useStore(updateStore);

  useEffect(() => {
    setVoiceHost({
      api,
      open: (t) => {
        // Closes whatever dialog is open (film page, settings) before moving on.
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        setFresh(false);
        setTab(t);
      },
    });
    return () => setVoiceHost(null);
  }, [api, setTab]);

  return (
    <div className="app">
      <nav className="rail" aria-label={translate("Menu principal", 'Main menu')}>
        <div className="rail-brand">
          <Mark size={30} />
          <span>lumen</span>
        </div>
        <div className="rail-tabs">
          {TABS.filter((t) => !api.acc.source || t.id === 'live').map((t) => (
            <button
              key={t.id}
              data-tab={t.id}
              aria-label={t.label}
              className={`rail-btn ${tab === t.id ? 'active' : ''}`}
              aria-current={tab === t.id ? 'page' : undefined}
              onClick={() => go(t.id)}
            >
              <Icon name={t.icon} size={22} />
              <span>{t.label}</span>
            </button>
          ))}
        </div>
        {update.state === 'ready' && (
          <button className="rail-btn update" aria-label={translate("Mettre à jour", 'Update')} onClick={() => updater!.installUpdate()}>
            <Icon name="download" size={22} />
            <span>{translate('Mettre à jour', 'Update')}</span>
          </button>
        )}
        {isNative && (
          <button className="rail-btn phone" aria-label={isTv ? translate('Connecter un téléphone', 'Pair a phone') : translate('Télécommande TV', 'TV remote')} onClick={() => (isTv ? setPairing(true) : bridge!.openRemote())}>
            <Icon name="phone" size={22} />
            <span>{isTv ? translate('Téléphone', 'Phone') : translate('Télécommande', 'Remote')}</span>
          </button>
        )}
        <button className="rail-btn" aria-label={translate("Réglages", 'Settings')} onClick={() => setSettings(true)}>
          <Icon name="settings" size={22} />
          <span>{translate('Réglages', 'Settings')}</span>
        </button>
      </nav>
      <main className="main" key={tab}>
        {tab === 'home' && <HomeView api={api} onOpen={go} />}
        {tab === 'live' && <LiveView api={api} />}
        {tab === 'guide' && <GuideView api={api} />}
        {tab === 'sport' && <SportView api={api} />}
        {tab === 'movies' && <MoviesView api={api} />}
        {tab === 'series' && <SeriesView api={api} />}
      </main>
      <AccountNotice api={api} />
      {pairing && <RemotePairing onClose={() => setPairing(false)} />}
      {settings && <SettingsModal api={api} onClose={() => setSettings(false)} />}
    </div>
  );
}
