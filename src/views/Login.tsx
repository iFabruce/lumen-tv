import { translate } from '../lib/i18n';
import { useState, type FormEvent } from 'react';
import { Xtream, normalizeServer, parseM3uLink } from '../lib/xtream';
import { accountsStore, useStore, type Account } from '../lib/storage';
import { Icon, Mark } from '../components/Icon';
import { clearCache } from '../lib/cache';
import { bridge, isNative, isTv } from '../lib/native';
import { RemotePairing } from './RemotePairing';

export function Login() {
  const [accs, setAccs] = useStore(accountsStore);
  const [adding, setAdding] = useState(accs.list.length === 0);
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
      server = normalizeServer(form.server);
    } catch {
      return setError(translate('Adresse du serveur invalide', 'Invalid server address'));
    }
    const acc: Account = {
      // randomUUID is missing on older Android TV WebViews.
      id: crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
      name: form.name.trim() || new URL(server).hostname,
      server,
      username: form.username.trim(),
      password: form.password,
    };
    setBusy(true);
    try {
      const r = await new Xtream(acc).auth();
      const u = r?.user_info;
      if (!u || String(u.auth) !== '1') throw new Error(translate('Identifiants refusés par le serveur', 'Server rejected your credentials'));
      if (u.status && u.status !== 'Active') throw new Error(translate('Compte', 'Account') + ' ' + (u.status === 'Expired' ? translate('expiré', 'expired') : u.status.toLowerCase()));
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
                        {a.username} · {new URL(a.server).host}
                      </span>
                    </span>
                    <Icon name="next" size={18} />
                  </button>
                  <button
                    className="icon-btn subtle"
                    title={translate("Supprimer ce compte", 'Delete this account')}
                    onClick={() => {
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
                Hostname <em>{translate('(avec le port, ex. exemple.com:8080)', '(include the port, e.g. example.com:8080)')}</em>
              </span>
              <input
                required
                placeholder={translate("exemple.com:8080 — ou collez votre lien M3U", 'example.com:8080 or paste your M3U link')}
                value={form.server}
                onChange={(e) => set('server')(e.target.value)}
                spellCheck={false}
              />
            </label>
            <label className="field">
              <span>
                {translate('Nom du profil', 'Profile name')} <em>{translate('(optionnel)', '(optional)')}</em>
              </span>
              <input placeholder={translate("Salon, Bureau…", 'Living room, Office…')} value={form.name} onChange={(e) => set('name')(e.target.value)} />
            </label>
            {error && (
              <div className="form-error">
                <Icon name="alert" size={16} /> {error}
              </div>
            )}
            <button className="btn primary wide" disabled={busy}>
              {busy ? <Mark size={20} loading /> : <Icon name="link" size={16} />} {busy ? translate('Connexion…', 'Signing in…') : translate('Se connecter', 'Sign in')}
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
