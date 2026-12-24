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
      return setError('Adresse du serveur invalide');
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
      if (!u || String(u.auth) !== '1') throw new Error('Identifiants refusés par le serveur');
      if (u.status && u.status !== 'Active') throw new Error(`Compte ${u.status === 'Expired' ? 'expiré' : u.status.toLowerCase()}`);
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
            <h1>Qui regarde ?</h1>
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
                    title="Supprimer ce compte"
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
              <Icon name="plus" size={16} /> Ajouter un compte
            </button>
          </>
        ) : (
          <form onSubmit={submit}>
            <h1>Connexion Xtream Codes</h1>
            <p className="muted">Les identifiants restent sur cet appareil.</p>
            <label className="field">
              <span>Nom d’utilisateur</span>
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
              <span>Mot de passe</span>
              <input required type="password" value={form.password} onChange={(e) => set('password')(e.target.value)} autoComplete="current-password" />
            </label>
            <label className="field">
              <span>
                Hostname <em>(avec le port, ex. exemple.com:8080)</em>
              </span>
              <input
                required
                placeholder="exemple.com:8080 — ou collez votre lien M3U"
                value={form.server}
                onChange={(e) => set('server')(e.target.value)}
                spellCheck={false}
              />
            </label>
            <label className="field">
              <span>
                Nom du profil <em>(optionnel)</em>
              </span>
              <input placeholder="Salon, Bureau…" value={form.name} onChange={(e) => set('name')(e.target.value)} />
            </label>
            {error && (
              <div className="form-error">
                <Icon name="alert" size={16} /> {error}
              </div>
            )}
            <button className="btn primary wide" disabled={busy}>
              {busy ? <Mark size={20} loading /> : <Icon name="link" size={16} />} {busy ? 'Connexion…' : 'Se connecter'}
            </button>
            {accs.list.length > 0 && (
              <button type="button" className="btn ghost wide" onClick={() => setAdding(false)}>
                Retour aux profils
              </button>
            )}
          </form>
        )}
        {isNative && (
          <button className="btn ghost wide" onClick={() => (isTv ? setPairing(true) : bridge!.openRemote())}>
            <Icon name={isTv ? 'phone' : 'tv'} size={16} /> {isTv ? 'Connecter un téléphone' : 'Télécommande TV'}
          </button>
        )}
      </div>
      {pairing && <RemotePairing onClose={() => setPairing(false)} />}
    </div>
  );
}
