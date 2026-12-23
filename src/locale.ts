// The panel's display language, from Orca's UI locale (BCP-47 like zh-CN or en-US).
// Chinese for any zh / zh-CN / zh-TW …; English for everything else and when no locale is given.
export type Lang = 'en' | 'zh'

export function langOf(locale: unknown): Lang {
  return typeof locale === 'string' && /^zh/i.test(locale.trim()) ? 'zh' : 'en'
}

/** First non-empty locale wins: Orca's `locale`, then `navigator.language`, else English. */
export function pickLocale(...candidates: unknown[]): string {
  for (const c of candidates) if (typeof c === 'string' && c.trim()) return c.trim()
  return 'en'
}

export function resolveLang(...candidates: unknown[]): Lang {
  return langOf(pickLocale(...candidates))
}
