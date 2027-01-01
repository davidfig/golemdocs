// A Markdown note keeps how it was written when something else in it is edited (client/src/formats/markdownKept.ts).

import { expect, test } from '../fixtures';
import { cloudParts, newPerson, openCloud, others, sharedAlone, uploadDoc, waitSaved } from '../collab/helpers';

const NOTE = '# Title\n\nLine one\nLine two\n\n```js\na()\n```\n\n```python\nb()\n```\n\n<!-- hidden -->\n\n> [!note] Callout\n> its body\n\n* star\n\n|a|b|\n|--|--|\n|1|2|\n';

test('one letter typed in a note changes that letter, in what is saved, opened again and downloaded', async ({ browser }) => {
  const { page, context } = await newPerson(browser, 'markdown-kept');
  const { id } = await uploadDoc(page, 'Kept.md', Buffer.from(NOTE));
  const app = await openCloud(page, id);
  await app.focus();
  await page.keyboard.press('ControlOrMeta+Home');
  await app.type('Z');
  await waitSaved(page);
  const now = NOTE.replace('Title', 'ZTitle');
  // (Until the app first saves it, the account has the file as it was uploaded.)
  const stored = async (): Promise<string | undefined> => {
    const bytes = await (await page.request.get(`/api/documents/${id}`)).body();
    return bytes.subarray(0, 2).toString() === 'PK' ? JSON.parse((await cloudParts(page, id))['extensions/mdSource.json']!.toString()).text : undefined;
  };
  await expect.poll(stored, { timeout: 20_000 }).toBe(now);

  const again = await openCloud(page, id);
  expect((await again.download(() => again.menu('File', 'Download'))).text).toBe(now);

  // Taken out and put back with Undo, all of it is as it was written.
  await again.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await again.idle();
  await waitSaved(page);
  await page.keyboard.press('ControlOrMeta+z');
  await again.idle();
  expect((await again.download(() => again.menu('File', 'Download'))).text).toBe(now);
  await context.close();
});

test('a note two people edit at once keeps how it was written, and nothing that was taken out of it', async ({ browser }) => {
  const { owner, bob, id } = await sharedAlone(browser, 'Together.md', Buffer.from(NOTE.replace('* star', '* star\n\nSECRET\n')));
  const app = await openCloud(owner.page, id);
  await expect.poll(async () => (await others(owner.page)).length, { timeout: 30_000 }).toBe(1);
  await expect.poll(async () => (await others(bob.page)).length, { timeout: 30_000 }).toBe(1);
  await app.focus();
  await owner.page.keyboard.press('ControlOrMeta+Home');
  await app.type('Z');
  await expect.poll(() => bob.app.text(), { timeout: 20_000 }).toContain('ZTitle');
  await bob.app.focus();
  // The line with the word is the one above the table.
  await bob.page.keyboard.press('ControlOrMeta+Home');
  for (let i = 0; i < 40 && !(await bob.app.selectedText()).includes('SECRET'); i++) {
    await bob.page.keyboard.press('ArrowDown');
    await bob.page.keyboard.press('Home');
    await bob.page.keyboard.press('Shift+End');
    await bob.app.idle();
  }
  expect((await bob.app.selectedText()).trim()).toBe('SECRET');
  await bob.page.keyboard.press('Backspace');
  await expect.poll(() => app.text(), { timeout: 20_000 }).not.toContain('SECRET');
  const stored = async (): Promise<string | undefined> => {
    const bytes = await (await owner.page.request.get(`/api/documents/${id}`)).body();
    return bytes.subarray(0, 2).toString() === 'PK' ? JSON.parse((await cloudParts(owner.page, id))['extensions/mdSource.json']?.toString() ?? '{}').text : undefined;
  };
  await expect.poll(stored, { timeout: 60_000 }).toBe(NOTE.replace('Title', 'ZTitle'));
  await owner.context.close();
  await bob.context.close();
});
