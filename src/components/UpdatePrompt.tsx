import { translate } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { bridge, updater } from '../lib/native';
import { useStore } from '../lib/storage';
import { manualText, updateStore } from '../lib/update';
import { Icon } from './Icon';
import { Modal } from './ui';

let postponed = '';

/** A new version is downloaded: one press installs it, without leaving Lumen or looking for a file. */
export function UpdatePrompt() {
  const [u] = useStore(updateStore);
  const [open, setOpen] = useState(false);
  const opened = useRef(0);
  const busy = u.state === 'installing' || u.state === 'permission';

  useEffect(() => {
    if (u.state !== 'ready' || !u.version || postponed === u.version) return;
    // Never over another dialog or while something is being typed.
    const t = window.setInterval(() => {
      if (document.querySelector('.modal-backdrop, .player-overlay') || document.activeElement?.tagName === 'INPUT' || bridge?.isPlaying()) return;
      window.clearInterval(t);
      opened.current = Date.now();
      setOpen(true);
    }, 700);
    return () => window.clearInterval(t);
  }, [u.state, u.version]);

  if (!open || !(busy || u.state === 'ready')) return null;
  const close = () => {
    postponed = u.version ?? '';
    setOpen(false);
  };
  // The key pressed as the dialog appeared was not meant for it.
  const meant = (run: () => void) => () => Date.now() - opened.current > 700 && run();
  return (
    <Modal onClose={close} className="update-prompt" label={translate("Mise à jour", 'Update')}>
      <Icon name="download" size={30} />
      <h2>Lumen {u.version} {u.manual ? translate('est disponible', 'is available') : translate('est prête', 'is ready')}</h2>
      {u.state === 'permission' ? (
        <p>{translate('Autorisez Lumen à installer des applications (une seule fois), puis revenez ici.', 'Allow Lumen to install apps once, then come back here.')}</p>
      ) : (
        <p>{u.manual ? manualText() : u.notes || translate('Une nouvelle version est déjà téléchargée.', 'A new version has been downloaded.')}</p>
      )}
      <p className="muted">{translate('Vos comptes, favoris et reprises sont conservés.', 'Your accounts, favorites and playback progress will be saved.')}</p>
      <div className="update-actions">
        <button className="btn primary" data-autofocus="" disabled={u.state === 'installing'} onClick={meant(() => updater!.installUpdate())}>
          {u.state === 'installing' ? translate('Installation…', 'Installing…') : u.manual ? translate('Télécharger', 'Download') : translate('Mettre à jour', 'Update')}
        </button>
        <button className="btn ghost" disabled={u.state === 'installing'} onClick={meant(close)}>
          {translate('Plus tard', 'Later')}
        </button>
      </div>
    </Modal>
  );
}
