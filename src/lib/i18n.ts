const supported = ['en', 'fr', 'es', 'pt', 'de', 'it', 'zh', 'hi', 'ar'];
export function resolveLanguage(device: string) {
  const code = device.split(/[-_]/)[0].toLowerCase();
  return supported.includes(code) ? code : 'en';
}

const device = (globalThis.navigator?.language || 'en').replace(/_/g, '-');
export const language = resolveLanguage(device);
export const locale = device.toLowerCase().split('-')[0] === language ? device : language;

// Load only the active catalog. English and French are supplied at each call site.
let messages: Record<string, string> = {};

export async function initLanguage() {
  document.documentElement.lang = language;
  document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
  if (language !== 'en' && language !== 'fr') {
    try {
      messages = (await import(`./locales/${language}.json`)).default;
    } catch {
      // A missing locale chunk falls back to the English labels below.
    }
  }
}

export function translate(fr: string, en: string, ...values: unknown[]) {
  if (language === 'fr') return fr;
  const message = messages[en] ?? en;
  return values.length ? message.replace(/\{(\d+)\}/g, (_, index) => String(values[index])) : message;
}
