// What the specs of live blocks, embeds and pages beside encrypted documents share.

import type { Page } from '@playwright/test';
import { expect, type App } from '../fixtures';
import { accountBytes, cloudDocs, encryptOpenDocument, unzip } from './helpers';

/** A live block of `source` in a Markdown file, not filled yet. */
export const block = (source: string) => `<!-- golem:live ${source} -->\n\nnothing yet\n\n<!-- /golem:live -->\n`;

/** All the text that can be read in stored bytes, whatever they are kept as. */
export function readable(bytes: Buffer): string {
  if (bytes.toString('latin1', 0, 2) !== 'PK') return bytes.toString('utf8');
  return Object.values(unzip(bytes))
    .map((part) => readable(part))
    .join('\n');
}

/** What of the encrypted document's text can be read there. */
export const leaked = (text: string): string[] => [...new Set(text.match(/hush-\w+/g) ?? [])].sort();

export const inAccount = async (page: Page, id: string): Promise<string> => readable(await accountBytes(page, id));

/** Opens a document without loading the page again, which would lock what is encrypted. */
export async function open(page: Page, app: App, id: string): Promise<void> {
  await page.evaluate((doc) => window.golem.doc.open(`cloud:${doc}`), id);
  await app.idle();
}

/** Types at the end of the open document, and waits for the account to have it. */
export async function append(page: Page, app: App, id: string, text: string): Promise<void> {
  const before = (await cloudDocs(page)).find((d) => d.id === id)!.updatedAt;
  await app.focus();
  await app.press('ControlOrMeta+End');
  await app.type(text);
  await expect.poll(async () => (await cloudDocs(page)).find((d) => d.id === id)!.updatedAt, { timeout: 30_000 }).toBeGreaterThan(before);
}

/** Encrypts it; the key, when it is the `first`. */
export async function encrypt(page: Page, app: App, id: string, first: boolean): Promise<string> {
  let key = '';
  await open(page, app, id);
  if (first) key = await encryptOpenDocument(page, app);
  else {
    await app.menu('File', 'Encryption', 'Encrypt document…');
    await page.getByRole('dialog', { name: /^Encrypt “/ }).getByRole('button', { name: 'Encrypt' }).click();
  }
  await expect.poll(async () => (await accountBytes(page, id)).toString('latin1', 0, 4), { timeout: 30_000 }).toBe('GDE1');
  await app.ready();
  await app.idle();
  return key;
}

/** What is kept in the account of what a page showed, for its readers. */
export async function pageKept(page: Page, id: string): Promise<string> {
  const response = await page.request.get(`/api/documents/${id}/page`);
  return response.ok() ? response.text() : '';
}
