// A note someone else shares (`![[Taxes]]` in it) never takes the text of the reader's own document of that name: what it shows is part
// of it, so its owner would get it with the next edit. What the owner's file already shows stays shown (docs/encrypted-folders.md, *Embeds*).

import type { Page } from '@playwright/test';
import { type App, expect, test } from '../fixtures';
import { buildPng } from '../files/helpers';
import { CLIENT_ORIGIN } from '../ports.ts';
import { accountBytes, cloudDocs, encryptOpenDocument, newPerson, openCloud, roomOf, shareWith, unzip, uploadDoc, type Person } from './helpers';

const MINE = Buffer.from('# Taxes\n\nhush-bob\n\n## Part\n\nhush-part\n');
const DRAWING = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><text x="5" y="20">hush-drawn</text></svg>');

/** All that can be read in stored bytes, whatever they are kept as. */
function readable(bytes: Buffer): string {
  if (bytes.toString('latin1', 0, 2) !== 'PK') return bytes.toString('latin1');
  return Object.entries(unzip(bytes)).map(([name, part]) => `${name}\n${readable(part)}`).join('\n');
}
const inAccount = async (page: Page, id: string): Promise<string> => readable(await accountBytes(page, id));
const leaked = (text: string): string[] => [...new Set(text.match(/hush-\w+|word\/media\/\S+/g) ?? [])].sort();
const updatedAt = async (page: Page, id: string) => (await cloudDocs(page)).find((d) => d.id === id)!.updatedAt;

async function openShared({ page, app }: Person, id: string): Promise<void> {
  await page.goto(`/?doc=shared:${id}`);
  await app.ready();
  await app.idle();
  await expect.poll(async () => ((await roomOf(page)) as { mode?: string } | null)?.mode, { timeout: 30_000 }).toMatch(/solo|shared/);
}

async function typeAtEnd(app: App, text: string): Promise<void> {
  await app.focus();
  await app.press('ControlOrMeta+End');
  await app.type(text);
}

/** The owner, and Bob with documents of his own under the names the note embeds. */
async function people(browser: Parameters<typeof newPerson>[0]): Promise<{ owner: Person; bob: Person }> {
  const owner = await newPerson(browser, 'owner');
  const bob = await newPerson(browser, 'bob');
  for (const { page, app } of [owner, bob]) {
    await page.goto('/?doc=welcome');
    await app.ready();
  }
  await uploadDoc(bob.page, 'Taxes.md', MINE);
  await uploadDoc(bob.page, 'Map.png', buildPng(8, 8));
  await uploadDoc(bob.page, 'Plan.svg', DRAWING);
  return { owner, bob };
}

for (const folder of [false, true])
  test(`a note shared with me${folder ? ' in a folder' : ''} takes nothing from my own documents of the names it embeds`, async ({ browser }) => {
    test.setTimeout(120_000);
    const { owner, bob } = await people(browser);
    const text = Buffer.from('Embeds:\n\n![[Taxes]]\n\n![[Taxes#Part]]\n\n![[Map.png]]\n\n![[Plan.svg]]\n\nEnd.\n');
    let id: string;
    if (folder) {
      const headers = { origin: CLIENT_ORIGIN };
      const folderId = crypto.randomUUID();
      expect((await owner.page.request.put(`/api/folders/${folderId}`, { data: { name: 'Project', parentId: null }, headers })).status()).toBe(201);
      ({ id } = (await (await owner.page.request.post(`/api/documents?name=Host.md&folder=${folderId}`, { data: text, headers })).json()) as { id: string });
      expect((await owner.page.request.put(`/api/folders/${folderId}/shares`, { data: { email: bob.email, role: 'editor' }, headers })).ok()).toBe(true);
    } else {
      ({ id } = await uploadDoc(owner.page, 'Host.md', text));
      await shareWith(owner.page, id, bob.email, 'editor');
    }
    await openShared(bob, id);
    expect.soft(leaked(await bob.app.text())).toEqual([]);
    expect.soft(await bob.app.text()).toContain('Taxes');
    await typeAtEnd(bob.app, ' edited');
    await expect.poll(() => inAccount(owner.page, id), { timeout: 30_000 }).toContain('edited');
    expect(leaked(await inAccount(owner.page, id))).toEqual([]);
    await owner.context.close();
    await bob.context.close();
  });

test('what the owner’s note shows of their own documents stays shown to me, and opening it changes nothing', async ({ browser }) => {
  test.setTimeout(150_000);
  const { owner, bob } = await people(browser);
  await uploadDoc(owner.page, 'Taxes.md', Buffer.from('# Taxes\n\nkept-owner\n'));
  const { id } = await uploadDoc(owner.page, 'Host.md', Buffer.from('Embeds:\n\n![[Taxes]]\n\nEnd.\n'));
  // One's own note shows what it embeds, shared or not, and its file has it.
  await shareWith(owner.page, id, bob.email, 'editor');
  await openCloud(owner.page, id);
  await expect.poll(() => owner.app.text(), { timeout: 20_000 }).toContain('kept-owner');
  await typeAtEnd(owner.app, ' typed');
  await expect.poll(() => inAccount(owner.page, id), { timeout: 30_000 }).toContain('typed');
  expect(await inAccount(owner.page, id)).toContain('kept-owner');
  await owner.page.goto('/?doc=welcome');
  await owner.app.ready();
  await owner.page.waitForTimeout(3000); // whatever it still sends
  const before = await updatedAt(owner.page, id);

  // Encrypted in Bob's account, his document of that name has no say in what the owner's note shows either.
  await openCloud(bob.page, (await cloudDocs(bob.page)).find((d) => d.name === 'Taxes.md')!.id);
  await encryptOpenDocument(bob.page, bob.app);
  for (let k = 0; k < 2; k++) {
    await openShared(bob, id);
    expect(await bob.app.text()).toContain('kept-owner');
    expect(leaked(await bob.app.text())).toEqual([]);
  }
  await bob.page.waitForTimeout(4000); // a save of it would have gone by now
  expect(await updatedAt(owner.page, id)).toBe(before);

  await typeAtEnd(bob.app, ' edited');
  await expect.poll(() => inAccount(owner.page, id), { timeout: 30_000 }).toContain('edited');
  const file = await inAccount(owner.page, id);
  expect(file).toContain('kept-owner');
  expect(leaked(file)).toEqual([]);
  await owner.context.close();
  await bob.context.close();
});

test('a live link pasted in a note shared with me is not filled from my own documents', async ({ browser }) => {
  test.setTimeout(120_000);
  const { owner, bob } = await people(browser);
  const { id } = await uploadDoc(owner.page, 'Host.md', Buffer.from('Pasted:\n'));
  await shareWith(owner.page, id, bob.email, 'editor');
  await openCloud(owner.page, id);
  await openShared(bob, id);
  await bob.app.focus();
  await bob.app.press('ControlOrMeta+End');
  await bob.app.press('Enter');
  await bob.page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/html', '<div data-golem-live="Taxes.md#Part"><p>nothing yet</p></div><p>after</p>');
    data.setData('text/plain', 'nothing yet');
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect.poll(() => owner.app.text(), { timeout: 30_000 }).toContain('after');
  expect.soft(leaked(await bob.app.text())).toEqual([]);
  expect.soft(leaked(await owner.app.text())).toEqual([]);
  await expect.poll(() => inAccount(owner.page, id), { timeout: 40_000 }).toContain('after');
  expect(leaked(await inAccount(owner.page, id))).toEqual([]);
  await owner.context.close();
  await bob.context.close();
});
