import { Portal, portalAddress } from '../lib/portal';
import { httpUrl, importPlaylist } from '../lib/playlist';
import { translate } from '../lib/i18n';
import { useRef, useState, type FormEvent } from 'react';
import { Xtream, normalizeServer, parseM3uLink } from '../lib/xtream';
import { accountsStore, useStore, type Account } from '../lib/storage';
import { Icon, Mark } from '../components/Icon';
import { clearCache } from '../lib/cache';
import { bridge, isNative, isTv } from '../lib/native';
import { RemotePairing } from './RemotePairing';

export function Login() {
  const [accs, setAccs] = useStore(accountsStore);
  const [adding, setAdding] = useState(accs.list.length === 0);
  const [source, setSource] = useState<'xtream' | 'playlist' | 'portal'>('xtream');
  const playlist = source === 'playlist';
  const portal = source === 'portal';
  const [mac, setMac] = useState('');
  const [address, setAddress] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [form, setForm] = useState({ name: '', server: '', username: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pairing, setPairing] = useState(false);

  const set = (k: keyof typeof form) => (v: string) => {
    // Pasting a full M3U link fills every field at once.
    const m3u = k === 'server' ? parseM3uLink(v) : null;
    if (m3u) setForm((f) => ({ ...f, ...m3u }));
    else setForm((f) => ({ ...f, [k]: v }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    let server: string;
    try {
      server = portal ? portalAddress(address) : playlist ? (file ? 'file:///' : httpUrl(address.trim())) : normalizeServer(form.server);
      if (!server) throw new Error();
    } catch {
      return setError(translate('Adresse du serveur invalide', 'Invalid server address'));
    }
    const acc: Account = {
      // randomUUID is missing on older Android TV WebViews.
      id: crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
      name: form.name.trim() || (playlist && file ? file.name : new URL(server).hostname),
      source: portal ? 'portal' : playlist ? (file ? 'file' : 'url') : undefined,
      server,
      username: portal ? mac.trim().toUpperCase() : playlist ? '' : form.username.trim(),
      password: portal || playlist ? '' : form.password,
    };
    setBusy(true);
    try {
      if (portal) await new Portal(acc).liveStreams();
      else if (playlist) await importPlaylist(acc, file);
      else {
        const r = await new Xtream(acc).auth();
        const u = r?.user_info;
        if (!u || String(u.auth) !== '1') throw new Error(translate('Identifiants refusés par le serveur', 'Server rejected your credentials'));
        if (u.status && u.status !== 'Active') throw new Error(translate('Compte', 'Account') + ' ' + (u.status === 'Expired' ? translate('expiré', 'expired') : u.status.toLowerCase()));
      }
      setAccs((s) => ({ list: [...s.list, acc], activeId: acc.id }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <div className="login-card">
        <div className="brand lg">
          <Mark size={40} />
          lumen
        </div>

        {!adding ? (
          <>
            <h1>{translate('Qui regarde ?', 'Who’s watching?')}</h1>
            <div className="acc-list">
              {accs.list.map((a) => (
                <div key={a.id} className="acc">
                  <button className="acc-main" onClick={() => setAccs((s) => ({ ...s, activeId: a.id }))}>
                    <span className="avatar">{a.name[0]?.toUpperCase()}</span>
                    <span className="acc-text">
                      <b>{a.name}</b>
                      <span>
                        {a.source === 'portal' ? 'Stalker' : a.source ? 'M3U' : a.username} {a.source !== 'file' && '· ' + new URL(a.server).host}
                      </span>
                    </span>
                    <Icon name="next" size={18} />
                  </button>
                  <button
                    className="icon-btn subtle"
                    title={translate("Supprimer ce compte", 'Delete this account')}
                    onClick={() => {
                      if (a.source) void clearCache('playlist:' + a.id);
                      clearCache(a.id + ':');
                      setAccs((s) => ({ ...s, list: s.list.filter((x) => x.id !== a.id) }));
                    }}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              ))}
            </div>
            <button className="btn ghost wide" onClick={() => setAdding(true)}>
              <Icon name="plus" size={16} /> {translate('Ajouter un compte', 'Add account')}
            </button>
          </>
        ) : (
          <form onSubmit={submit}>
            <fieldset disabled={busy} className="source-fields">
              <div className="segmented source-tabs">
                {(['xtream', 'playlist', 'portal'] as const).map((kind) => (
                  <button type="button" key={kind} aria-pressed={source === kind} className={source === kind ? 'active' : ''}
                    onClick={() => {
                      if (kind === source) return;
                      setSource(kind);
                      setError('');
                      setFile(undefined);
                      setAddress('');
                    }}>
                    {{ xtream: 'Xtream Codes', playlist: 'M3U / M3U8', portal: 'Stalker' }[kind]}
                  </button>
                ))}
              </div>
              {portal ? (
                <>
                  <h1>Stalker / Ministra</h1>
                  <p className="muted">{translate('Utilisez l’URL et l’adresse MAC enregistrées par votre fournisseur.', 'Use the URL and MAC address registered by your provider.')}</p>
                  <label className="field">
                    <span>{translate('Portail', 'Portal')}</span>
                    <input dir="ltr" value={address} onChange={(e) => setAddress(e.target.value)} required type="url" autoComplete="off" placeholder="https://example.com/portal.php" />
                  </label>
                  <label className="field">
                    <span>{translate('Adresse MAC', 'MAC address')}</span>
                    <input dir="ltr" required pattern="([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}" value={mac} onChange={(e) => setMac(e.target.value.trim())} autoComplete="off" spellCheck={false} placeholder="XX:XX:XX:XX:XX:XX" />
                  </label>
                </>
              ) : playlist ? (
                <>
                  <h1>{translate('Importer une liste', 'Import playlist')}</h1>
                  <p className="muted">{translate('Choisissez un fichier ou saisissez une URL de chaînes en direct.', 'Choose a file or enter a live TV playlist URL.')}</p>
                  <label className="field">
                    <span>URL</span>
                    <input type="url" dir="ltr" placeholder="https://example.com/live.m3u" required={!file} value={address}
                      onChange={(e) => {
                        setAddress(e.target.value);
                        setFile(undefined);
                        if (fileInput.current) fileInput.current.value = '';
                      }} autoComplete="off" spellCheck={false} />
                  </label>
                  <label className="field">
                    <span>{translate('Fichier local', 'Local file')}</span>
                    <input ref={fileInput} type="file" accept=".m3u,.m3u8,audio/x-mpegurl,application/vnd.apple.mpegurl"
                      onChange={(e) => {
                        const picked = e.target.files?.[0];
                        setFile(picked);
                        if (picked) setAddress('');
                      }} />
                  </label>
                </>
              ) : <>
              <h1>{translate('Connexion Xtream Codes', 'Xtream Codes sign-in')}</h1>
              <p className="muted">{translate('Les identifiants restent sur cet appareil.', 'Your credentials stay on this device.')}</p>
              <label className="field">
                <span>{translate('Nom d’utilisateur', 'Username')}</span>
                <input
                  required
                  autoFocus
                  value={form.username}
                  onChange={(e) => set('username')(e.target.value)}
                  autoComplete="username"
                  spellCheck={false}
                />
              </label>
              <label className="field">
                <span>{translate('Mot de passe', 'Password')}</span>
                <input required type="password" value={form.password} onChange={(e) => set('password')(e.target.value)} autoComplete="current-password" />
              </label>
              <label className="field">
                <span>
                  {translate('Serveur', 'Hostname')} <em>{translate('(avec le port, ex. exemple.com:8080)', '(include the port, e.g. example.com:8080)')}</em>
                </span>
                <input
                  required
                  placeholder={translate("exemple.com:8080 — ou collez votre lien M3U", 'example.com:8080 or paste your M3U link')}
                  value={form.server}
                  onChange={(e) => set('server')(e.target.value)}
                  spellCheck={false}
                />
              </label>
              </>}
              <label className="field">
                <span>
                  {translate('Nom du profil', 'Profile name')} <em>{translate('(optionnel)', '(optional)')}</em>
                </span>
                <input placeholder={translate("Salon, Bureau…", 'Living room, Office…')} value={form.name} onChange={(e) => set('name')(e.target.value)} />
              </label>
            </fieldset>
            {error && (
              <div className="form-error">
                <Icon name="alert" size={16} /> {error}
              </div>
            )}
            <button className="btn primary wide" disabled={busy}>
              {busy ? <Mark size={20} loading /> : <Icon name="link" size={16} />} {busy ? playlist ? translate('Chargement…', 'Loading…') : translate('Connexion…', 'Signing in…') : playlist ? translate('Importer', 'Import') : translate('Se connecter', 'Sign in')}
            </button>
            {accs.list.length > 0 && (
              <button type="button" className="btn ghost wide" onClick={() => setAdding(false)}>
                {translate('Retour aux profils', 'Back to profiles')}
              </button>
            )}
          </form>
        )}
        {isNative && (
          <button className="btn ghost wide" onClick={() => (isTv ? setPairing(true) : bridge!.openRemote())}>
            <Icon name={isTv ? 'phone' : 'tv'} size={16} /> {isTv ? translate('Connecter un téléphone', 'Pair a phone') : translate('Télécommande TV', 'TV remote')}
          </button>
        )}
      </div>
      {pairing && <RemotePairing onClose={() => setPairing(false)} />}
    </div>
  );
}
