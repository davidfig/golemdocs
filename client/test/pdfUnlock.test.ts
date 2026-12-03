// A PDF locked with a password is asked for it and opens decrypted (src/formats/pdfUnlock.ts, mayBeEncrypted in src/formats/source.ts).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decryptPdf, needsPassword } from '../src/formats/pdfUnlock.ts';
import { mayBeEncrypted } from '../src/formats/source.ts';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../../pdf/test/fixtures/${name}`, import.meta.url)));

test('only a PDF that names /Encrypt may be locked', () => {
  assert.equal(mayBeEncrypted(fixture('aes-128.pdf')), true);
  assert.equal(mayBeEncrypted(new TextEncoder().encode('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R /Enc >>')), false);
});

test('a PDF locked with a user password needs it; one locked by its owner only does not', () => {
  assert.equal(needsPassword(fixture('aes-128.pdf')), true);
  assert.equal(needsPassword(fixture('aes-256-owner-only.pdf')), false);
});

test('the right password gives the PDF decrypted, a wrong one gives nothing', async () => {
  const locked = fixture('aes-128.pdf');
  assert.equal(await decryptPdf(locked, 'wrong'), null);
  const plain = await decryptPdf(locked, 'user');
  assert.ok(plain);
  assert.equal(mayBeEncrypted(plain), false);
  assert.equal(needsPassword(plain), false);
});
