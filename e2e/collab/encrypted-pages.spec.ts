// What is kept in the account of an HTML page's results, for the people it is shared with, never holds an encrypted document's text: not what
// it showed through notes, by live blocks and embeds in any mix (docs/encrypted-folders.md, docs/html-pages.md §5).

import type { Page } from '@playwright/test';
import { App, expect, test } from '../fixtures';
import { CLIENT_ORIGIN } from '../ports.ts';
import { append, block, encrypt, inAccount, leaked, open, pageKept } from './encryptedLive';
import { newPerson, shareWith, signInAs, uploadDoc } from './helpers';

const upload = async (page: Page, name: string, text: string): Promise<string> => (await uploadDoc(page, name, Buffer.from(text))).id;
const html = (body: string): string => `<!doctype html>\n<title>Page</title>\n<h1>Page</h1>\n${body}\n`;
const showing = (source: string): string => html(`<golem-embed src="${source}"></golem-embed>`);

test('what a shared page showed through a note that embeds a document goes once that is encrypted, whatever is between them', async ({ browser }) => {
  test.setTimeout(200_000);
  const { page, app, context } = await newPerson(browser, 'pages-near');
  const reader = await newPerson(browser, 'pages-reader');
  await reader.page.goto(CLIENT_ORIGIN);
  await page.goto(CLIENT_ORIGIN);
  const secret = await upload(page, 'Secret.md', '# Plan\n\nhush-one\n');
  const near = await upload(page, 'Near.md', 'Near.\n\n![[Secret]]\n\nEnd.\n');
  const far = await upload(page, 'Far.md', `Far.\n\n${block('Near.md')}\nEnd.\n`);
  const linked = await upload(page, 'Linked.md', 'See [[Secret]] and [[Near]].\n');
  await app.goto('?doc=welcome');
  await open(page, app, near);
  await append(page, app, near, ' x'); // its file has what it embeds
  await open(page, app, far);
  await expect.poll(async () => leaked(await inAccount(page, far)), { timeout: 40_000 }).toEqual(['hush-one']);
  await open(page, app, linked);
  const pages = {
    near: await upload(page, 'Near.html', showing('Near.md')),
    far: await upload(page, 'Far.html', showing('Far.md')),
    script: await upload(page, 'Script.html', html('<p id="out"></p>\n<script>golem.embed("Near.md").then((text) => { document.getElementById("out").innerHTML = text; });</script>')),
  };
  const unrelated = await upload(page, 'Linked.html', showing('Linked.md'));
  for (const [name, id] of Object.entries(pages)) {
    await open(page, app, id);
    await expect.poll(async () => leaked(await pageKept(page, id)), { timeout: 30_000, message: name }).toEqual(['hush-one']);
  }
  await open(page, app, unrelated);
  await expect.poll(() => pageKept(page, unrelated), { timeout: 30_000 }).toContain('See');
  await shareWith(page, pages.near, reader.email, 'viewer');

  await encrypt(page, app, secret, true);
  for (const [name, id] of Object.entries(pages)) await expect.poll(async () => leaked(await pageKept(page, id)), { timeout: 25_000, message: name }).toEqual([]);
  expect(leaked(await pageKept(reader.page, pages.near))).toEqual([]);
  expect(await pageKept(page, unrelated), 'one that only links to it is left alone').toContain('See');

  // Opened again, its readers have the rest of it.
  await open(page, app, pages.near);
  await expect.poll(() => pageKept(reader.page, pages.near), { timeout: 30_000 }).toContain('Near.');
  expect(leaked(await pageKept(reader.page, pages.near))).toEqual([]);
  await reader.context.close();
  await context.close();
});

test('a page first opened after a document is encrypted, unlocked or locked, sends nothing of it', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, app, context } = await newPerson(browser, 'pages-later');
  await page.goto(CLIENT_ORIGIN);
  const secret = await upload(page, 'Secret.md', '# Plan\n\nhush-one\n');
  const near = await upload(page, 'Near.md', 'Near.\n\n![[Secret]]\n\nEnd.\n');
  const reads = html('<p id="out"></p>\n<script>golem.read("Host.md").then((note) => { document.getElementById("out").textContent = note.text; });</script>');
  const host = await upload(page, 'Host.md', `Host.\n\n${block('Secret.md#Plan')}\nEnd.\n`);
  const pages = [await upload(page, 'Page.html', showing('Near.md')), await upload(page, 'Reads.html', reads)];
  const sent: string[] = [];
  page.on('request', (request) => /\/page$/.test(new URL(request.url()).pathname) && request.method() === 'PUT' && sent.push(request.postData() ?? ''));
  await app.goto('?doc=welcome');
  for (const id of [near, host]) {
    await open(page, app, id);
    await append(page, app, id, ' x');
  }
  await encrypt(page, app, secret, true);
  for (const when of ['unlocked', 'locked']) {
    for (const [k, id] of pages.entries()) {
      sent.length = 0;
      await open(page, app, id);
      if (when === 'unlocked') await expect.poll(() => sent.length, { timeout: 25_000, message: `${when} ${k}` }).toBeGreaterThan(0);
      else await page.waitForTimeout(6000);
      expect(leaked(sent.join()), `${when} ${k}`).toEqual([]);
      expect(await pageKept(page, id), `${when} ${k}`).toContain(k ? 'Host.' : 'Near.');
      expect(leaked(await pageKept(page, id)), `${when} ${k}`).toEqual([]);
    }
    await page.goto(`${CLIENT_ORIGIN}/?doc=welcome`); // which locks it
    await app.ready();
  }
  await context.close();
});

test('a page open beside what is encrypted is shown again and kept without it, and a file that can’t be read holds up no other page', async ({ browser }) => {
  test.setTimeout(200_000);
  const { page, app, context, email } = await newPerson(browser, 'pages-open');
  await page.goto(CLIENT_ORIGIN);
  const secret = await upload(page, 'Secret.md', '# Plan\n\nhush-one\n');
  await upload(page, 'Plain.md', '# Plan\n\nopen-one\n');
  await upload(page, 'Bad.svg', '<svg xmlns="http://www.w3.org/2000/svg" data-golem-live="Secret.md"><g data-golem-live="Secret.md"><rect</svg>');
  const near = await upload(page, 'Near.md', 'Near.\n\n![[Secret]]\n\nEnd.\n');
  await app.goto('?doc=welcome');
  await open(page, app, near);
  await append(page, app, near, ' x');
  const first = await upload(page, 'First.html', showing('Near.md'));
  const other = await upload(page, 'Other.html', showing('Plain.md'));
  await open(page, app, first);
  await expect.poll(async () => leaked(await pageKept(page, first)), { timeout: 30_000 }).toEqual(['hush-one']);
  // Encrypted from another device, with the page on screen here.
  const elsewhere = await browser.newContext();
  await signInAs(elsewhere, email);
  const there = new App(await elsewhere.newPage());
  await there.goto('?doc=welcome');
  await encrypt(there.page, there, secret, true);
  await page.evaluate(() => (window as unknown as { library: { refresh(): Promise<void> } }).library.refresh());
  await expect.poll(() => pageKept(page, first), { timeout: 40_000 }).toContain('Near.');
  await expect.poll(async () => leaked(await pageKept(page, first)), { timeout: 40_000 }).toEqual([]);
  await expect.poll(() => pageKept(page, first), { timeout: 40_000 }).toContain('Near.');
  // Bad.svg can't be read, now or later: pages that don't show it are kept all the same.
  await open(page, app, other);
  await expect.poll(() => pageKept(page, other), { timeout: 20_000 }).toContain('open-one');
  await elsewhere.close();
  await context.close();
});
