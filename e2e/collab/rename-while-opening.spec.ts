// A document of the account renamed before it has finished opening keeps the new name, in the account too.

import type { Page } from '@playwright/test';
import { fixture, importFile, text } from '../files/helpers';
import { expect, test } from '../fixtures';
import { cloudDocs, makeDocx, newPerson, openCloud, uploadDoc } from './helpers';

/** Holds back what the page asks its workers, so an opening takes as long as the test needs. */
async function canHold(page: Page): Promise<{ hold: () => Promise<void>; release: () => Promise<void> }> {
  await page.addInitScript(() => {
    const held: (() => void)[] = [];
    const hold = { on: false, release: () => ((hold.on = false), held.splice(0).forEach((send) => send())) };
    (window as unknown as { hold: typeof hold }).hold = hold;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      const send = () => (post as (...a: unknown[]) => void).apply(this, args);
      if (hold.on) held.push(send);
      else send();
    } as typeof post;
  });
  const hold = () => page.evaluate(() => void ((window as unknown as { hold: { on: boolean } }).hold.on = true));
  const release = () => page.evaluate(() => (window as unknown as { hold: { release(): void } }).hold.release());
  return { hold, release };
}

test('a document opened from the account and renamed while it opens is renamed in the account', async ({ browser }) => {
  const { page, context } = await newPerson(browser, 'rename-opening');
  const { hold, release } = await canHold(page);
  const plan = await uploadDoc(page, 'Plan.docx', await makeDocx(browser, ['The plan.']));
  const other = await uploadDoc(page, 'Other.docx', await makeDocx(browser, ['The other.']));
  const names = async () => (await cloudDocs(page)).map((d) => d.name).sort();
  const title = page.getByLabel('Document name');
  const rename = async (typed: string) => {
    await title.click();
    await title.fill(typed);
    await page.keyboard.press('Enter');
  };

  const app = await openCloud(page, other.id);
  await hold();
  await page.evaluate((id) => void window.golem.doc.open(`cloud:${id}`), plan.id);
  await expect(title).toHaveValue('Plan');
  await rename('Plan B');
  await release();
  await expect.poll(() => app.text()).toContain('The plan.');
  await expect(title).toHaveValue('Plan B');
  await expect.poll(names, { timeout: 20_000 }).toEqual(['Other.docx', 'Plan B.docx']);

  // Left for another document before it has been read: still renamed, and only it.
  await page.evaluate((id) => window.golem.doc.open(`cloud:${id}`), other.id);
  await expect(title).toHaveValue('Other');
  await hold();
  await page.evaluate((id) => void window.golem.doc.open(`cloud:${id}`), plan.id);
  await expect(title).toHaveValue('Plan B');
  await rename('Plan C');
  await page.evaluate((id) => void window.golem.doc.open(`cloud:${id}`), other.id);
  await expect(title).toHaveValue('Other');
  await expect.poll(names, { timeout: 20_000 }).toEqual(['Other.docx', 'Plan C.docx']);
  await release();
  await expect.poll(() => app.text()).toContain('The other.');
  await expect(title).toHaveValue('Other');
  expect(await names()).toEqual(['Other.docx', 'Plan C.docx']);
  await context.close();
});

test('a .wdoc still becomes the kind it holds, under the name given while it opens', async ({ browser }) => {
  const { page, context, app } = await newPerson(browser, 'rename-wdoc');
  const { hold, release } = await canHold(page);
  await app.goto('?doc=welcome');
  // A Markdown document as the app keeps it, uploaded as a .wdoc: that it is Markdown is known only once it has been read.
  await importFile(app, text('Source.md', '# The note'));
  await expect.poll(async () => (await cloudDocs(page)).map((d) => d.name), { timeout: 20_000 }).toContain('Source.md');
  const source = (await cloudDocs(page)).find((d) => d.name === 'Source.md')!;
  const bytes = await (await page.request.get(`/api/documents/${source.id}`)).body();
  const [plain, renamed] = [await uploadDoc(page, 'Plain.wdoc', bytes), await uploadDoc(page, 'Note.wdoc', bytes)];
  const title = page.getByLabel('Document name');
  const chip = page.locator('.wm-doctitle .wm-format-chip .wm-dropdown-name');
  await page.reload();
  await app.ready();

  await page.evaluate((id) => window.golem.doc.open(`cloud:${id}`), plain.id);
  await expect(title).toHaveValue('Plain');
  await expect(chip).toHaveText('.md');

  await hold();
  await page.evaluate((id) => void window.golem.doc.open(`cloud:${id}`), renamed.id);
  await expect(title).toHaveValue('Note');
  await title.click();
  await title.fill('Note B');
  await page.keyboard.press('Enter');
  await release();
  await expect.poll(() => app.text()).toContain('The note');
  await expect(chip).toHaveText('.md');
  await expect(title).toHaveValue('Note B');
  await expect.poll(async () => (await cloudDocs(page)).find((d) => d.id === renamed.id)?.name, { timeout: 20_000 }).toBe('Note B.md');
  await context.close();
});

test('an old Word file renamed while it opens, and left before it has been read, still opens', async ({ browser }) => {
  const { page, context } = await newPerson(browser, 'rename-doc');
  const { hold, release } = await canHold(page);
  const old = await uploadDoc(page, 'Old.doc', fixture('word97.doc').buffer);
  const other = await uploadDoc(page, 'Other.docx', await makeDocx(browser, ['The other.']));
  const title = page.getByLabel('Document name');
  const app = await openCloud(page, other.id);
  await hold();
  await page.evaluate((id) => void window.golem.doc.open(`cloud:${id}`), old.id);
  await expect(title).toHaveValue('Old');
  await title.click();
  await title.fill('Report');
  await page.keyboard.press('Enter');
  await page.evaluate((id) => void window.golem.doc.open(`cloud:${id}`), other.id);
  await expect(title).toHaveValue('Other');
  // Its bytes are still an old Word file's, and its name says so.
  await expect.poll(async () => (await cloudDocs(page)).find((d) => d.id === old.id)?.name, { timeout: 20_000 }).toBe('Report.doc');
  await release();
  await expect.poll(() => app.text()).toContain('The other.');
  await page.evaluate((id) => window.golem.doc.open(`cloud:${id}`), old.id);
  await expect(title).toHaveValue('Report');
  await expect.poll(() => app.text()).toContain('Report Title');
  await context.close();
});

test('renamed while it opens with the account out of reach, and left before it has been read: renamed once the account is back', async ({ browser }) => {
  const { page, context } = await newPerson(browser, 'rename-offline');
  const { hold, release } = await canHold(page);
  const plan = await uploadDoc(page, 'Plan.docx', await makeDocx(browser, ['The plan.']));
  const other = await uploadDoc(page, 'Other.docx', await makeDocx(browser, ['The other.']));
  const title = page.getByLabel('Document name');
  const source = () => page.evaluate(() => new URLSearchParams(location.search).get('doc')!);
  const open = (doc: string) => page.evaluate((d) => void window.golem.doc.open(d), doc);
  // Both opened once, so this browser has copies.
  const app = await openCloud(page, plan.id);
  await expect.poll(source).toMatch(/^local:/);
  const planHere = await source();
  await page.evaluate((id) => window.golem.doc.open(`cloud:${id}`), other.id);
  await expect(title).toHaveValue('Other');
  await expect.poll(source).toMatch(/^local:/);
  const otherHere = await source();

  await page.route('**/api/**', (route) => route.abort('internetdisconnected'));
  await hold();
  await open(planHere);
  await expect(title).toHaveValue('Plan');
  await title.click();
  await title.fill('Plan A');
  await page.keyboard.press('Enter');
  // Kept here, and then named again.
  await expect.poll(() => page.evaluate(async () => JSON.stringify(await new Promise((resolve) => {
    const request = indexedDB.open('word');
    request.onsuccess = () => {
      const all = request.result.transaction('meta').objectStore('meta').getAll();
      all.onsuccess = () => (request.result.close(), resolve(all.result));
    };
  })))).toContain('Plan A.docx');
  await title.click();
  await title.fill('Plan B');
  await page.keyboard.press('Enter');
  await open(otherHere);
  await expect(title).toHaveValue('Other');
  await release();
  await expect.poll(() => app.text()).toContain('The other.');
  await page.evaluate((d) => window.golem.doc.open(d), planHere);
  await expect(title).toHaveValue('Plan B');
  await expect.poll(() => app.text()).toContain('The plan.');

  await page.unroute('**/api/**');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(async () => (await cloudDocs(page)).map((d) => d.name).sort(), { timeout: 30_000 }).toEqual(['Other.docx', 'Plan B.docx']);
  await context.close();
});

for (const late of [false, true])
  test(`renamed in the Files sidebar while it downloads from the account, and left before it is here: this browser has the new name too${late ? ', the account answering last' : ''}`, async ({ browser }) => {
    const { page, context } = await newPerson(browser, `rename-downloading-${late}`);
    const plan = await uploadDoc(page, 'Plan.docx', await makeDocx(browser, ['The plan.']));
    const app = await openCloud(page, (await uploadDoc(page, 'Other.docx', await makeDocx(browser, ['The other.']))).id);
    if (!(await page.locator('.wm-files').isVisible())) await app.menu('Window', 'Files Sidebar');
    let download = () => {};
    let asked = false;
    const held = new Promise<void>((resolve) => (download = resolve));
    await page.route(`**/documents/${plan.id}/**`, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      asked = true;
      await held;
      await route.fallback();
    });
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route(`**/documents/${plan.id}`, async (route) => {
      if (late && route.request().method() === 'PATCH') {
        const response = await route.fetch();
        await answered;
        return route.fulfill({ response });
      }
      if (route.request().method() !== 'GET') return route.fallback();
      asked = true;
      await held;
      await route.fallback();
    });
    await page.evaluate((id) => void window.golem.doc.open(`cloud:${id}`), plan.id);
    await expect.poll(() => asked).toBe(true);
    await page.locator('.wm-files .wm-files-file').filter({ hasText: 'Plan' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await page.locator('.wm-files-rename').fill('Trip');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await cloudDocs(page)).map((d) => d.name).sort()).toEqual(['Other.docx', 'Trip.docx']);
    await page.evaluate(() => void window.golem.doc.open('welcome'));
    await expect(page.getByLabel('Document name')).toHaveValue(/Welcome/);
    download();
    const here = () =>
      page.evaluate(
        () =>
          new Promise<string[]>((resolve) => {
            const request = indexedDB.open('word');
            request.onsuccess = () => {
              const all = request.result.transaction('meta').objectStore('meta').getAll();
              all.onsuccess = () => (request.result.close(), resolve((all.result as { name: string }[]).map((d) => d.name).sort()));
            };
          }),
      );
    if (late) {
      await expect.poll(here).toEqual(['Other.docx', 'Plan.docx']);
      answer();
    }
    await expect.poll(here).toEqual(['Other.docx', 'Trip.docx']);
    await context.close();
  });

test('renamed while it opens, and the account never answers: everything else is still opened and saved, and the last name gets there in the end', async ({ browser }) => {
  const { page, context } = await newPerson(browser, 'rename-unanswered');
  const { hold, release } = await canHold(page);
  const plan = await uploadDoc(page, 'Plan.docx', await makeDocx(browser, ['The plan.']));
  const other = await uploadDoc(page, 'Other.docx', await makeDocx(browser, ['The other.']));
  const title = page.getByLabel('Document name');
  const source = () => page.evaluate(() => new URLSearchParams(location.search).get('doc')!);
  const app = await openCloud(page, plan.id);
  await expect.poll(source).toMatch(/^local:/);
  const planHere = await source();
  await page.evaluate((id) => window.golem.doc.open(`cloud:${id}`), other.id);
  await expect(title).toHaveValue('Other');
  await expect.poll(source).toMatch(/^local:/);
  const otherHere = await source();
  const here = () =>
    page.evaluate(
      () =>
        new Promise<string[]>((resolve) => {
          const request = indexedDB.open('word');
          request.onsuccess = () => {
            const all = request.result.transaction('meta').objectStore('meta').getAll();
            all.onsuccess = () => (request.result.close(), resolve((all.result as { name: string }[]).map((d) => d.name).sort()));
          };
        }),
    );

  let answer = () => {};
  let asked = 0;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  await page.route(`**/api/documents/${plan.id}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    asked++;
    await answered;
    await route.fallback();
  });
  await hold();
  await page.evaluate((d) => void window.golem.doc.open(d), planHere);
  await expect(title).toHaveValue('Plan');
  for (const name of ['Plan A', 'Plan B']) {
    await title.click();
    await title.fill(name);
    await page.keyboard.press('Enter');
    await expect.poll(here).toEqual(['Other.docx', `${name}.docx`]);
  }
  expect(asked).toBe(1);
  // Another document opens, and what is done to it is saved, with no answer yet.
  await page.evaluate((d) => void window.golem.doc.open(d), otherHere);
  await expect(title).toHaveValue('Other');
  await release();
  await expect.poll(() => app.text()).toContain('The other.');
  await title.click();
  await title.fill('Other B');
  await page.keyboard.press('Enter');
  await expect.poll(here).toEqual(['Other B.docx', 'Plan B.docx']);
  expect(asked).toBe(1);
  answer();
  await expect.poll(async () => (await cloudDocs(page)).map((d) => d.name).sort(), { timeout: 30_000 }).toEqual(['Other B.docx', 'Plan B.docx']);
  await context.close();
});

test('renamed while it opens again, with an upload under the old name still on its way: the account ends up with the new name', async ({ browser }) => {
  const { page, context } = await newPerson(browser, 'rename-uploading');
  const { hold, release } = await canHold(page);
  const plan = await uploadDoc(page, 'Plan.docx', await makeDocx(browser, ['The plan.']));
  const title = page.getByLabel('Document name');
  const source = () => page.evaluate(() => new URLSearchParams(location.search).get('doc')!);
  const app = await openCloud(page, plan.id);
  await expect.poll(source).toMatch(/^local:/);
  const planHere = await source();
  let go = () => {};
  let sending = false;
  const gone = new Promise<void>((resolve) => (go = resolve));
  await page.route(`**/api/documents/${plan.id}**`, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    sending = true;
    await gone;
    await route.fallback();
  });
  await app.type('more ');
  await expect.poll(() => sending, { timeout: 20_000 }).toBe(true);
  await page.evaluate(() => window.golem.doc.open('welcome'));
  await expect(title).toHaveValue(/Welcome/);
  await hold();
  await page.evaluate((d) => void window.golem.doc.open(d), planHere);
  await expect(title).toHaveValue('Plan');
  await title.click();
  await title.fill('Trip');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await cloudDocs(page)).map((d) => d.name)).toEqual(['Trip.docx']);
  await page.evaluate(() => void window.golem.doc.open('welcome'));
  await expect(title).toHaveValue(/Welcome/);
  const uploaded = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes(plan.id));
  go();
  await uploaded;
  await expect.poll(async () => (await cloudDocs(page)).map((d) => d.name)).toEqual(['Trip.docx']);
  await page.waitForTimeout(1000);
  expect((await cloudDocs(page)).map((d) => d.name)).toEqual(['Trip.docx']);
  await release();
  await context.close();
});

/** The panel of the account button. */
async function openAccountPanel(page: Page) {
  await page.locator('.wm-account').click();
  return page.locator('.wm-sync-panel');
}

/** Opens Plan again and renames it before it has been read, so that only its name goes to the account. */
async function renameOpening(page: Page, held: { hold: () => Promise<void>; release: () => Promise<void> }, name: string): Promise<void> {
  const title = page.getByLabel('Document name');
  const source = () => page.evaluate(() => new URLSearchParams(location.search).get('doc')!);
  await expect.poll(source).toMatch(/^local:/);
  const plan = await source();
  await page.evaluate(() => window.golem.doc.open('welcome'));
  await expect(title).toHaveValue(/Welcome/);
  await held.hold();
  await page.evaluate((d) => void window.golem.doc.open(d), plan);
  await expect(title).toHaveValue('Plan');
  await title.click();
  await title.fill(name);
  await page.keyboard.press('Enter');
}

test('renamed while it opens, and the page reloaded before the account has answered: the name is sent at the next start', async ({ browser }) => {
  const { page, context } = await newPerson(browser, 'rename-reload');
  const held = await canHold(page);
  const plan = await uploadDoc(page, 'Plan.docx', await makeDocx(browser, ['The plan.']));
  const app = await openCloud(page, plan.id);
  // Asked for, and never arriving.
  let asked = false;
  await page.route(`**/api/documents/${plan.id}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    asked = true;
  });
  await renameOpening(page, held, 'Plan B');
  await expect.poll(() => asked).toBe(true);
  await page.goto('about:blank');
  await page.unroute(`**/api/documents/${plan.id}`);
  expect((await cloudDocs(page)).map((d) => d.name)).toEqual(['Plan.docx']);
  await page.goto('/?doc=welcome');
  await app.ready();
  await expect.poll(async () => (await cloudDocs(page)).map((d) => d.name), { timeout: 20_000 }).toEqual(['Plan B.docx']);
  await context.close();
});

test('renamed while it opens, then signed out at once: signing out waits for the name to reach the account', async ({ browser }) => {
  const { page, context, email } = await newPerson(browser, 'rename-signout');
  const held = await canHold(page);
  const plan = await uploadDoc(page, 'Plan.docx', await makeDocx(browser, ['The plan.']));
  const app = await openCloud(page, plan.id);
  let asked = false;
  await page.route(`**/api/documents/${plan.id}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    asked = true;
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await route.fallback().catch(() => {});
  });
  await renameOpening(page, held, 'Plan B');
  await expect.poll(() => asked).toBe(true);
  await held.release();
  await page.evaluate(() => window.golem.doc.open('welcome'));
  await openAccountPanel(page);
  const signedOut = page.waitForEvent('load', { timeout: 20_000 }); // it starts afresh
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signedOut;
  await app.ready();
  const { signInAs } = await import('./helpers');
  await signInAs(context, email);
  expect((await cloudDocs(page)).map((d) => d.name)).toEqual(['Plan B.docx']);
  await context.close();
});

test('renamed in the Files sidebar, then in its title before the account has answered the first: the title\'s name is the one it keeps', async ({ browser }) => {
  const { page, context } = await newPerson(browser, 'rename-twice');
  const plan = await uploadDoc(page, 'Plan.docx', await makeDocx(browser, ['The plan.']));
  const app = await openCloud(page, plan.id);
  const title = page.getByLabel('Document name');
  const source = () => page.evaluate(() => new URLSearchParams(location.search).get('doc')!);
  await expect.poll(source).toMatch(/^local:/);
  const here = await source();
  await page.evaluate(() => window.golem.doc.open('welcome'));
  await expect(title).toHaveValue(/Welcome/);
  if (!(await page.locator('.wm-files').isVisible())) await app.menu('Window', 'Files Sidebar');
  let go = () => {};
  const gone = new Promise<void>((resolve) => (go = resolve));
  let asked = 0;
  await page.route(`**/api/documents/${plan.id}`, async (route) => {
    if (route.request().method() !== 'PATCH' || asked++) return route.fallback();
    await gone;
    await route.fallback();
  });
  await page.locator('.wm-files .wm-files-file').filter({ hasText: 'Plan' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.locator('.wm-files-rename').fill('From the list');
  await page.keyboard.press('Enter');
  await expect.poll(() => asked).toBe(1);
  await page.evaluate((d) => window.golem.doc.open(d), here);
  await expect(title).toHaveValue('From the list');
  await title.click();
  await title.fill('From the title');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(4000); // past the pause before it is uploaded
  go();
  await expect.poll(async () => (await cloudDocs(page)).map((d) => d.name), { timeout: 20_000 }).toEqual(['From the title.docx']);
  await page.waitForTimeout(2000);
  expect((await cloudDocs(page)).map((d) => d.name)).toEqual(['From the title.docx']);
  await expect(title).toHaveValue('From the title');
  await context.close();
});
