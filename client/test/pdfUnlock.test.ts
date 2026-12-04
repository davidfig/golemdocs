// A PDF locked with a password is asked for it, opens decrypted, and is kept and downloaded locked again (src/formats/pdfUnlock.ts,
// src/formats/pdfFile.ts, mayBeEncrypted in src/formats/source.ts).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PasswordError, PdfDocument, readAnnotations, type Annotation } from '@golemdocs/pdf';
import { lockPdf, needsPassword, opensWith, unlockOriginal } from '../src/formats/pdfUnlock.ts';
import { lockedPdf, openOriginal, PdfPasswordNeeded, storedPdfFile } from '../src/formats/pdfFile.ts';
import { mayBeEncrypted } from '../src/formats/source.ts';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../../pdf/test/fixtures/${name}`, import.meta.url)));
const noFonts = () => Promise.reject(new Error('no fonts needed'));

test('only a PDF that names /Encrypt may be locked', () => {
  assert.equal(mayBeEncrypted(fixture('aes-128.pdf')), true);
  assert.equal(mayBeEncrypted(new TextEncoder().encode('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R /Enc >>')), false);
});

test('a PDF locked with a user password needs it; one locked by its owner only does not', () => {
  assert.equal(needsPassword(fixture('aes-128.pdf')), true);
  assert.equal(needsPassword(fixture('aes-256-owner-only.pdf')), false);
  assert.equal(opensWith(fixture('aes-128.pdf'), 'user'), true);
  assert.equal(opensWith(fixture('aes-128.pdf'), 'owner'), true);
  assert.equal(opensWith(fixture('aes-128.pdf'), 'wrong'), false);
});

test('the right password gives the PDF decrypted and its lock, a wrong one gives nothing', async () => {
  const locked = fixture('aes-128.pdf');
  assert.equal(await unlockOriginal(locked, 'wrong'), null);
  const opened = await unlockOriginal(locked, 'user');
  assert.ok(opened?.lock);
  assert.equal(mayBeEncrypted(opened.plain), false);
  assert.equal(needsPassword(opened.plain), false);
  // An unchanged original is kept as the locked file it came as, byte for byte.
  assert.equal(await lockPdf(opened.plain, opened.lock), locked);
  assert.equal(await lockPdf(opened.plain.slice(), opened.lock), locked);
  const plain = await unlockOriginal(fixture('libreoffice.pdf'), '');
  assert.equal(plain?.lock, null);
});

test('a changed PDF is locked again with the same passwords', async () => {
  const locked = fixture('aes-256.pdf');
  const { plain, lock } = await openOriginal(locked, 'user');
  assert.ok(lock);
  const doc = PdfDocument.load(plain);
  doc.setMetadata('Title', 'Changed');
  const changed = await doc.save();
  const relocked = await lockedPdf(changed, lock, true);
  assert.throws(() => PdfDocument.load(relocked), PasswordError);
  assert.equal(PdfDocument.load(relocked, { password: 'user' }).getMetadata('Title'), 'Changed');
  assert.equal(PdfDocument.load(relocked, { password: 'owner' }).security?.isOwner, true);
  // Remembered as the original now: the next save doesn't encrypt it again.
  assert.equal(await lockedPdf(changed, lock), relocked);
  await assert.rejects(openOriginal(locked, 'wrong'), PdfPasswordNeeded);
  await assert.rejects(openOriginal(locked), PdfPasswordNeeded);
});

test('an owner-locked PDF opens without a password and keeps its lock', async () => {
  const locked = fixture('aes-256-owner-only.pdf');
  const { plain, lock } = await openOriginal(locked);
  assert.ok(lock);
  const doc = PdfDocument.load(plain);
  doc.setMetadata('Title', 'Changed');
  const relocked = await lockedPdf(await doc.save(), lock);
  const back = PdfDocument.load(relocked);
  assert.ok(back.security);
  assert.equal(back.security.isOwner, false);
  assert.equal(back.getMetadata('Title'), 'Changed');
});

test('the vault gets a locked PDF as it is, written in only when it opens without a password', async () => {
  const annotation: Annotation = { id: 'a', kind: 'highlight', page: 0, rect: [72, 700, 200, 720], color: [1, 1, 0], quads: [72, 720, 200, 720, 72, 700, 200, 700], contents: '' };
  const extensions = { pdf: { annotations: [annotation] } };
  // Locked with a user password: nothing can be written into it without the password.
  const locked = fixture('aes-128.pdf');
  assert.deepEqual(await storedPdfFile(locked, extensions, noFonts), locked);
  // Locked by its owner only: written in, and locked again.
  const ownerOnly = fixture('aes-256-owner-only.pdf');
  const file = await storedPdfFile(ownerOnly, extensions, noFonts);
  const back = PdfDocument.load(file);
  assert.ok(back.security, 'still encrypted');
  assert.deepEqual(readAnnotations(back).map((a) => a.kind), ['highlight']);
});
