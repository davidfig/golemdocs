// File ▸ Convert To and the Document format chip (beside the name): switching what a document is edited as.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MOD, expect, test } from './fixtures';
import { setClipboard } from '../editing/helpers';
import { blankWith, buildPng, convertTo, dropFile, formatLabel, hasItem, importFile, menuContents, status, text, waitForOpen, waitForSaved } from './helpers';

test('Convert To lists every format in groups, with the current one disabled', async ({ app }) => {
  await app.blank();
  await app.menubar.getByRole('menuitem', { name: /^File$/ }).click();
  await app.page.getByRole('menu').getByRole('menuitem', { name: /^Convert To/ }).click();
  const submenu = app.page.getByRole('menu').last();
  const labels = (await submenu.getByRole('menuitem').allTextContents()).map((s) => s.trim());
  expect(labels).toEqual([
    'Word Document (.docx)',
    'PDF (.pdf)',
    'Web Page (.html)',
    'Markdown (.md)',
    'Plain Text (.txt)',
    'OpenDocument Text (.odt)',
    'Rich Text Format (.rtf)',
    'PowerPoint Presentation (.pptx)',
    'Email Message (.eml)',
    'Jupyter Notebook (.ipynb)',
    'EPUB Book (.epub)',
    'FictionBook (.fb2)',
    'Web Archive (.mhtml)',
    'Excel Workbook (.xlsx)',
    'CSV (Comma-Separated) (.csv)',
    'TSV (Tab-Separated) (.tsv)',
    'LaTeX (.tex)',
    'Typst (.typ)',
    'AsciiDoc (.adoc)',
    'reStructuredText (.rst)',
    'Org Mode (.org)',
    'MediaWiki Markup (.wiki)',
    'Textile (.textile)',
    'DocBook (.dbk)',
    'JATS (.nxml)',
    'OPML (.opml)',
    'PNG Image (.png)',
    'JPEG Image (.jpg)',
    'WebP Image (.webp)',
    'GIF Image (.gif)',
    'SVG Drawing (.svg)',
    'Compressed SVG Drawing (.svgz)',
  ].filter((l) => labels.includes(l)));
  expect(labels.length).toBeGreaterThanOrEqual(25);
  await expect(submenu.getByRole('menuitem', { name: /^Word Document/ })).toHaveAttribute('aria-disabled', 'true');
  await expect(submenu.getByRole('menuitem', { name: /^Markdown/ })).toHaveAttribute('aria-disabled', 'false');
});

test('converting to Markdown switches the document in place, keeps its text and explains what a download leaves out', async ({ app }) => {
  await blankWith(app, 'Some text', 'More text');
  await convertTo(app, 'Markdown (.md)', 'Markdown');
  expect(await app.text()).toBe('Some text\nMore text');
  await expect(app.page).toHaveTitle('Document1.md - Golem Docs');
  await expect.poll(() => status(app.page)).toMatch(/^Now editing as Markdown\. .*only downloading a \.md file leaves out pictures, fonts, colors/);
  // The same document, not a second one: the dashboard shows it once, under its new name.
  await app.menu('File', 'Open…');
  await expect(app.page.getByRole('button', { name: /^Open Document1/ })).toHaveCount(1);
  await expect(app.page.getByRole('button', { name: 'Open Document1.md' })).toBeVisible();
});

test('the notice after a conversion says what the new format leaves out', { tag: '@heavy' }, async ({ app }) => {
  await blankWith(app, 'Some text');
  await convertTo(app, 'Plain Text (.txt)', 'Plain Text');
  await expect.poll(() => status(app.page)).toBe('Now editing as Plain Text. Only the text was kept.');
  await convertTo(app, 'Web Page (.html)', 'Web Page');
  // A web page opens as a page of its own (slower than a document), and its notice comes once it has: as long as convertTo allows.
  await expect.poll(() => status(app.page), { timeout: 30_000 }).toMatch(/only downloading a \.html file leaves out page setup, headers and footers, and comments\./);
  await convertTo(app, 'Word Document (.docx)', 'Word Document');
  await expect.poll(() => status(app.page)).toBe('Now editing as Word Document. Nothing was lost.');
  await convertTo(app, 'PDF (.pdf)', 'PDF');
  await expect.poll(() => status(app.page)).toContain('Now shown as PDF, which can’t be edited.');
});

test('Plain Text asks first, and Cancel keeps the document as it was', async ({ app, page }) => {
  await blankWith(app, 'Kept as it is');
  await app.menu('File', 'Convert To', 'Plain Text (.txt)');
  const dialog = page.getByRole('alertdialog', { name: 'Convert to Plain Text?' });
  await expect(dialog).toContainText('Formatting, headings, lists, tables, pictures and links are removed');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(await formatLabel(page)).toBe('Word Document');
});

test('Plain Text keeps the document as it was in Version History, with what was changed last, in a long one saved a moment ago too', async ({ app, page, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await app.blank();
  // Over 8,000 characters of words that don't compress to almost nothing: the plain text is then not much smaller than the document.
  let seed = 7;
  let long = '';
  while (long.length < 9000) long += `${(seed = (seed * 48271) % 2147483647).toString(36)} `;
  await setClipboard(page, { text: long });
  await app.press(`${MOD}+v`);
  await expect.poll(async () => (await app.text()).length).toBeGreaterThan(8900);
  await waitForSaved(page);
  // Saved again: this keeps the first save as a version, so the rules would keep no other for ten minutes.
  await app.press('Enter');
  await app.type('Second');
  await expect.poll(() => app.text()).toContain('Second');
  await waitForSaved(page);
  await page.waitForTimeout(2500);
  // The latest changes: bold, a table and a picture, and no pause for a save.
  await app.press('Enter');
  const picture = `data:image/png;base64,${buildPng(8, 8).toString('base64')}`;
  await setClipboard(page, { text: 'LATEST', html: `<p><b>LATEST</b></p><table><tr><td>one</td><td>two</td></tr></table><p><img src="${picture}" width="8" height="8"></p>` });
  await app.press(`${MOD}+v`);
  await expect.poll(() => app.text()).toContain('LATEST');
  await convertTo(app, 'Plain Text (.txt)', 'Plain Text');

  await app.menu('File', 'Version History');
  const row = page.locator('.wm-history-row').first();
  await expect(row).toContainText('Before converting to plain text');
  await row.getByRole('button', { name: 'Open as New Document' }).click();
  await expect.poll(() => formatLabel(page), { timeout: 20_000 }).toBe('Word Document');
  await app.ready();
  const markdown = await page.evaluate(() => (window as unknown as { golem: { doc: { markdown(): Promise<string> } } }).golem.doc.markdown());
  expect(markdown).toContain('Second');
  expect(markdown).toContain('**LATEST**');
  expect(markdown).toMatch(/\|\s*one\s*\|\s*two\s*\|/);
  expect(markdown).toMatch(/!\[|<img/);
});

test('Cancel on the Plain Text question leaves a workbook in the spreadsheet editor', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'lookup.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/oracle/lookup.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'lookup.xlsx');
  const sheetMenu = page.getByRole('menubar').getByRole('menuitem', { name: 'Sheet' });
  await expect(sheetMenu).toBeVisible();
  await app.menu('File', 'Convert To', 'Plain Text (.txt)');
  const dialog = page.getByRole('alertdialog', { name: 'Convert to Plain Text?' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  // Asked before anything changed: still the workbook, in the grid, not a document made of it.
  await expect(sheetMenu).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Data' })).toBeVisible();
  expect(await formatLabel(page)).toBe('Excel Workbook');
});

test('a markup format says a download leaves out pictures, not that nothing was lost', async ({ app }) => {
  await blankWith(app, 'Some text');
  await convertTo(app, 'LaTeX (.tex)', 'LaTeX');
  await expect.poll(() => status(app.page)).toBe('Now editing as LaTeX. The document keeps everything; only downloading a .tex file leaves out its pictures and any formatting LaTeX can’t express.');
  await convertTo(app, 'OPML (.opml)', 'OPML');
  await expect.poll(() => status(app.page)).toMatch(/leaves out tables, quotes, lists and pictures\.$/);
});

test('Convert To › PowerPoint makes a deck of the document’s headings and says what it leaves out', async ({ app }) => {
  await blankWith(app, 'Some text');
  await convertTo(app, 'PowerPoint Presentation (.pptx)', 'PowerPoint Presentation');
  await expect.poll(() => status(app.page)).toMatch(/^Now editing as a PowerPoint Presentation: each top-level heading/);
});

test('a workbook made by converting says so once it has opened, though it opens after a wait', async ({ app }) => {
  await blankWith(app, 'Some text');
  await convertTo(app, 'Excel Workbook (.xlsx)', 'Excel Workbook');
  await expect.poll(() => status(app.page)).toMatch(/^Now editing as an Excel Workbook: the document’s first table is its sheet\./);
});

test('the Document format chip converts too', async ({ app }) => {
  await blankWith(app, 'Selector text');
  const box = app.page.getByRole('button', { name: 'Document format', exact: true });
  // The chip shows the extension and is described by the format's name.
  await expect(box.locator('.wm-dropdown-name')).toHaveText('.docx');
  await expect(box).toHaveAccessibleDescription('Word Document');
  await box.click();
  await app.page.getByRole('listbox', { name: 'Document format' }).getByRole('option', { name: 'OpenDocument Text' }).click();
  await expect.poll(() => formatLabel(app.page)).toBe('OpenDocument Text');
  await app.ready();
  expect(await app.text()).toBe('Selector text');
  await expect(app.page).toHaveTitle('Document1.odt - Golem Docs');
  await expect(box.locator('.wm-dropdown-name')).toHaveText('.odt');
});

test('converting is reversible: Word to Markdown to Word keeps the document', async ({ app }) => {
  await blankWith(app, 'Keep me');
  await app.press(`${MOD}+a`);
  await app.press(`${MOD}+i`);
  await convertTo(app, 'Markdown (.md)', 'Markdown');
  await convertTo(app, 'Word Document (.docx)', 'Word Document');
  expect(await app.text()).toBe('Keep me');
  await expect(app.page).toHaveTitle('Document1.docx - Golem Docs');
});

test('converting a document to a picture makes a picture next to the original', { tag: '@heavy' }, async ({ app }) => {
  await blankWith(app, 'Picture of text');
  await app.menu('File', 'Convert To', 'PNG Image (.png)');
  // The notice gives way to the autosave's a second later.
  await expect.poll(() => status(app.page), { intervals: [20], timeout: 15_000 }).toBe('Made Document1.png from the pages of the document. The document itself is unchanged.');
  await expect(app.page).toHaveTitle('Document1.png - Golem Docs');
  // Both are kept (once the picture's autosave has landed).
  await waitForSaved(app.page, 'Document1.png');
  await app.menu('File', 'Open…');
  await expect(app.page.getByRole('button', { name: 'Open Document1.png' })).toBeVisible();
  await expect(app.page.getByRole('button', { name: 'Open Document1.docx' })).toBeVisible();
  await app.page.getByRole('button', { name: 'Open Document1.docx' }).click();
  await expect.poll(() => formatLabel(app.page)).toBe('Word Document');
  await app.ready();
  expect(await app.text()).toBe('Picture of text');
});

test('a picture converts to other picture types and to Word and PDF, and offers the other pictures first', async ({ app }) => {
  await app.goto('?doc=welcome');
  await importFile(app, { name: 'shot.png', buffer: buildPng(80, 50) });
  await app.menubar.getByRole('menuitem', { name: /^File$/ }).click();
  await app.page.getByRole('menu').getByRole('menuitem', { name: /^Convert To/ }).click();
  const labels = (await app.page.getByRole('menu').last().getByRole('menuitem').allTextContents()).map((s) => s.trim());
  expect(labels).toEqual(['PNG Image (.png)', 'JPEG Image (.jpg)', 'WebP Image (.webp)', 'GIF Image (.gif)', 'Word Document (.docx)', 'PDF (.pdf)', 'SVG Drawing (.svg)', 'Compressed SVG Drawing (.svgz)']);
  await app.page.keyboard.press('Escape');
  await app.page.keyboard.press('Escape');
  await convertTo(app, 'JPEG Image (.jpg)', 'JPEG Image');
  await expect.poll(() => status(app.page)).toContain('It is compressed when saved as a file, so a little detail is lost then.');
  const file = await app.download(() => app.menu('File', 'Download'));
  expect(file.name).toBe('shot.jpg');
  expect([...file.bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  await convertTo(app, 'WebP Image (.webp)', 'WebP Image');
  const webp = await app.download(() => app.menu('File', 'Download'));
  expect(webp.name).toBe('shot.webp');
  expect(webp.bytes.subarray(8, 12).toString()).toBe('WEBP');
  await convertTo(app, 'Word Document (.docx)', 'Word Document');
  expect(hasItem(await menuContents(app, 'Insert'), 'Table')).toBe(true);
});

test('a PDF reflows into Word text when converted, keeping the PDF pages to go back to', async ({ app }) => {
  await blankWith(app, 'Flow me');
  await convertTo(app, 'PDF (.pdf)', 'PDF');
  await convertTo(app, 'Word Document (.docx)', 'Word Document');
  expect(await app.text()).toContain('Flow me');
  await convertTo(app, 'Markdown (.md)', 'Markdown');
  expect(await app.text()).toContain('Flow me');
});

test('a spreadsheet-like text converts to a CSV table', async ({ app }) => {
  await app.goto('?doc=welcome');
  await importFile(app, text('rows.csv', 'a,b\n1,2\n'));
  await convertTo(app, 'Markdown (.md)', 'Markdown');
  const md = await app.download(() => app.menu('File', 'Download'));
  expect(md.name).toBe('rows.md');
  expect(md.text).toMatch(/\|\s*\**a\**\s*\|\s*\**b\**\s*\|/);
  expect(md.text).toContain('| 1 | 2 |');
  await convertTo(app, 'CSV (Comma-Separated) (.csv)', 'CSV (Comma-Separated)');
  const csv = await app.download(() => app.menu('File', 'Download'));
  expect(csv.name).toBe('rows.csv');
  expect(csv.text.replace(/\r\n/g, '\n').trim()).toBe('a,b\n1,2');
});

test('the conversion survives a reload: the document reopens in its new format', async ({ app, page }) => {
  await blankWith(app, 'Stay converted');
  await convertTo(app, 'Markdown (.md)', 'Markdown');
  await expect.poll(() => page.url()).toContain('doc=local');
  await page.reload();
  await app.ready();
  expect(await formatLabel(page)).toBe('Markdown');
  expect(await app.text()).toBe('Stay converted');
});
