import { locale, translate } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { FavButton, Img } from '../components/ui';

export type SortKey = 'added' | 'name' | 'rating';

export function sortItems<T extends { name: string; rating: number }>(items: T[], key: SortKey, date: (x: T) => number) {
  const out = items.slice();
  if (key === 'name') out.sort((a, b) => a.name.localeCompare(b.name, locale, { sensitivity: 'base', numeric: true }));
  else if (key === 'rating') out.sort((a, b) => b.rating - a.rating);
  else out.sort((a, b) => date(b) - date(a));
  return out;
}

export function SortSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <select className="select" value={value} onChange={(e) => onChange(e.target.value)} aria-label={translate("Trier", 'Sort')}>
      <option value="added">{translate('Ajouts récents', 'Recently added')}</option>
      <option value="name">{translate('Titre de A à Z', 'Title A–Z')}</option>
      <option value="rating">{translate('Mieux notés', 'Top rated')}</option>
    </select>
  );
}

export function PosterCard({
  title,
  image,
  rating,
  sub,
  progress,
  fav,
  onFav,
  onClick,
}: {
  title: string;
  image: string;
  rating: number;
  sub?: string;
  progress?: number;
  fav: boolean;
  onFav: () => void;
  onClick: () => void;
}) {
  return (
    <div className="poster" onClick={onClick} role="button" aria-label={sub ? `${title}, ${sub}` : title} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onClick()}>
      <div className="poster-art">
        <Img src={image} alt={title} />
        {rating > 0 && (
          <span className="poster-rating">
            <Icon name="star" size={11} filled /> {rating.toFixed(1)}
          </span>
        )}
        <FavButton on={fav} onToggle={onFav} className="poster-fav" />
        {!!progress && (
          <div className="poster-progress">
            <div style={{ width: `${Math.min(100, progress * 100)}%` }} />
          </div>
        )}
      </div>
      <div className="poster-title" title={title}>
        {title}
      </div>
      {sub && <div className="poster-sub">{sub}</div>}
    </div>
  );
}
