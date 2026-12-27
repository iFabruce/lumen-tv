import { locale, translate } from '../lib/i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import { isNative } from '../lib/native';
import { proxied } from '../lib/xtream';

/** The Android app page is served over https: plain-http images go through the native proxy. */
export const imgSrc = (raw?: string) => (raw && isNative && raw.startsWith('http:') ? proxied(raw) : raw);

/** Image with fade-in and an initials placeholder when missing or broken. */
export function Img({ src: raw, alt, className, fit = 'cover' }: { src?: string; alt: string; className?: string; fit?: 'cover' | 'contain' }) {
  const src = imgSrc(raw);
  // Tied to its address: a cached picture can finish loading before any effect runs.
  const [done, setDone] = useState<{ src: string; ok: boolean }>();
  const state = !src ? 'err' : done?.src !== src ? 'load' : done.ok ? 'ok' : 'err';
  const initials = alt
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  return (
    <div className={`img ${className ?? ''} ${state}`}>
      {src && state !== 'err' && (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          style={{ objectFit: fit }}
          onLoad={() => setDone({ src, ok: true })}
          onError={() => setDone({ src, ok: false })}
        />
      )}
      {(!src || state === 'err') && <span className="img-fallback">{initials || '•'}</span>}
    </div>
  );
}

export function SearchBox({
  value,
  onChange,
  placeholder,
  onEnter,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  onEnter?: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.tagName === 'INPUT';
      if ((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        ref.current?.focus();
        ref.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <label className="search">
      <Icon name="search" size={17} />
      <input
        ref={ref}
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            onChange('');
            ref.current?.blur();
          } else if ((e.key === 'Enter' || e.key === 'ArrowDown') && onEnter) {
            e.preventDefault();
            ref.current?.blur();
            onEnter();
          }
        }}
      />
      {value ? (
        <button className="search-clear" onClick={() => onChange('')} aria-label={translate("Effacer", 'Clear')}>
          <Icon name="x" size={15} />
        </button>
      ) : (
        <kbd>/</kbd>
      )}
    </label>
  );
}

export interface CatItem {
  id: string;
  label: string;
  count?: number;
  icon?: IconName;
}

export function CategoryPanel({
  title,
  items,
  active,
  onSelect,
  loading,
}: {
  title: string;
  items: CatItem[];
  active: string;
  onSelect: (id: string) => void;
  loading?: boolean;
}) {
  const [filter, setFilter] = useState('');
  const f = filter.trim().toLowerCase();
  const shown = f ? items.filter((c) => c.icon || c.label.toLowerCase().includes(f)) : items;
  return (
    <aside className="cats">
      <div className="cats-head">
        <h1>{title}</h1>
        {items.length > 12 && (
          <input className="cats-filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={translate("Filtrer", 'Filter')} aria-label={translate("Filtrer les catégories", 'Filter categories')} />
        )}
      </div>
      <div className="cats-list">
        {loading
          ? Array.from({ length: 12 }, (_, i) => <div key={i} className="skel skel-cat" />)
          : shown.map((c, i) => (
              <div key={c.id}>
                {i > 0 && !c.icon && shown[i - 1].icon && <div className="cats-sep" />}
                <button className={`cat ${active === c.id ? 'active' : ''}`} onClick={() => onSelect(c.id)} title={c.label} aria-pressed={active === c.id}>
                  {c.icon && <Icon name={c.icon} size={16} filled={c.icon === 'star' && active === c.id} />}
                  <span className="cat-label">{c.label}</span>
                  {c.count != null && <span className="cat-count">{c.count.toLocaleString(locale)}</span>}
                </button>
              </div>
            ))}
      </div>
    </aside>
  );
}

export function Modal({ onClose, children, className, label }: { onClose: () => void; children: ReactNode; className?: string; label?: string }) {
  useEffect(() => {
    // A player opened from the modal handles Escape itself.
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.player-overlay') && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  // Focus goes into the dialog, then back to where it was.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = box.current!;
    el.focus({ preventScroll: true });
    let tries = 0;
    // The main button may only appear once the details are loaded.
    const t = window.setInterval(() => {
      const main = el.querySelector<HTMLElement>('[data-autofocus]');
      if (document.activeElement !== el || ++tries > 60) window.clearInterval(t);
      else if (main) main.focus({ preventScroll: true });
    }, 50);
    return () => {
      window.clearInterval(t);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    const all = [...box.current!.querySelectorAll<HTMLElement>('button:not([disabled]), input, select')].filter((x) => x.offsetParent);
    const edge = e.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement !== edge && !(e.shiftKey && document.activeElement === box.current)) return;
    e.preventDefault();
    (e.shiftKey ? all[all.length - 1] : all[0])?.focus();
  };
  return (
    <div className={`modal-backdrop ${className ? `${className}-backdrop` : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${className ?? ''}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={box} onKeyDown={trap}>
        <button className="icon-btn modal-close" onClick={onClose} aria-label={translate("Fermer", 'Close')}>
          <Icon name="x" />
        </button>
        {children}
      </div>
    </div>
  );
}

export function Empty({ icon, title, text, action }: { icon: IconName; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} size={30} className="empty-icon" />
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Empty
      icon="alert"
      title={translate("Chargement impossible", 'Unable to load')}
      text={message}
      action={
        <button className="btn" onClick={onRetry}>
          <Icon name="refresh" size={16} /> {translate('Réessayer', 'Retry')}
        </button>
      }
    />
  );
}

export function FavButton({ on, onToggle, className }: { on: boolean; onToggle: () => void; className?: string }) {
  return (
    <button
      className={`fav-btn ${on ? 'on' : ''} ${className ?? ''}`}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      aria-label={on ? translate('Retirer des favoris', 'Remove from favorites') : translate('Ajouter aux favoris', 'Add to favorites')}
      title={on ? translate('Retirer des favoris', 'Remove from favorites') : translate('Ajouter aux favoris', 'Add to favorites')}
    >
      <Icon name="star" size={16} filled={on} />
    </button>
  );
}
