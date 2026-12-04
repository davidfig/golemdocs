import assert from 'node:assert/strict';
import { test } from 'node:test';
import { N, PasswordError, PdfDict, PdfDocument, PdfStream, PdfString, StandardSecurityHandler, relock } from '../src/index.ts';
import { concat, md5, rc4 } from '../src/crypt/primitives.ts';
import { ascii, docText, fixture, latin1, LINE1, LINE2 } from './helpers.ts';

const BOTH = `${LINE1} ${LINE2}`;
const raw = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1');

/** The locked file decrypted with `password` and changed (a title set), saved unencrypted. */
async function plainCopy(locked: Uint8Array, password: string, title = 'Relocked title'): Promise<Uint8Array> {
  const doc = PdfDocument.load(locked, { password });
  doc.setMetadata('Title', title);
  return doc.save();
}

for (const file of ['rc4-40.pdf', 'rc4-128.pdf', 'aes-128.pdf', 'aes-256-r5.pdf', 'aes-256.pdf']) {
  test(`relock keeps ${file}'s passwords and permissions`, async () => {
    const locked = fixture(file);
    const before = PdfDocument.load(locked, { password: 'user' });
    for (const password of ['user', 'owner']) {
      for (const objectStreams of [true, false]) {
        const plain = await plainCopy(locked, password);
        assert.equal(PdfDocument.load(plain).security, undefined);
        const bytes =
          objectStreams && password === 'user'
            ? await relock(plain, locked, password)
            : await PdfDocument.load(plain).save({ objectStreams, encrypt: PdfDocument.load(locked, { password }).security });
        const what = `${file}, opened with ${password}, object streams ${objectStreams}`;
        assert.throws(() => PdfDocument.load(bytes), PasswordError, `${what}: no password`);
        assert.throws(() => PdfDocument.load(bytes, { password: 'wrong' }), PasswordError, `${what}: wrong password`);
        const user = PdfDocument.load(bytes, { password: 'user' });
        assert.equal(user.security?.isOwner, false, what);
        assert.equal(user.security?.revision, before.security?.revision, what);
        assert.equal(user.security?.permissions, before.security?.permissions, what);
        assert.equal(docText(user), BOTH, what);
        assert.equal(user.getMetadata('Title'), 'Relocked title', what);
        assert.deepEqual(user.warnings, [], what);
        assert.equal(user.pageCount, before.pageCount, what);
        const owner = PdfDocument.load(bytes, { password: 'owner' });
        assert.equal(owner.security?.isOwner, true, what);
        assert.equal(docText(owner), BOTH, what);
        // Strings are encrypted: the title isn't in the file as it reads.
        assert.ok(!raw(bytes).includes('Relocked title'), `${what}: the title is in the clear`);
        assert.ok(raw(bytes).includes('/Encrypt'), what);
      }
    }
  });
}

test('relock refuses a wrong password', async () => {
  const locked = fixture('aes-256.pdf');
  const plain = await plainCopy(locked, 'user');
  await assert.rejects(relock(plain, locked, 'wrong'), PasswordError);
});

test('relock keeps an owner-only lock (an empty user password)', async () => {
  const locked = fixture('aes-256-owner-only.pdf');
  const plain = await plainCopy(locked, '');
  const bytes = await relock(plain, locked, '');
  const open = PdfDocument.load(bytes);
  assert.ok(open.security, 'still encrypted');
  assert.equal(open.security.isOwner, false);
  assert.equal(open.security.permissions, PdfDocument.load(locked).security?.permissions);
  assert.equal(docText(open), BOTH);
  assert.equal(PdfDocument.load(bytes, { password: 'owner' }).security?.isOwner, true);
});

test('relock with a non-ASCII password', async () => {
  const locked = fixture('aes-256-unicode.pdf');
  const bytes = await relock(await plainCopy(locked, 'pässwörd'), locked, 'pässwörd');
  assert.throws(() => PdfDocument.load(bytes), PasswordError);
  assert.equal(docText(PdfDocument.load(bytes, { password: 'pässwörd' })), BOTH);
});

test('relocking the same file twice gives a different file each time (fresh IVs) that reads the same', async () => {
  const locked = fixture('aes-128.pdf');
  const plain = await plainCopy(locked, 'user');
  const a = await relock(plain, locked, 'user');
  const b = await relock(plain, locked, 'user');
  assert.notDeepEqual(a, b);
  assert.equal(docText(PdfDocument.load(a, { password: 'user' })), docText(PdfDocument.load(b, { password: 'user' })));
});

// --- an AES-128 (revision 4) handler made here, to cover EncryptMetadata false and crypt filters ---------------------------

const PAD = Uint8Array.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);
const padded = (pw: string) => concat(ascii(pw), PAD).subarray(0, 32);
const xorKey = (key: Uint8Array, i: number) => key.map((b) => b ^ i);

/** A revision 4 /Encrypt dictionary (algorithms 2, 3 and 5) for `user` and `owner`, AESV2 strings and streams. */
function r4Dict(user: string, owner: string, p: number, id0: Uint8Array, encryptMetadata: boolean): PdfDict {
  let ok = md5(padded(owner));
  for (let i = 0; i < 50; i++) ok = md5(ok);
  let o = rc4(ok, padded(user));
  for (let i = 1; i <= 19; i++) o = rc4(xorKey(ok, i), o);
  const parts = [padded(user), o, Uint8Array.from([p & 0xff, (p >> 8) & 0xff, (p >> 16) & 0xff, (p >>> 24) & 0xff]), id0];
  if (!encryptMetadata) parts.push(Uint8Array.from([0xff, 0xff, 0xff, 0xff]));
  let key = md5(concat(...parts));
  for (let i = 0; i < 50; i++) key = md5(key.subarray(0, 16));
  key = key.subarray(0, 16);
  let u = rc4(key, md5(concat(PAD, id0)));
  for (let i = 1; i <= 19; i++) u = rc4(xorKey(key, i), u);
  return new PdfDict({
    Filter: N('Standard'),
    V: 4,
    R: 4,
    Length: 128,
    P: p,
    O: new PdfString(o, true),
    U: new PdfString(concat(u, new Uint8Array(16)), true),
    CF: new PdfDict({ StdCF: new PdfDict({ CFM: N('AESV2'), AuthEvent: N('DocOpen'), Length: 16 }) }),
    StmF: N('StdCF'),
    StrF: N('StdCF'),
    ...(!encryptMetadata && { EncryptMetadata: false }),
  });
}

test('EncryptMetadata false leaves the metadata stream readable; an Identity crypt filter leaves its stream as it is', async () => {
  const id0 = crypto.getRandomValues(new Uint8Array(16));
  const P = -3904; // printing and copying not allowed
  const handler = new StandardSecurityHandler(r4Dict('u', 'o', P, id0, false), id0, 'u', (o) => o);
  const doc = PdfDocument.create();
  doc.addPage();
  doc.setMetadata('Title', 'Hidden title');
  const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/">visible metadata</x:xmpmeta>';
  doc.catalog.set('Metadata', doc.add(new PdfStream(new PdfDict({ Type: N('Metadata'), Subtype: N('XML') }), ascii(xmp))));
  const identity = 'a stream its crypt filter leaves alone';
  doc.catalog.set('Identity', doc.add(new PdfStream(new PdfDict({ Filter: [N('Crypt')], DecodeParms: [new PdfDict({ Type: N('CryptFilterDecodeParms'), Name: N('Identity') })] }), ascii(identity))));
  const bytes = await doc.save({ encrypt: handler, compress: false, objectStreams: false });
  const text = raw(bytes);
  assert.ok(text.includes('visible metadata'), 'the metadata is in the clear');
  assert.ok(text.includes(identity), 'the Identity stream is in the clear');
  assert.ok(!text.includes('Hidden title'), 'strings are encrypted');
  assert.throws(() => PdfDocument.load(bytes), PasswordError);
  const back = PdfDocument.load(bytes, { password: 'u' });
  assert.equal(back.getMetadata('Title'), 'Hidden title');
  assert.equal(back.security?.permissions, P);
  assert.equal(back.security?.encryptMetadata, false);
  const meta = back.resolve(back.catalog.get('Metadata'));
  assert.ok(meta instanceof PdfStream);
  assert.equal(latin1(meta.data), xmp);
  assert.equal(PdfDocument.load(bytes, { password: 'o' }).security?.isOwner, true);
});
