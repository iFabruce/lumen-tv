import { translate } from '../lib/i18n';
import { useEffect, useRef } from 'react';
import { labels, type Track } from '../lib/tracks';
import { Icon } from './Icon';

interface Props {
  audio: Track[];
  subs: Track[];
  audioId: string;
  subId: string;
  onAudio(t: Track): void;
  onSub(t?: Track): void;
  onClose(): void;
}

/** Languages and subtitles of what is playing. */
export function TrackMenu({ audio, subs, audioId, subId, onAudio, onSub, onClose }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const away = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!box.current?.contains(t) && !t.closest('[data-tracks]')) onClose();
    };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const move = (d: number) => {
    const all = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')];
    all[(all.indexOf(document.activeElement as HTMLElement) + d + all.length) % all.length]?.focus();
  };
  const row = (key: string, name: string, on: boolean, pick: () => void, off?: string) => (
    <button key={key} role="menuitemradio" aria-checked={on} disabled={!!off} onClick={pick}>
      <span className="tick">{on && <Icon name="check" size={16} />}</span>
      <span>{name}</span>
      {off && <em>{off}</em>}
    </button>
  );
  const audioNames = labels(audio);
  const subNames = labels(subs);

  return (
    <div
      ref={box}
      className="track-menu"
      role="menu"
      aria-label={translate("Langue et sous-titres", 'Audio and subtitles')}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') move(1);
        else if (e.key === 'ArrowUp') move(-1);
        else if (e.key === 'Escape') onClose();
        else if (e.key !== 'Enter' && e.key !== ' ') return;
        else return e.stopPropagation(); // the button handles it, the player must not
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {audio.length > 0 && (
        <section>
          <h4>{translate('Langue', 'Audio language')}</h4>
          {audio.map((t, i) => row(t.id, audioNames[i], t.id === audioId, () => onAudio(t), t.playable ? undefined : translate('son non pris en charge', 'unsupported audio')))}
        </section>
      )}
      {subs.length > 0 && (
        <section>
          <h4>{translate('Sous-titres', 'Subtitles')}</h4>
          {row('', translate('Non', 'Off'), !subId, () => onSub())}
          {subs.map((t, i) => row(t.id, subNames[i], t.id === subId, () => onSub(t)))}
        </section>
      )}
    </div>
  );
}
