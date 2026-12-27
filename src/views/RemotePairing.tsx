import { translate } from '../lib/i18n';
import { useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { bridge } from '../lib/native';
import { Modal } from '../components/ui';
import { Icon } from '../components/Icon';

interface Pairing {
  address: string | null;
  code: string;
  name: string;
  phones: number;
}

/** TV: QR code and 6-digit code that connect a phone as a remote. */
export function RemotePairing({ onClose }: { onClose: () => void }) {
  const [round, setRound] = useState(0);
  const [state, setState] = useState<'open' | 'paired' | 'blocked'>('open');
  const [info, setInfo] = useState<Pairing | null>(null);

  useEffect(() => {
    setState('open');
    setInfo(JSON.parse(bridge!.startPairing()));
    const w = window as unknown as Record<string, unknown>;
    w.lumenPairing = setState;
    return () => {
      delete w.lumenPairing;
      bridge!.stopPairing();
    };
  }, [round]);

  const url = info?.address ? `http://${info.address}/` : '';
  const qr = useMemo(() => {
    if (!info || !url) return null;
    const q = qrcode(0, 'M');
    q.addData(`${url}#${info.code}`);
    q.make();
    const n = q.getModuleCount();
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { size: n + 8, d };
  }, [info, url]);

  return (
    <Modal onClose={onClose} className="pairing" label={translate("Connecter un téléphone", 'Pair a phone')}>
      <h2>{translate('Connecter un téléphone', 'Pair a phone')}</h2>
      {state === 'paired' ? (
        <div className="pairing-done">
          <Icon name="check" size={40} />
          <p>{translate('Téléphone connecté. Il sert maintenant de télécommande.', 'Phone paired. You can now use it as a remote.')}</p>
          <button className="btn primary" data-autofocus="" onClick={onClose}>
            {translate('Terminé', 'Done')}
          </button>
        </div>
      ) : state === 'blocked' ? (
        <div className="pairing-done">
          <p>{translate('Trop de codes incorrects.', 'Too many incorrect codes.')}</p>
          <button className="btn primary" data-autofocus="" onClick={() => setRound((r) => r + 1)}>
            {translate('Nouveau code', 'New code')}
          </button>
        </div>
      ) : !info ? null : !qr ? (
        <div className="pairing-done">
          <p>{translate('La TV n’est pas connectée au réseau de la maison.', 'Your TV isn’t connected to your home network.')}</p>
          <button className="btn primary" data-autofocus="" onClick={() => setRound((r) => r + 1)}>
            {translate('Réessayer', 'Retry')}
          </button>
        </div>
      ) : (
        <div className="pairing-body">
          <svg className="pairing-qr" viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges" role="img" aria-label={translate("QR code de connexion", 'Pairing QR code')}>
            <rect width={qr.size} height={qr.size} fill="#fff" />
            <path d={qr.d} fill="#000" />
          </svg>
          <div>
            <p>
              {translate('Le téléphone doit être sur le', 'Connect your phone to the')} <b>{translate('même Wi-Fi', 'same Wi-Fi')}</b> {translate('que la TV.', 'as your TV.')}
            </p>
            <ol>
              <li>
                <b>{translate('Scannez le QR code', 'Scan the QR code')}</b> {translate('avec l’appareil photo du téléphone.', 'with your phone’s camera.')}
              </li>
              <li>
                <b>{translate('Sur Android', 'On Android')}</b>{translate(', la page propose d’installer l’app', ', you’ll be prompted to install')} <b>{translate('Lumen Télécommande', 'Lumen Remote')}</b>{translate(', avec le micro. Déjà installée ? Ouvrez-la et entrez ce code.', ' for voice control. Already installed? Open it and enter this code.')}
              </li>
            </ol>
            <div className="pairing-code">{info.code.replace(/(...)/, '$1 ')}</div>
            <p className="muted">{url}</p>
            <button className="btn" data-autofocus="" onClick={onClose}>
              {translate('Fermer', 'Close')}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
