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
    <Modal onClose={onClose} className="pairing" label="Connecter un téléphone">
      <h2>Connecter un téléphone</h2>
      {state === 'paired' ? (
        <div className="pairing-done">
          <Icon name="check" size={40} />
          <p>Téléphone connecté. Il sert maintenant de télécommande.</p>
          <button className="btn primary" data-autofocus="" onClick={onClose}>
            Terminé
          </button>
        </div>
      ) : state === 'blocked' ? (
        <div className="pairing-done">
          <p>Trop de codes incorrects.</p>
          <button className="btn primary" data-autofocus="" onClick={() => setRound((r) => r + 1)}>
            Nouveau code
          </button>
        </div>
      ) : !info ? null : !qr ? (
        <div className="pairing-done">
          <p>La TV n’est pas connectée au réseau de la maison.</p>
          <button className="btn primary" data-autofocus="" onClick={() => setRound((r) => r + 1)}>
            Réessayer
          </button>
        </div>
      ) : (
        <div className="pairing-body">
          <svg className="pairing-qr" viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges" role="img" aria-label="QR code de connexion">
            <rect width={qr.size} height={qr.size} fill="#fff" />
            <path d={qr.d} fill="#000" />
          </svg>
          <div>
            <p>
              Le téléphone doit être sur le <b>même Wi-Fi</b> que la TV.
            </p>
            <ol>
              <li>
                <b>Scannez le QR code</b> avec l’appareil photo du téléphone.
              </li>
              <li>
                <b>Sur Android</b>, la page propose d’installer l’app <b>Lumen Télécommande</b>, avec le micro. Déjà installée ? Ouvrez-la et entrez ce code.
              </li>
            </ol>
            <div className="pairing-code">{info.code.replace(/(...)/, '$1 ')}</div>
            <p className="muted">{url}</p>
            <button className="btn" data-autofocus="" onClick={onClose}>
              Fermer
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
