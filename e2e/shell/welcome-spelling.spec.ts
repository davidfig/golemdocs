// The welcome document shows no spelling errors in the interface language, its short headings included: they are checked in the
// document's own language, not as the English a blank document declares (QA 6.06).

import { expect, test, type App } from '../fixtures';

const squiggles = (app: App) => app.page.evaluate(() => (window as unknown as { selectionState: { squiggles: number } }).selectionState.squiggles);

/** The languages with a dictionary, by browser language, and the welcome document's title in each. */
const LANGUAGES = [
  { browser: 'de-DE', title: 'Willkommen bei Golem Docs' },
  { browser: 'fr-FR', title: 'Bienvenue dans Golem Docs' },
  { browser: 'es-ES', title: 'Bienvenido a Golem Docs' },
  { browser: 'it-IT', title: 'Benvenuto in Golem Docs' },
  { browser: 'pt-BR', title: 'Bem-vindo ao Golem Docs' },
  { browser: 'ru-RU', title: 'Добро пожаловать в Golem Docs' },
];

for (const { browser, title } of LANGUAGES) {
  test.describe(`welcome document in ${browser}`, () => {
    test.use({ locale: browser });

    test('no squiggles, under its headings either', async ({ app }) => {
      await app.goto('?doc=welcome');
      await expect.poll(() => app.text(), { timeout: 20_000 }).toContain(title);
      await app.idle();
      // Squiggles come once the dictionaries have loaded: give them the time they take, and the count must stay at none.
      await app.page.waitForTimeout(3000);
      await app.idle();
      expect(await squiggles(app)).toBe(0);
    });
  });
}
