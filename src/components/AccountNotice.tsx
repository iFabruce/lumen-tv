import { translate } from '../lib/i18n';
import { useCallback, useEffect, useState } from 'react';
import { accountsStore, useStore } from '../lib/storage';
import type { Xtream } from '../lib/xtream';
import { Icon, Mark } from "./Icon";
import { Modal } from './ui';

/**
 * The lists kept on the device still show when the provider has closed the
 * account: without this, everything looks fine and nothing plays.
 */
export function AccountNotice({ api }: { api: Xtream }) {
  const [, setAccs] = useStore(accountsStore);
  const [why, setWhy] = useState<Awaited<ReturnType<Xtream['refusal']>>>(null);
  const [busy, setBusy] = useState(false);
  const check = useCallback(() => api.refusal().then(setWhy, () => {}), [api]);
  useEffect(() => void check(), [check]);
  const close = useCallback(() => setWhy(null), []);
  if (!why) return null;
  return (
    <Modal onClose={close} className="update-prompt" label={why.title}>
      <Icon name="alert" size={30} />
      <h2>{why.title}</h2>
      <p>{why.text}</p>
      <div className="update-actions">
        <button
          className="btn primary"
          data-autofocus=""
          aria-busy={busy}
          onClick={async () => {
            if (busy) return;
            setBusy(true);
            await api.refresh(); // the lists kept here are out of date too
            const still = await api.refusal().catch(() => why);
            if (!still) return location.reload();
            setBusy(false);
          }}
        >
          {busy ? <Mark size={20} loading /> : null} {translate('Réessayer', 'Retry')}
        </button>
        <button className="btn ghost" onClick={() => setAccs((s) => ({ ...s, activeId: null }))}>
          {translate('Changer de compte', 'Switch account')}
        </button>
      </div>
    </Modal>
  );
}
