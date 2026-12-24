import { useStore } from '../lib/storage';
import { toastStore } from '../lib/toast';
import { Icon } from './Icon';

export function Toaster() {
  const [t] = useStore(toastStore);
  return (
    <div className="toaster" role="status" aria-live="polite">
      {t && (
        <div className="toast" key={t.id}>
          {t.icon && <Icon name={t.icon} size={18} />}
          <span>{t.text}</span>
          {t.action && (
            <button
              className="btn"
              onClick={() => {
                toastStore.set(null);
                t.action!.run();
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
