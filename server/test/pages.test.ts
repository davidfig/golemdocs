// HTML pages (docs/html-pages.md): the owner is told when another account saved a document last (a page in it is then from elsewhere),
// and a page's kept results are stored for the people it is shared with, read by its share's or public link's address.

import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { world, type World } from './harness.ts';

let w: World;
const OWNER = 'owner@example.com';
const ALICE = 'alice@example.com';
const BOB = 'bob@example.com';

beforeEach(async () => {
  w = world();
  for (const email of [OWNER, ALICE, BOB]) await w.signUp(email, email.split('@')[0]);
});
afterEach(() => w.restore());

const html = (text: string) => new TextEncoder().encode(text);
const hashOf = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`;
const json = (value: unknown) => ({ body: JSON.stringify(value), type: 'application/json' });
const share = (id: string, email: string, role: string) => w.call(OWNER, 'PUT', `/api/documents/${id}/shares`, json({ email, role }));

async function page(): Promise<string> {
  const r = await w.call(OWNER, 'POST', '/api/documents?name=Report.html', { body: html('<script>1</script>'), type: 'text/html' });
  return ((await r.json()) as { id: string }).id;
}

async function listed(id: string): Promise<{ byOther?: boolean } | undefined> {
  return ((await (await w.call(OWNER, 'GET', '/api/documents')).json()) as { id: string; byOther?: boolean }[]).find((d) => d.id === id);
}

test('a document another account saved is marked so for its owner, and stays so through the owner’s own saves', async () => {
  const id = await page();
  assert.equal((await listed(id))?.byOther, undefined);
  await share(id, ALICE, 'editor');
  assert.equal((await w.call(ALICE, 'PUT', `/api/documents/${id}`, { body: html('<script>2</script>'), type: 'text/html' })).status, 200);
  assert.equal((await listed(id))?.byOther, true);
  // The editor is not told: it is the owner's to know.
  const shared = ((await (await w.call(ALICE, 'GET', '/api/shared')).json()) as { id: string; byOther?: boolean }[]).find((d) => d.id === id);
  assert.equal(shared?.byOther, undefined);
  // The owner saving it (their app saving what the editor wrote, say) doesn't make the editor's script theirs.
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${id}`, { body: html('<script>3</script>'), type: 'text/html' })).status, 200);
  assert.equal((await listed(id))?.byOther, true);
});

test('only Mark as Mine makes a page the owner’s again, until someone else saves it', async () => {
  const id = await page();
  await share(id, ALICE, 'editor');
  await w.call(ALICE, 'PUT', `/api/documents/${id}`, { body: html('<script>2</script>'), type: 'text/html' });
  // The editor can't mark it as the owner's, nor say it came from outside.
  assert.equal((await w.call(ALICE, 'PUT', `/api/documents/${id}/outside`, json({ outside: false }))).status, 403);
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${id}/outside`, json({ outside: 'no' }))).status, 400);
  // For the bytes the owner was shown: not for others, and not from an app that doesn't say which.
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${id}/outside`, json({ outside: false }))).status, 409);
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${id}/outside`, json({ outside: false, hash: hashOf('<script>1</script>') }))).status, 409);
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${id}/outside`, json({ outside: false, hash: hashOf('<script>2</script>') }))).status, 200);
  const mine = await listed(id);
  assert.equal(mine?.byOther, undefined);
  assert.equal((mine as { mine?: boolean })?.mine, true);
  // The owner's own edits keep it theirs; the editor's next save does not.
  await w.call(OWNER, 'PUT', `/api/documents/${id}`, { body: html('<script>4</script>'), type: 'text/html' });
  assert.equal((await listed(id))?.byOther, undefined);
  await w.call(ALICE, 'PUT', `/api/documents/${id}`, { body: html('<script>5</script>'), type: 'text/html' });
  assert.equal((await listed(id))?.byOther, true);
  // The owner's app saw a page of their own come in from a download: it says so.
  const other = await page();
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${other}/outside`, json({ outside: true }))).status, 200);
  assert.equal((await listed(other))?.byOther, true);
});

test('a page sent from a downloaded file is from outside as it is saved, new or over the owner’s own', async () => {
  const made = (await (await w.call(OWNER, 'POST', '/api/documents?name=Got.html&outside=1', { body: html('<script>1</script>'), type: 'text/html' })).json()) as { id: string };
  assert.equal((await listed(made.id))?.byOther, true);
  const own = await page();
  assert.equal((await listed(own))?.byOther, undefined);
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${own}?outside=1`, { body: html('<script>2</script>'), type: 'text/html' })).status, 200);
  assert.equal((await listed(own))?.byOther, true);
  assert.equal((await w.call(OWNER, 'GET', `/api/documents/${own}`)).headers.get('x-document-origin'), 'outside');
});

test("a page's kept results are written by who may change it and read through its share or public link", async () => {
  const id = await page();
  const results = { version: 1, hash: 'h', embeds: { 'Budget.xlsx#Total': '42' }, answers: {}, read: ['Budget.xlsx'] };
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${id}/page`, json(results))).status, 200);
  assert.deepEqual(await (await w.call(OWNER, 'GET', `/api/documents/${id}/page`)).json(), results);
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${id}/page`, { body: 'not json', type: 'application/json' })).status, 400);

  await share(id, ALICE, 'viewer');
  const token = ((await (await w.call(ALICE, 'GET', '/api/shared')).json()) as { id: string; viewToken?: string }[]).find((d) => d.id === id)!.viewToken!;
  assert.deepEqual(await (await w.call(ALICE, 'GET', `/api/view/${token}/page`)).json(), results);
  assert.equal((await w.call(BOB, 'GET', `/api/view/${token}/page`)).status, 404, 'only the person it is shared with');
  assert.equal((await w.call(ALICE, 'PUT', `/api/documents/${id}/page`, json(results))).status, 403, 'a viewer changes nothing');
  await share(id, BOB, 'editor');
  assert.equal((await w.call(BOB, 'PUT', `/api/documents/${id}/page`, json(results))).status, 403, 'an editor’s vault is not the owner’s to show');

  const { token: publicToken } = (await (await w.call(OWNER, 'PUT', `/api/documents/${id}/link`)).json()) as { token: string };
  assert.deepEqual(await (await w.call(null, 'GET', `/api/public/${publicToken}/page`)).json(), results);

  assert.equal((await w.call(OWNER, 'DELETE', `/api/documents/${id}/page`)).status, 200);
  assert.equal((await w.call(null, 'GET', `/api/public/${publicToken}/page`)).status, 404);
});

test('a copy of a page that is not only the owner’s is not either, whether it is sent alone or with others', async () => {
  const own = await page();
  const theirs = await page();
  await share(theirs, ALICE, 'editor');
  await w.call(ALICE, 'PUT', `/api/documents/${theirs}`, { body: html('<script>2</script>'), type: 'text/html' });
  const copy = async (of: string) => (await (await w.call(OWNER, 'POST', `/api/documents?name=Copy.html&of=${of}`, { body: html('<script>2</script>'), type: 'text/html' })).json()) as { id: string; byOther?: boolean };
  const marked = await copy(theirs);
  assert.equal(marked.byOther, true);
  assert.equal((await listed(marked.id))?.byOther, true);
  assert.equal((await listed((await copy(own)).id))?.byOther, undefined);
  // In the trash, and not there at all.
  await w.call(OWNER, 'DELETE', `/api/documents/${theirs}`);
  await w.call(OWNER, 'DELETE', `/api/documents/${own}`);
  assert.equal((await copy(theirs)).byOther, true);
  assert.equal((await copy(own)).byOther, undefined);
  assert.equal((await copy('gone')).byOther, true);

  const files = [{ of: theirs }, { of: own }, {}];
  const header = new TextEncoder().encode(JSON.stringify({ documents: files.map((f, i) => ({ name: `${i}.html`, size: 1, folderId: null, ...f })) }));
  const body = new Uint8Array(4 + header.length + files.length).fill(0x78);
  new DataView(body.buffer).setUint32(0, header.length);
  body.set(header, 4);
  const { results } = (await (await w.call(OWNER, 'POST', '/api/documents/batch', { body, type: 'application/octet-stream' })).json()) as { results: { document: { id: string; byOther?: boolean } }[] };
  assert.deepEqual(results.map((r) => r.document.byOther), [true, undefined, undefined]);
  assert.equal((await listed(results[0]!.document.id))?.byOther, true);
});

test('a page is marked before another account’s bytes are there', async () => {
  const id = await page();
  await share(id, ALICE, 'editor');
  const put = w.env.FILES.put.bind(w.env.FILES);
  let seen: boolean | undefined;
  w.env.FILES.put = (async (key: string, ...rest: unknown[]) => {
    if (key.includes(id) && !key.includes('history')) seen = (await listed(id))?.byOther;
    return (put as any)(key, ...rest);
  }) as typeof w.env.FILES.put;
  await w.call(ALICE, 'PUT', `/api/documents/${id}`, { body: html('<script>2</script>'), type: 'text/html' });
  assert.equal(seen, true);
});

test('a batch of many documents goes in, whatever a statement may carry', async () => {
  const names = Array.from({ length: 40 }, (_, i) => `Note ${i}.md`);
  const header = new TextEncoder().encode(JSON.stringify({ documents: names.map((name) => ({ name, size: 1, folderId: null })) }));
  const body = new Uint8Array(4 + header.length + names.length).fill(0x78);
  new DataView(body.buffer).setUint32(0, header.length);
  body.set(header, 4);
  const response = await w.call(OWNER, 'POST', '/api/documents/batch', { body, type: 'application/octet-stream' });
  assert.equal(response.status, 201);
  assert.equal(((await response.json()) as { results: { document?: unknown }[] }).results.filter((r) => r.document).length, 40);
});

test('a page’s bytes come with whether they are only the owner’s', async () => {
  const id = await page();
  const origin = async () => (await w.call(OWNER, 'GET', `/api/documents/${id}`)).headers.get('x-document-origin');
  assert.equal(await origin(), 'own');
  await share(id, ALICE, 'editor');
  await w.call(ALICE, 'PUT', `/api/documents/${id}`, { body: html('<script>2</script>'), type: 'text/html' });
  assert.equal(await origin(), 'outside');
  await w.call(OWNER, 'PUT', `/api/documents/${id}`, { body: html('<script>3</script>'), type: 'text/html' });
  assert.equal(await origin(), 'outside', 'saved by the owner over what someone else put in it');
  const copy = (await (await w.call(OWNER, 'POST', `/api/documents?name=Copy.html&of=${id}`, { body: html('<script>3</script>'), type: 'text/html' })).json()) as { id: string };
  assert.equal((await w.call(OWNER, 'GET', `/api/documents/${copy.id}`)).headers.get('x-document-origin'), 'outside');
});
