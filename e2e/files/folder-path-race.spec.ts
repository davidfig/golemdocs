// Two sessions of one account (two devices, or two tabs) saving into the same folder path that doesn't exist yet, at the same moment:
// the account ends up with one folder of each name holding both documents, not a folder per session (folderOps.ts folderAtPath, and
// the server's `reuse` in folders.ts).

import type { Page } from '@playwright/test';
import { App, expect, test } from './fixtures';
import { newPerson, signInAs } from '../collab/helpers';

interface ApiFolder {
  id: string;
  name: string;
  parentId: string | null;
}
interface ApiDoc {
  name: string;
  folderId: string | null;
}

const folders = async (page: Page): Promise<ApiFolder[]> => (await page.request.get('/api/folders')).json();
const docs = async (page: Page): Promise<ApiDoc[]> => {
  const response = await page.request.get('/api/documents');
  return response.ok() ? response.json() : [];
};
const store = (page: Page, path: string, text: string) => page.evaluate(([p, t]) => (window as any).golem.vault.store(p, t) as Promise<string>, [path, text] as const);

test('two sessions saving into the same new folder path at once share one folder', async ({ browser }) => {
  const a = await newPerson(browser, 'folder-race');
  const other = await browser.newContext();
  await signInAs(other, a.email);
  const b = await other.newPage();
  try {
    for (const page of [a.page, b]) await new App(page).goto('?doc=welcome');

    await Promise.all([store(a.page, 'AI/Conversations/First chat.md', '# First'), store(b, 'AI/Conversations/Second chat.md', '# Second')]);

    // The account has one AI folder at the top, one Conversations inside it, and both documents in that.
    await expect
      .poll(async () => (await docs(a.page)).filter((d) => d.name.endsWith('chat.md')).length, { message: 'both documents are in the account', timeout: 30_000 })
      .toBe(2);
    const all = await folders(a.page);
    const ai = all.filter((f) => f.name === 'AI' && f.parentId === null);
    expect(ai).toHaveLength(1);
    const conversations = all.filter((f) => f.name === 'Conversations');
    expect(conversations).toHaveLength(1);
    expect(conversations[0]!.parentId).toBe(ai[0]!.id);
    expect((await docs(a.page)).filter((d) => d.name.endsWith('chat.md')).map((d) => d.folderId)).toEqual([conversations[0]!.id, conversations[0]!.id]);

    // Each session shows the one folder too.
    for (const page of [a.page, b]) {
      const paths = await page.evaluate(() => (window as any).golem.vault.folders() as { path: string }[]);
      expect(paths.map((f) => f.path).sort()).toEqual(['AI', 'AI/Conversations']);
    }
  } finally {
    await a.context.close();
    await other.close();
  }
});
