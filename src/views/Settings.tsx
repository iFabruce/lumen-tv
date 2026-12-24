import { useState } from 'react';
import type { Xtream } from '../lib/xtream';
import { useAsync } from '../lib/hooks';
import { accountsStore, settingsStore, useStore } from '../lib/storage';
import { Modal } from '../components/ui';
import { Icon } from '../components/Icon';
import { bridge, isNative, isTv } from '../lib/native';
import { updateStore, type UpdateState } from '../lib/update';
import { RemotePairing } from './RemotePairing';

const UPDATE_TEXT: Record<UpdateState['state'], (u: UpdateState) => string> = {
  idle: () => 'Vérifie si une nouvelle version existe.',
  checking: () => 'Recherche…',
  latest: () => 'Vous avez la dernière version.',
  downloading: (u) => `Téléchargement de la version ${u.version} : ${u.progress ?? 0} %`,
  ready: (u) => `La version ${u.version} est prête.${u.notes ? ' ' + u.notes : ''}`,
  installing: () => 'Installation. Lumen se ferme : rouvrez-la dans un instant.',
  permission: () => 'Autorisez Lumen à installer des applications, puis réessayez.',
  error: () => 'Mise à jour impossible. Vérifiez la connexion Internet.',
};

export function SettingsModal({ api, onClose }: { api: Xtream; onClose: () => void }) {
  const [settings, setSettings] = useStore(settingsStore);
  const [, setAccs] = useStore(accountsStore);
  const auth = useAsync(() => api.auth(), [api]);
  const [refreshing, setRefreshing] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [forgotten, setForgotten] = useState(false);
  const [leveling, setLeveling] = useState(() => bridge?.leveler() ?? 'NORMAL');
  const [update] = useStore(updateStore);
  const [auto, setAuto] = useState(() => !!bridge?.autoUpdate());
  const u = auth.data?.user_info;
  const exp = u?.exp_date ? new Date(Number(u.exp_date) * 1000) : null;
  const days = exp ? Math.ceil((exp.getTime() - Date.now()) / 86400e3) : null;

  if (pairing) return <RemotePairing onClose={() => setPairing(false)} />;

  return (
    <Modal onClose={onClose} className="settings" label="Réglages">
      <h2>Réglages</h2>

      <section className="set-section">
        <h3>Compte</h3>
        <div className="set-account">
          <span className="avatar">{api.acc.name[0]?.toUpperCase()}</span>
          <div className="acc-text">
            <b>{api.acc.name}</b>
            <span>
              {api.acc.username} · {new URL(api.acc.server).host}
            </span>
          </div>
        </div>
        <div className="stats">
          <div>
            <span>Statut</span>
            <b className={u?.status === 'Active' ? 'ok' : ''}>{auth.loading ? '…' : u?.status === 'Active' ? 'Actif' : (u?.status ?? '—')}</b>
          </div>
          <div>
            <span>Expiration</span>
            <b>{auth.loading ? '…' : exp ? `${exp.toLocaleDateString('fr-FR')}${days != null && days >= 0 ? ` (${days} j)` : ''}` : 'Illimitée'}</b>
          </div>
          <div>
            <span>Connexions</span>
            <b>{auth.loading ? '…' : `${u?.active_cons ?? 0} / ${u?.max_connections ?? '—'}`}</b>
          </div>
        </div>
      </section>

      {isNative && (
        <section className="set-section">
          <h3>Télécommande</h3>
          {isTv ? (
            <div className="set-row">
              <div>
                <b>Piloter la TV avec un téléphone</b>
                <p>Navigation, volume, chaînes et commandes vocales, par le Wi-Fi de la maison.</p>
              </div>
              <div className="set-buttons">
                <button className="btn" data-autofocus="" onClick={() => setPairing(true)}>
                  <Icon name="link" size={16} /> Connecter un téléphone
                </button>
                <button
                  className="btn ghost"
                  disabled={forgotten}
                  onClick={() => {
                    bridge!.forgetPhones();
                    setForgotten(true);
                  }}
                >
                  {forgotten ? 'Téléphones oubliés' : 'Oublier les téléphones'}
                </button>
              </div>
            </div>
          ) : (
            <div className="set-row">
              <div>
                <b>Télécommande TV</b>
                <p>Pilotez Lumen sur votre TV depuis ce téléphone. L’app Lumen Télécommande, plus légère, s’ouvre si elle est installée.</p>
              </div>
              <button className="btn" onClick={() => bridge!.openRemote()}>
                <Icon name="tv" size={16} /> Ouvrir
              </button>
            </div>
          )}
        </section>
      )}

      <section className="set-section">
        <h3>Lecture</h3>
        <div className="set-row">
          <div>
            <b>Format des chaînes en direct</b>
            <p>MPEG-TS démarre plus vite et tient mieux la latence. HLS est plus tolérant aux réseaux instables. L’autre format sert de secours automatique.</p>
          </div>
          <div className="segmented">
            {(['ts', 'm3u8'] as const).map((f) => (
              <button key={f} className={settings.liveFormat === f ? 'active' : ''} onClick={() => setSettings((s) => ({ ...s, liveFormat: f }))}>
                {f === 'ts' ? 'MPEG-TS' : 'HLS'}
              </button>
            ))}
          </div>
        </div>
        {isNative && (
          <div className="set-row">
            <div>
              <b>Volume équilibré</b>
              <p>Remonte les voix trop basses et retient les scènes d’action, autour du volume que vous avez choisi. Le mode nuit resserre encore l’écart.</p>
            </div>
            <div className="segmented">
              {([['OFF', 'Non'], ['NORMAL', 'Oui'], ['NIGHT', 'Nuit']] as const).map(([mode, label]) => (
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
        <Toggle title="Épisode suivant automatique" text="Enchaîne l’épisode suivant à la fin d’un épisode." on={settings.autoNext} onChange={(autoNext) => setSettings((s) => ({ ...s, autoNext }))} />
      </section>

      <section className="set-section">
        <h3>Confort</h3>
        <Toggle title="Sons de l’interface" text="Un son discret à chaque déplacement et validation." on={settings.sounds} onChange={(sounds) => setSettings((s) => ({ ...s, sounds }))} />
        <Toggle title="Réduire les animations" text="Transitions immédiates, sans mouvement." on={settings.calm} onChange={(calm) => setSettings((s) => ({ ...s, calm }))} />
        {isTv && (
          <div className="set-row">
            <div>
              <b>Volume maximum à la voix</b>
              <p>Une commande vocale ne dépassera jamais ce niveau.</p>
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

      {isNative && (
        <section className="set-section">
          <h3>Mises à jour</h3>
          <Toggle
            title="Mise à jour automatique"
            text="Lumen télécharge les nouvelles versions et les installe elle-même. Rien à chercher ni à réinstaller."
            on={auto}
            onChange={(on) => {
              bridge!.setAutoUpdate(on);
              setAuto(on);
            }}
          />
          <div className="set-row">
            <div>
              <b>Version {bridge!.appVersion()}</b>
              <p aria-live="polite">{UPDATE_TEXT[update.state](update)}</p>
            </div>
            <button
              className="btn"
              disabled={['checking', 'downloading', 'installing'].includes(update.state)}
              onClick={() => (['ready', 'permission'].includes(update.state) ? bridge!.installUpdate() : bridge!.checkUpdate())}
            >
              <Icon name={update.state === 'ready' ? 'download' : 'refresh'} size={16} /> {['ready', 'permission'].includes(update.state) ? 'Installer' : 'Rechercher'}
            </button>
          </div>
        </section>
      )}

      <section className="set-section">
        <h3>Données</h3>
        <div className="set-row">
          <div>
            <b>Actualiser les listes</b>
            <p>Les chaînes, films et séries sont gardés 6 h en cache pour un démarrage instantané.</p>
          </div>
          <button
            className="btn"
            disabled={refreshing}
            onClick={async () => {
              setRefreshing(true);
              await api.refresh();
              location.reload();
            }}
          >
            <Icon name="refresh" size={16} /> Actualiser
          </button>
        </div>
      </section>

      <div className="set-footer">
        <button className="btn ghost" onClick={() => setAccs((s) => ({ ...s, activeId: null }))}>
          <Icon name="user" size={16} /> Changer de profil
        </button>
        <button
          className="btn ghost danger"
          onClick={async () => {
            // Forget the account and every channel/film/series cached for it.
            await api.refresh();
            setAccs((s) => ({ list: s.list.filter((a) => a.id !== api.acc.id), activeId: null }));
          }}
        >
          <Icon name="logout" size={16} /> Se déconnecter
        </button>
      </div>

      {!isNative && <div className="shortcuts">
        <span><kbd>Espace</kbd> lecture/pause</span>
        <span><kbd>F</kbd> plein écran</span>
        <span><kbd>M</kbd> muet</span>
        <span><kbd>↑</kbd><kbd>↓</kbd> zapper</span>
        <span><kbd>←</kbd><kbd>→</kbd> ±10 s</span>
        <span><kbd>/</kbd> rechercher</span>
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
