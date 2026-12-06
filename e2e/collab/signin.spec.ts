// Sign-in state: what a guest sees, the sign-in dialog, signing in and out, and what signing out
// and Clear Local Data do to what is kept in the browser. See helpers.ts for how a guest (signed-out)
// browser is made against the dev server.

import { test, expect, App } from '../fixtures';
import { newPerson, signedOutContext, signOutContext, statusLine, waitSaved, waitForCloudDoc } from './helpers';
import { waitForSaved } from '../files/helpers';
import type { Page } from '@playwright/test';

const signInDialog = (page: Page) => page.locator('dialog[open]').filter({ hasText: 'Not now' });
const me = (page: Page) => page.evaluate(async () => ((await (await fetch('/api/auth/me')).json()) as { user: { email: string } | null }).user);

async function guest(browser: import('@playwright/test').Browser) {
  const context = await signedOutContext(browser);
  const page = await context.newPage();
  return { context, page, app: new App(page) };
}

/** The save indicator's panel (how the open document is saved). */
async function openSyncPanel(page: Page) {
  await page.locator('.wm-sync').click();
  return page.locator('.wm-sync-panel');
}

/** The Sign in button at the top right, which a guest sees instead of the person icon. */
const signInButton = (page: Page) => page.getByRole('button', { name: 'Sign in', exact: true });

/** The account's panel (the picture or person icon): who is signed in, Sign out; on a phone, Sign in for a guest. */
async function openAccountPanel(page: Page) {
  await page.locator('.wm-account').click();
  return page.locator('.wm-sync-panel');
}

test.describe('a guest (not signed in)', () => {
  test('the server reports nobody signed in; the save indicator says it is saved in this browser and the corner offers to sign in', async ({ browser }) => {
    const { context, page, app } = await guest(browser);
    await app.blank();
    await app.type('text');
    expect(await me(page)).toBeNull();
    const button = page.locator('.wm-sync');
    await expect(button).toHaveAttribute('data-state', 'guest');
    await expect(button).toHaveAttribute('data-local', 'saved', { timeout: 15_000 });
    await expect(page.locator('.wm-account')).toHaveAttribute('data-signed-in', 'false');
    // Saved is said by the dot alone, named for screen readers; with reduced motion (no pulse for saving) it is said in words.
    await expect(button).toHaveAccessibleName('Saving: Saved');
    await expect(button.locator('.wm-sync-label')).toBeHidden();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(button.locator('.wm-sync-label')).toBeVisible();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    let panel = await openSyncPanel(page);
    await expect(panel).toContainText('Saved locally');
    await expect(panel).toContainText('isn’t uploaded anywhere');
    await expect(panel.getByRole('button', { name: 'Sign in…' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    // Not a person icon with a panel: one button that asks to sign in, and says why in its tip.
    const signIn = signInButton(page);
    await expect(signIn).toBeVisible();
    await expect(signIn).not.toHaveAttribute('aria-haspopup');
    await expect(signIn).toHaveAttribute('title', /Without an account, Golem Docs still works/);
    await signIn.click();
    await expect(signInDialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.wm-sync-panel')).toHaveCount(0);
    await context.close();
  });

  test('on a phone there is no room for the words: the person icon opens a panel that offers to sign in', async ({ browser }) => {
    const { context, page, app } = await guest(browser);
    await app.blank();
    await page.setViewportSize({ width: 375, height: 760 });
    await expect(signInButton(page)).toHaveCount(0);
    const panel = await openAccountPanel(page);
    await expect(panel).toContainText('Not signed in');
    await panel.getByRole('button', { name: 'Sign in…' }).click();
    await expect(signInDialog(page)).toBeVisible();
    await context.close();
  });

  test('a guest still edits and the document is kept in this browser', async ({ browser }) => {
    const { context, page, app } = await guest(browser);
    await app.blank();
    await app.type('kept locally');
    await expect(page).toHaveURL(/\?doc=local%3A/, { timeout: 15_000 });
    await waitForSaved(page); // a reload before the autosave has run would lose the typing
    await page.reload();
    await app.ready();
    await expect.poll(() => app.text()).toBe('kept locally');
    // Nothing went to an account.
    expect((await page.request.get('/api/documents')).status()).toBe(401);
    await context.close();
  });

  test('cloud endpoints refuse a guest with 401', async ({ browser }) => {
    const { context, page, app } = await guest(browser);
    await app.goto('?doc=welcome');
    for (const path of ['/api/documents', '/api/shared', '/api/subscription']) {
      const response = await page.request.get(path);
      expect(response.status(), path).toBe(401);
      expect(await response.json()).toEqual({ error: 'not signed in' });
    }
    await context.close();
  });

  test('File > Share for a guest says to sign in to share, with a button that does', async ({ browser }) => {
    const { context, page, app } = await guest(browser);
    await app.blank();
    await app.type('text');
    await app.menu('File', 'Share');
    const dialog = page.locator('dialog.wm-share');
    await expect(dialog.getByText('Sign in to share this document')).toBeVisible();
    await expect(dialog.getByLabel('Email address')).toHaveCount(0);
    const signIn = dialog.getByRole('button', { name: 'Sign in…' });
    await expect(signIn).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'Sign in' })).toBeVisible();
    await context.close();
  });

  test('the dashboard lists what is saved in this browser, with no account controls', async ({ browser }) => {
    const { context, page, app } = await guest(browser);
    await app.blank();
    await app.type('listed');
    await expect(page).toHaveURL(/\?doc=local%3A/, { timeout: 15_000 });
    await app.menu('File', 'Open');
    const dashboard = page.locator('.wm-dashboard');
    await expect(dashboard).toBeVisible();
    await expect(dashboard.getByText(/Document1/).first()).toBeVisible();
    await expect(dashboard.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
    await expect(dashboard.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
    await context.close();
  });
});

test.describe('the sign-in dialog', () => {
  test('lists the providers as links that come back to the open document', async ({ browser }) => {
    const { context, page, app } = await guest(browser);
    await app.blank();
    await app.type('before signing in');
    await signInButton(page).click();
    const dialog = signInDialog(page);
    await expect(dialog.getByText('Sign in to subscribe to sync, share documents')).toBeVisible();
    const google = dialog.getByRole('link', { name: 'Continue with Google' });
    const dev = dialog.getByRole('link', { name: /^Continue with Dev User/ });
    await expect(google).toBeVisible();
    await expect(dev).toBeVisible();
    // Signing in keeps the document first, and returns to it.
    await expect(google).toHaveAttribute('href', /^\/api\/auth\/start\/google\?return=/);
    const href = (await dev.getAttribute('href'))!;
    expect(href).toMatch(/^\/api\/auth\/start\/dev\?return=/);
    const back = decodeURIComponent(new URL(href, 'http://x').searchParams.get('return')!);
    expect(back).toMatch(/^\/\?doc=local:[0-9a-f-]{36}$/);
    await context.close();
  });

  test('"Not now", the close button and Escape all dismiss it', async ({ browser }) => {
    const { context, page, app } = await guest(browser);
    await app.blank();
    const dialog = signInDialog(page);
    for (const dismiss of [
      () => dialog.getByRole('button', { name: 'Not now' }).click(),
      () => dialog.getByRole('button', { name: /close/i }).click(),
      () => page.keyboard.press('Escape'),
    ]) {
      await signInButton(page).click();
      await expect(dialog).toBeVisible();
      await dismiss();
      await expect(dialog).toHaveCount(0);
    }
    // Still a guest, still editing.
    expect(await me(page)).toBeNull();
    await context.close();
  });

  test('a cancelled or failed attempt (?auth_error=) is explained in the dialog and the URL is cleaned', async ({ browser }) => {
    for (const [reason, message] of [
      ['denied', 'Sign-in was cancelled.'],
      ['failed', 'Sign-in failed. Please try again.'],
      ['state', 'Sign-in failed. Please try again.'],
    ] as const) {
      const { context, page, app } = await guest(browser);
      await app.goto(`?doc=welcome&auth_error=${reason}`);
      await signInButton(page).click();
      await expect(signInDialog(page).getByRole('alert')).toHaveText(message);
      expect(new URL(page.url()).searchParams.has('auth_error')).toBe(false);
      await context.close();
    }
  });

  test('choosing a provider signs in and returns to the same document', async ({ browser }) => {
    const { context, page, app } = await guest(browser);
    await app.blank();
    await app.type('my draft');
    await signInButton(page).click();
    await signInDialog(page).getByRole('link', { name: /^Continue with Dev User/ }).click();
    await app.ready();
    await expect(page).toHaveURL(/\?doc=local%3A[0-9a-f-]{36}$/);
    expect((await me(page))?.email).toBe('e2e@example.com');
    // The document came along, and the button now reports saving to the account.
    await expect.poll(() => app.text()).toBe('my draft');
    await expect(page.locator('.wm-account')).toHaveAttribute('data-signed-in', 'true');
    await waitSaved(page);
    await context.close();
  });
});

test.describe('while the page asks who is signed in', () => {
  /** Notes, every few milliseconds from the page's start, whether a "Sign in" button showed in the corner. */
  const watchForSignIn = (page: Page) =>
    page.addInitScript(() => {
      const w = window as unknown as { sawSignIn: boolean };
      w.sawSignIn = false;
      setInterval(() => {
        const button = document.querySelector<HTMLElement>('.wm-account');
        if (button && !button.hidden && button.dataset.signedIn === 'false') w.sawSignIn = true;
      }, 5);
    });
  /**
   * The sign-in check answers late, as on a slow connection: held until `answer()` lets it go (not for a set time, which a busy
   * machine's slow page load could outlast, so the check would be answered before the test had looked).
   */
  const slowSignInCheck = async (page: Page): Promise<{ answer: () => void }> => {
    let answer = (): void => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route('**/api/auth/me', async (route) => {
      await held;
      await route.continue();
    });
    return { answer: () => answer() };
  };

  test('someone signed in never sees "Sign in" flash: the corner shows them from the start', async ({ browser }) => {
    const person = await newPerson(browser, 'flash');
    await person.app.goto('?doc=welcome');
    await expect(person.page.locator('.wm-account')).toHaveAttribute('data-signed-in', 'true');
    await watchForSignIn(person.page);
    const check = await slowSignInCheck(person.page);
    const answered = person.page.waitForResponse('**/api/auth/me');
    await person.page.reload();
    await person.app.ready();
    await expect(person.page.locator('.wm-account')).toHaveAttribute('data-signed-in', 'true');
    check.answer();
    await answered;
    await expect(person.page.locator('.wm-account')).toHaveAttribute('data-signed-in', 'true');
    expect(await person.page.evaluate(() => (window as unknown as { sawSignIn: boolean }).sawSignIn)).toBe(false);
    await person.context.close();
  });

  test('a guest sees nothing in the corner until the answer comes, then Sign in', async ({ browser }) => {
    const { context, page, app } = await guest(browser);
    const check = await slowSignInCheck(page);
    const answered = page.waitForResponse('**/api/auth/me');
    await app.goto('?doc=welcome');
    await expect(page.locator('.wm-account')).toBeHidden();
    check.answer();
    await answered;
    await expect(signInButton(page)).toBeVisible();
    await context.close();
  });
});

test.describe('signed in', () => {
  test('the save indicator says saved to the cloud and the account menu names the account', { tag: '@heavy' }, async ({ browser }) => {
    const person = await newPerson(browser, 'acct');
    await person.app.blank();
    await person.app.type('hi');
    await waitSaved(person.page);
    await expect(person.page.locator('.wm-account')).toHaveAttribute('data-signed-in', 'true');
    let panel = await openSyncPanel(person.page);
    await expect(panel).toContainText('Saved to cloud');
    await expect(panel).toContainText('Last saved');
    await person.page.keyboard.press('Escape');
    panel = await openAccountPanel(person.page);
    await expect(panel).toContainText(`Signed in as ${person.email}`);
    await expect(panel.getByRole('button', { name: 'Sign in…' })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Sign out' })).toBeVisible();
    expect((await me(person.page))?.email).toBe(person.email);
    await person.context.close();
  });

  test('an account that has sync without paying is not told it has no sync, and may still subscribe', async ({ browser }) => {
    const person = await newPerson(browser, 'acct');
    // The local server gives every account sync (as golemdocs.com does while it asks no one to pay).
    expect(((await (await person.page.request.get('/api/subscription')).json()) as { active: boolean; sync: boolean })).toMatchObject({ active: false, sync: true });
    await person.app.blank();
    const panel = await openAccountPanel(person.page);
    await expect(panel).toContainText(`Signed in as ${person.email}`);
    await expect(panel).not.toContainText('sync subscription');
    await expect(panel.getByRole('button', { name: 'Subscribe…' })).toBeVisible();
    await person.context.close();
  });

  test('the dashboard lists the account\'s documents, with no account controls', async ({ browser }) => {
    const person = await newPerson(browser, 'acct');
    await person.app.blank();
    await person.app.type('in the account');
    await waitSaved(person.page);
    await waitForCloudDoc(person.page);
    await person.app.menu('File', 'Open');
    const dashboard = person.page.locator('.wm-dashboard');
    await expect(dashboard).toBeVisible();
    await expect(dashboard.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
    await expect(dashboard.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
    await expect(dashboard.getByText(/Document1/).first()).toBeVisible();
    await person.context.close();
  });
});

test.describe('signing out', () => {
  test('ends the session, returns to a clean URL and removes the account\'s documents from this browser', async ({ browser }) => {
    const person = await newPerson(browser, 'out');
    await person.app.blank();
    await person.app.type('account doc');
    await waitSaved(person.page);
    await waitForCloudDoc(person.page);
    await expect(person.page).toHaveURL(/\?doc=local%3A/);
    const localUrl = person.page.url();
    const panel = await openAccountPanel(person.page);
    await panel.getByRole('button', { name: 'Sign out' }).click();
    await expect(person.page).not.toHaveURL(/\?doc=/, { timeout: 15_000 });
    await person.app.ready();
    expect(new URL(person.page.url()).search).not.toContain('doc=local');
    expect(await me(person.page)).toBeNull();
    await expect(person.page.locator('.wm-sync')).toHaveAttribute('data-state', 'guest');
    await expect(person.page.locator('.wm-account')).toHaveAttribute('data-signed-in', 'false');
    // The session is really gone: the API refuses, and the cookie no longer works.
    expect((await person.page.request.get('/api/documents')).status()).toBe(401);
    // The copy kept in this browser went with it.
    await person.page.goto(localUrl);
    await person.app.ready();
    await expect.poll(() => statusLine(person.page)).toContain('no longer saved in this browser');
    await person.context.close();
  });

  test('the documents stay in the account: signing back in finds them', async ({ browser }) => {
    const person = await newPerson(browser, 'back');
    await person.app.blank();
    await person.app.type('come back to me');
    await waitSaved(person.page);
    const doc = await waitForCloudDoc(person.page);
    const panel = await openAccountPanel(person.page);
    await panel.getByRole('button', { name: 'Sign out' }).click();
    await expect(person.page).not.toHaveURL(/\?doc=/, { timeout: 15_000 });
    await person.app.ready();
    // Sign back in as the same account.
    const { signInAs } = await import('./helpers');
    await signInAs(person.context, person.email);
    await person.page.goto(`/?doc=cloud:${doc.id}`);
    await person.app.ready();
    await expect.poll(() => person.app.text()).toBe('come back to me');
    await person.context.close();
  });

  test('offline with unsent changes it asks first; Cancel keeps you signed in', async ({ browser }) => {
    const person = await newPerson(browser, 'unsent');
    await person.app.blank();
    await person.app.type('saved part');
    await waitSaved(person.page);
    await person.context.setOffline(true);
    await person.app.type(' unsent part');
    const panel = await openAccountPanel(person.page);
    await panel.getByRole('button', { name: 'Sign out' }).click();
    const confirm = person.page.locator('dialog[open]').filter({ hasText: 'Sign Out Anyway' });
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText('you’re offline');
    await expect(confirm).toContainText('would be lost');
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm).toHaveCount(0);
    await person.context.setOffline(false);
    expect((await me(person.page))?.email).toBe(person.email);
    await expect.poll(() => person.app.text()).toBe('saved part unsent part');
    await person.context.close();
  });
});

test.describe('Clear Local Data', () => {
  async function confirmDialog(page: Page, confirmLabel: string) {
    return page.locator('dialog[open]').filter({ hasText: confirmLabel });
  }

  test('Cancel changes nothing', async ({ browser }) => {
    const { context, page, app } = await guest(browser);
    await app.blank();
    await app.type('keep me');
    await expect(page).toHaveURL(/\?doc=local%3A/, { timeout: 15_000 });
    const url = page.url();
    await app.menu('File', 'Clear Local Data');
    const dialog = await confirmDialog(page, 'Delete Everything');
    await expect(dialog).toContainText('This deletes');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    expect(page.url()).toBe(url);
    await context.close();
  });

  test('deletes the documents kept in the browser and starts afresh with the welcome document', async ({ browser }) => {
    const { context, page, app } = await guest(browser);
    await app.blank();
    await app.type('delete me');
    await expect(page).toHaveURL(/\?doc=local%3A/, { timeout: 15_000 });
    const url = page.url();
    await app.menu('File', 'Clear Local Data');
    const dialog = await confirmDialog(page, 'Delete Everything');
    await expect(dialog).toContainText('deletes the one document saved in this browser');
    await expect(dialog).toContainText('lost for good');
    await dialog.getByRole('button', { name: 'Delete Everything' }).click();
    await page.waitForURL((u) => u.search === '');
    await app.ready();
    await expect.poll(() => app.text()).toContain('Welcome to Golem Docs');
    expect(new URL(page.url()).search).toBe('');
    await page.goto(url);
    await app.ready();
    await expect.poll(() => statusLine(page)).toContain('no longer saved in this browser');
    await context.close();
  });

  test('signed in, it signs you out and the account\'s documents are kept', async ({ browser }) => {
    const person = await newPerson(browser, 'clear');
    await person.app.blank();
    await person.app.type('in the account');
    await waitSaved(person.page);
    await waitForCloudDoc(person.page);
    await person.app.menu('File', 'Clear Local Data');
    const dialog = await confirmDialog(person.page, 'Delete Everything');
    await expect(dialog).toContainText('Your documents are safe in your account.');
    await expect(dialog).not.toContainText('haven’t reached your account');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    expect((await me(person.page))?.email).toBe(person.email); // Cancel leaves you signed in
    await person.app.menu('File', 'Clear Local Data');
    await (await confirmDialog(person.page, 'Delete Everything')).getByRole('button', { name: 'Delete Everything' }).click();
    await person.page.waitForURL((u) => u.search === '');
    await person.app.ready();
    await expect.poll(() => person.app.text()).toContain('Welcome to Golem Docs');
    expect(await me(person.page)).toBeNull();
    await person.context.close();
  });
});

test.describe('a sign-in that runs out', () => {
  const notice = (page: Page) => page.getByRole('complementary', { name: 'Sign-in expired' });
  /** The session ends with nobody signing out, as when it reaches its age limit. */
  const expire = async (person: Awaited<ReturnType<typeof newPerson>>) => {
    await person.context.clearCookies({ name: 'session' });
    await signOutContext(person.context);
  };

  test('on load, a note names the account and says its documents are safe, until it is closed', async ({ browser }) => {
    const person = await newPerson(browser, 'lapsed');
    await person.app.blank();
    await expect(notice(person.page)).toBeHidden();
    await expire(person);
    await person.page.reload();
    await person.app.ready();
    await expect(notice(person.page)).toContainText(person.email);
    await expect(notice(person.page)).toContainText('Your documents are safe.');
    await expect(person.page.locator('.wm-shared-notice')).toBeHidden();

    await person.page.reload();
    await person.app.ready();
    await expect(notice(person.page)).toBeVisible();

    await notice(person.page).getByRole('button', { name: 'Sign in…' }).click();
    const dialog = signInDialog(person.page);
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Not now' }).click();

    await notice(person.page).getByRole('button', { name: 'Close' }).click();
    await expect(notice(person.page)).toBeHidden();
    await person.page.reload();
    await person.app.ready();
    await expect(person.page.locator('.wm-account')).toHaveAttribute('data-signed-in', 'false');
    await expect(notice(person.page)).toBeHidden();
    await person.context.close();
  });

  test('while the page is open, the note shows when the account refuses a save', { tag: '@heavy' }, async ({ browser }) => {
    const person = await newPerson(browser, 'lapsed-open');
    await person.app.blank();
    await person.app.type('first');
    await waitForCloudDoc(person.page);
    await person.page.route('**/api/documents**', (route) => route.fulfill({ status: 401, json: { error: 'not signed in' } }));
    await person.app.type(' more');
    await expect(notice(person.page)).toContainText(person.email, { timeout: 15_000 });
    await person.context.close();
  });

  test('signing out on purpose shows no note', { tag: '@heavy' }, async ({ browser }) => {
    const person = await newPerson(browser, 'left');
    await person.app.blank();
    await person.app.type('kept in the account');
    await waitForCloudDoc(person.page);
    const panel = await openAccountPanel(person.page);
    await panel.getByRole('button', { name: 'Sign out' }).click();
    await person.page.waitForURL((u) => u.search === '');
    await person.app.ready();
    await expect(person.page.locator('.wm-account')).toHaveAttribute('data-signed-in', 'false');
    await expect(notice(person.page)).toBeHidden();
    await person.context.close();
  });
});
