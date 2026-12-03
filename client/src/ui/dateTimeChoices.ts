/**
 * Insert › Date and Time: today's date and the time, in the formats offered, written the way the interface language writes them
 * (not the browser's own language, which may differ).
 */
export function dateTimeChoices(now: Date, locale: string): string[] {
  return [
    now.toLocaleDateString(locale, { dateStyle: 'long' }),
    now.toLocaleDateString(locale, { dateStyle: 'full' }),
    now.toLocaleDateString(locale),
    // ISO 8601 reads the same in every language.
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`,
    now.toLocaleTimeString(locale, { timeStyle: 'short' }),
  ];
}
