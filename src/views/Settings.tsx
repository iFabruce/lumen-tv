import { clearCache } from '../lib/cache';
import { locale, translate } from '../lib/i18n';
import { useState } from 'react';
import type { Xtream } from '../lib/xtream';
import { useAsync } from '../lib/hooks';
import { accountsStore, settingsStore, useStore } from '../lib/storage';
import { Modal } from '../components/ui';
import { Icon } from '../components/Icon';
import { bridge, isNative, isTv, updater } from '../lib/native';
import { manualText, updateStore, type UpdateState } from '../lib/update';
import { RemotePairing } from './RemotePairing';

const UPDATE_TEXT: Record<UpdateState['state'], (u: UpdateState) => string> = {
  idle: () => translate('Vérifie si une nouvelle version existe.', 'Check for a new version.'),
  checking: () => translate('Recherche…', 'Checking…'),
  latest: () => translate('Vous avez la dernière version.', 'You have the latest version.'),
  downloading: (u) => translate(`Téléchargement de la version ${u.version} : ${u.progress ?? 0} %`, "Downloading version {0}: {1}%", u.version, u.progress ?? 0),
  ready: (u) => u.manual ? `${translate(`La version ${u.version} est disponible.`, 'Version {0} is available.', u.version)} ${manualText()}` : translate(`La version ${u.version} est prête.${u.notes ? ' ' + u.notes : ''}`, "Version {0} is ready.{1}", u.version, u.notes ? ' ' + u.notes : ''),
  installing: () => !bridge ? translate('Installation. Lumen va redémarrer.', 'Installing. Lumen will restart.') : translate('Installation. Lumen se ferme : rouvrez-la dans un instant.', 'Installing. Lumen will close. Reopen it in a moment.'),
  permission: () => translate('Autorisez Lumen à installer des applications, puis réessayez.', 'Allow Lumen to install apps, then try again.'),
  error: () => translate('Mise à jour impossible. Vérifiez la connexion Internet.', 'Update failed. Check your internet connection.'),
};

export function SettingsModal({ api, onClose }: { api: Xtream; onClose: () => void }) {
  const [settings, setSettings] = useStore(settingsStore);
  const [, setAccs] = useStore(accountsStore);
  const auth = useAsync(() => api.auth(), [api]);
  const [refreshError, setRefreshError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [forgotten, setForgotten] = useState(false);
  const [leveling, setLeveling] = useState(() => bridge?.leveler() ?? 'NORMAL');
  const [update] = useStore(updateStore);
  const [auto, setAuto] = useState(() => !!updater?.autoUpdate());
  const u = auth.data?.user_info;
  const exp = u?.exp_date ? new Date(Number(u.exp_date) * 1000) : null;
  const days = exp ? Math.ceil((exp.getTime() - Date.now()) / 86400e3) : null;

  if (pairing) return <RemotePairing onClose={() => setPairing(false)} />;

  return (
    <Modal onClose={onClose} className="settings" label={translate("Réglages", 'Settings')}>
      <h2>{translate('Réglages', 'Settings')}</h2>

      <section className="set-section">
        <h3>{translate('Compte', 'Account')}</h3>
        <div className="set-account">
          <span className="avatar">{api.acc.name[0]?.toUpperCase()}</span>
          <div className="acc-text">
            <b>{api.acc.name}</b>
            <span>
              {api.acc.source === 'portal' ? 'Stalker' : api.acc.source ? 'M3U' : api.acc.username} {api.acc.source !== 'file' && '· ' + new URL(api.acc.server).host}
            </span>
          </div>
        </div>
        {!api.acc.source && <div className="stats">
          <div>
            <span>{translate('Statut', 'Status')}</span>
            <b className={u?.status === 'Active' ? 'ok' : ''}>{auth.loading ? '…' : u?.status === 'Active' ? translate('Actif', 'Active') : (u?.status ?? '—')}</b>
          </div>
          <div>
            <span>{translate('Expiration', 'Expires')}</span>
            <b>{auth.loading ? '…' : exp ? `${exp.toLocaleDateString(locale)}${days != null && days >= 0 ? ` (${days} ${days === 1 ? translate('j', 'day') : translate('j', 'days')})` : ''}` : translate('Illimitée', 'Unlimited')}</b>
          </div>
          <div>
            <span>{translate('Connexions', 'Connections')}</span>
            <b>{auth.loading ? '…' : `${u?.active_cons ?? 0} / ${u?.max_connections ?? '—'}`}</b>
          </div>
        </div>}
      </section>

      {isNative && (
        <section className="set-section">
          <h3>{translate('Télécommande', 'Remote')}</h3>
          {isTv ? (
            <div className="set-row">
              <div>
                <b>{translate('Piloter la TV avec un téléphone', 'Control your TV with a phone')}</b>
                <p>{translate('Navigation, volume, chaînes et commandes vocales, par le Wi-Fi de la maison.', 'Navigate, change channels and adjust the volume over home Wi-Fi using buttons or voice commands.')}</p>
              </div>
              <div className="set-buttons">
                <button className="btn" data-autofocus="" onClick={() => setPairing(true)}>
                  <Icon name="link" size={16} /> {translate('Connecter un téléphone', 'Pair a phone')}
                </button>
                <button
                  className="btn ghost"
                  disabled={forgotten}
                  onClick={() => {
                    bridge!.forgetPhones();
                    setForgotten(true);
                  }}
                >
                  {forgotten ? translate('Téléphones oubliés', 'Phones unpaired') : translate('Oublier les téléphones', 'Unpair all phones')}
                </button>
              </div>
            </div>
          ) : (
            <div className="set-row">
              <div>
                <b>{translate('Télécommande TV', 'TV remote')}</b>
                <p>{translate('Pilotez Lumen sur votre TV depuis ce téléphone. L’app Lumen Télécommande, plus légère, s’ouvre si elle est installée.', 'Control Lumen on your TV from this phone. If installed, the smaller Lumen Remote app will open.')}</p>
              </div>
              <button className="btn" onClick={() => bridge!.openRemote()}>
                <Icon name="tv" size={16} /> {translate('Ouvrir', 'Open')}
              </button>
            </div>
          )}
        </section>
      )}

      <section className="set-section">
        <h3>{translate('Lecture', 'Play')}</h3>
        {!api.acc.source && <div className="set-row">
          <div>
            <b>{translate('Format des chaînes en direct', 'Live TV format')}</b>
            <p>{translate('MPEG-TS démarre plus vite et tient mieux la latence. HLS est plus tolérant aux réseaux instables. L’autre format sert de secours automatique.', 'MPEG-TS starts faster and keeps latency low. HLS handles unstable networks better. Lumen automatically switches formats if playback fails.')}</p>
          </div>
          <div className="segmented">
            {(['ts', 'm3u8'] as const).map((f) => (
              <button key={f} className={settings.liveFormat === f ? 'active' : ''} onClick={() => setSettings((s) => ({ ...s, liveFormat: f }))}>
                {f === 'ts' ? 'MPEG-TS' : 'HLS'}
              </button>
            ))}
          </div>
        </div>}
        {isNative && (
          <div className="set-row">
            <div>
              <b>{translate('Volume équilibré', 'Balanced volume')}</b>
              <p>{translate('Remonte les voix trop basses et retient les scènes d’action, autour du volume que vous avez choisi. Le mode nuit resserre encore l’écart.', 'Boost quiet dialogue and soften loud action scenes. Night mode reduces the difference even more.')}</p>
            </div>
            <div className="segmented">
              {([['OFF', translate('Non', 'Off')], ['NORMAL', translate('Oui', 'On')], ['NIGHT', translate('Nuit', 'Night')]] as const).map(([mode, label]) => (
                <button
                  key={mode}
                  className={leveling === mode ? 'active' : ''}
                  aria-pressed={leveling === mode}
                  onClick={() => {
                    bridge!.setLeveler(mode);
                    setLeveling(mode);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        <Toggle title={translate("Épisode suivant automatique", 'Autoplay next episode')} text={translate("Enchaîne l’épisode suivant à la fin d’un épisode.", 'Play the next episode automatically when the current one ends.')} on={settings.autoNext} onChange={(autoNext) => setSettings((s) => ({ ...s, autoNext }))} />
      </section>

      <section className="set-section">
        <h3>{translate('Confort', 'Preferences')}</h3>
        <Toggle title={translate("Sons de l’interface", 'Interface sounds')} text={translate("Un son discret à chaque déplacement et validation.", 'Play a subtle sound when navigating and selecting items.')} on={settings.sounds} onChange={(sounds) => setSettings((s) => ({ ...s, sounds }))} />
        <Toggle title={translate("Réduire les animations", 'Reduce motion')} text={translate("Transitions immédiates, sans mouvement.", 'Switch screens instantly without animation.')} on={settings.calm} onChange={(calm) => setSettings((s) => ({ ...s, calm }))} />
        {isTv && (
          <div className="set-row">
            <div>
              <b>{translate('Volume maximum à la voix', 'Voice volume limit')}</b>
              <p>{translate('Une commande vocale ne dépassera jamais ce niveau.', 'Voice commands can’t raise the volume above this level.')}</p>
            </div>
            <div className="segmented">
              {[40, 60, 80].map((v) => (
                <button key={v} className={settings.voiceMax === v ? 'active' : ''} aria-pressed={settings.voiceMax === v} onClick={() => setSettings((s) => ({ ...s, voiceMax: v }))}>
                  {v} %
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {updater && (
        <section className="set-section">
          <h3>{translate('Mises à jour', 'Updates')}</h3>
          <Toggle
            title={translate("Mise à jour automatique", 'Automatic updates')}
            text={updater.manualUpdate ? translate('Lumen vous prévient quand une nouvelle version existe.', 'Lumen tells you when a new version is available.') : translate("Lumen télécharge les nouvelles versions et les installe elle-même. Rien à chercher ni à réinstaller.", 'Lumen downloads and installs new versions automatically.')}
            on={auto}
            onChange={(on) => {
              updater!.setAutoUpdate(on);
              setAuto(on);
            }}
          />
          <div className="set-row">
            <div>
              <b>Version {updater.appVersion()}</b>
              <p aria-live="polite">{UPDATE_TEXT[update.state](update)}</p>
            </div>
            <button
              className="btn"
              disabled={['checking', 'downloading', 'installing'].includes(update.state)}
              onClick={() => (['ready', 'permission'].includes(update.state) ? updater!.installUpdate() : updater!.checkUpdate())}
            >
              <Icon name={update.state === 'ready' ? 'download' : 'refresh'} size={16} /> {['ready', 'permission'].includes(update.state) ? update.manual ? translate('Télécharger', 'Download') : translate('Installer', 'Install') : translate('Rechercher', 'Check for updates')}
            </button>
          </div>
        </section>
      )}

      <section className="set-section">
        <h3>{translate('Données', 'Data')}</h3>
        {api.acc.source !== 'file' && <div className="set-row">
          <div>
            <b>{translate('Actualiser les listes', 'Refresh lists')}</b>
            <p>{translate('Les chaînes, films et séries sont gardés 6 h en cache pour un démarrage instantané.', 'Lumen caches channels, movies and series for 6 hours so they load quickly.')}</p>
          </div>
          <button
            className="btn"
            disabled={refreshing}
            onClick={async () => {
              setRefreshing(true);
              try {
                await api.refresh();
                location.reload();
              } catch (error) {
                setRefreshing(false);
                setRefreshError((error as Error).message);
              }
            }}
          >
            <Icon name="refresh" size={16} /> {translate('Actualiser', 'Refresh')}
          </button>
        </div>}
        {refreshError && <p role="alert">{refreshError}</p>}
      </section>

      <div className="set-footer">
        <button className="btn ghost" onClick={() => setAccs((s) => ({ ...s, activeId: null }))}>
          <Icon name="user" size={16} /> {translate('Changer de profil', 'Switch profile')}
        </button>
        <button
          className="btn ghost danger"
          onClick={async () => {
            // Forget the account and every channel/film/series cached for it.
            await clearCache(api.acc.id + ':');
            if (api.acc.source) await clearCache('playlist:' + api.acc.id);
            setAccs((s) => ({ list: s.list.filter((a) => a.id !== api.acc.id), activeId: null }));
          }}
        >
          <Icon name="logout" size={16} /> {translate('Se déconnecter', 'Sign out')}
        </button>
      </div>

      {!isNative && <div className="shortcuts">
        <span><kbd>{translate('Espace', 'Space')}</kbd> {translate('lecture/pause', 'play/pause')}</span>
        <span><kbd>F</kbd> {translate('plein écran', 'full screen')}</span>
        <span><kbd>M</kbd> {translate('muet', 'mute')}</span>
        <span><kbd>↑</kbd><kbd>↓</kbd> {translate('zapper', 'change channel')}</span>
        <span><kbd>←</kbd><kbd>→</kbd> ±10 s</span>
        <span><kbd>/</kbd> {translate('rechercher', 'search')}</span>
      </div>}
    </Modal>
  );
}

function Toggle({ title, text, on, onChange }: { title: string; text: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="set-row">
      <div>
        <b>{title}</b>
        <p>{text}</p>
      </div>
      <button className={`switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={title} onClick={() => onChange(!on)}>
        <i />
      </button>
    </div>
  );
}
