// Resolve once at startup so navigation labels and the page use the same language.
const device = globalThis.navigator?.language || 'en';
export const language = /^fr(?:-|$)/i.test(device) ? 'fr' : 'en';
export const locale = /^(fr|en)(-|$)/i.test(device) ? device : 'en';
export const translate = (fr: string, en: string) => language === 'fr' ? fr : en;
