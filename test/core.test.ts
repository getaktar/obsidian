import assert from 'node:assert/strict';
import { test } from 'node:test';

import { stripLocation } from '../src/core/exif.ts';
import {
  applyReplacements,
  findLocalReferences,
  findPlaceholder,
  findRemoteLinks,
  linkMatcher,
  matchRemoteURL,
  placeholderMarkup,
  remoteMarkup,
  splitSize,
} from '../src/core/links.ts';
import { DEFAULT_KEY_TEMPLATE, generateObjectKey, templatePrefix } from '../src/core/objectKey.ts';
import { shortCodeFromHash, SHORT_CODE_ALPHABET } from '../src/core/shortKeys.ts';
import { openTransfer, TransferError } from '../src/core/transfer.ts';
import { objectName } from '../src/core/types.ts';
import {
  canDeleteUploaded,
  findUploadedLink,
  forgetUploadedLink,
  normalizeUploadedLinks,
  rememberUploadedLink,
  uploadedLink,
  uploadedLinkKey,
  uploadedLinkMatchers,
} from '../src/core/uploadedLinks.ts';
import { presignUrl } from '../src/s3/sigv4.ts';
import { CODE, FULL, MINIMAL, NEWER_PAYLOAD, NEWER_VERSION } from './transferVectors.ts';

// MARK: SigV4

test('presigned URL matches the AWS documentation example', () => {
  // https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
  const url = presignUrl(
    { method: 'GET', scheme: 'https', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt' },
    { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' },
    'us-east-1',
    86400,
    new Date('2013-05-24T00:00:00Z'),
  );
  assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
});

// MARK: Transfer

test('shared transfer vectors open with the code', async () => {
  const full = await openTransfer(FULL, CODE);
  assert.equal(full.destination.name, 'Screenshots');
  assert.equal(full.destination.id, '6F9619FF-8B86-D011-B42D-00C04FC964FF');
  assert.equal(full.destination.preset, 'cloudflareR2');
  assert.equal(full.destination.bucket, 'shots');
  assert.equal(full.destination.publicBaseURL, 'https://files.example.com');
  assert.deepEqual(full.credentials, { accessKeyId: 'EXAMPLEACCESSKEYID000', secretAccessKey: 'example-secret-not-real-0000000000000000' });

  const minimal = await openTransfer(MINIMAL, 'k7p2 qx9m 4trw');
  assert.equal(minimal.destination.preset, 'minIO');
  assert.equal(minimal.destination.forcePathStyle, true);
  assert.equal(minimal.destination.objectPathTemplate, '{uuid}.{ext}');
  assert.equal(minimal.destination.region, 'us-east-1');
});

test('transfer errors', async () => {
  const kind = (k: string) => (error: unknown) => error instanceof TransferError && error.kind === k;
  await assert.rejects(openTransfer(FULL, 'K7P2QX9M4TRX'), kind('wrongCode'));
  await assert.rejects(openTransfer(FULL, 'K7P2-QX9M'), kind('wrongCode'));
  await assert.rejects(openTransfer(NEWER_VERSION, CODE), kind('newerVersion'));
  await assert.rejects(openTransfer(NEWER_PAYLOAD, CODE), kind('newerVersion'));
  await assert.rejects(openTransfer('https://example.com', CODE), kind('notAktar'));
});

// MARK: Keys

test('keys fill the vault variables and never leave empty segments', () => {
  const date = new Date(2026, 9, 15, 9, 5, 7);
  const vault = { vault: 'My Vault', note: 'Trip / Day 1', noteFolder: 'Journal/2026' };
  assert.equal(
    generateObjectKey(DEFAULT_KEY_TEMPLATE, 'IMG 1.JPG', { date, vault, shortCode: () => 'aB3xK9q' }),
    'obsidian/My Vault/2026/10/aB3xK9q.jpg',
  );
  assert.equal(generateObjectKey('{noteFolder}/{note}-{filename}.{ext}', 'a.png', { date, vault }), 'Journal/2026/Trip  Day 1-a.png');
  assert.equal(generateObjectKey('x/{noteFolder}/{filename}.{ext}', 'a.png', { date, vault: { ...vault, noteFolder: '' } }), 'x/a.png');
  assert.equal(generateObjectKey('{filename}.{ext}', 'README', { date }), 'README');
});

test('a hash gives the same {short} every time', () => {
  const hash = 'ff00aa5512c4e0b7d3f1a2b4c6d8e0f1a3b5c7d9e1f3a5b7c9d1e3f5a7b9c1d3';
  const first = generateObjectKey('{short}.{ext}', 'a.png', { sha256: hash });
  assert.equal(first, generateObjectKey('{short}.{ext}', 'a.png', { sha256: hash }));
  assert.equal(shortCodeFromHash(hash).length, 7);
  assert.ok([...shortCodeFromHash(hash)].every((c) => SHORT_CODE_ALPHABET.includes(c)));
});

test('template prefix is the fixed folder part', () => {
  const vault = { vault: 'Notes', note: '', noteFolder: '' };
  assert.equal(templatePrefix(DEFAULT_KEY_TEMPLATE, vault), 'obsidian/Notes/');
  assert.equal(templatePrefix('{year}/{short}.{ext}', vault), '');
});

// MARK: Links

test('local references: wiki and markdown, size and caption, code left alone', () => {
  const text = [
    '---',
    'cover: "[[cover.png]]"',
    '---',
    'Look ![[photo one.png|300]] and [[report.pdf|the report]].',
    '![A cat|200x100](assets/cat%20face.jpg) [[Other note]] [x](https://e.com/a.png)',
    '`![[inline.png]]`',
    '```',
    '![[fenced.png]]',
    '```',
    '![[after.gif]]',
  ].join('\n');
  const refs = findLocalReferences(text);
  assert.deepEqual(
    refs.map((r) => [r.linkpath, r.embed, r.style, r.size, r.caption]),
    [
      ['photo one.png', true, 'wiki', '300', null],
      ['report.pdf', false, 'wiki', null, 'the report'],
      ['assets/cat face.jpg', true, 'markdown', '200x100', 'A cat'],
      ['after.gif', true, 'wiki', null, null],
    ],
  );
});

test('remote links: markdown and bare, matched by base URL', () => {
  const matchers = [linkMatcher('d1', 'files.example.com/')!];
  const text = 'a ![cap|300](https://files.example.com/obsidian/V/a%20b.png) b https://files.example.com/x/doc.pdf. c https://other.com/z.png';
  const links = findRemoteLinks(text, matchers);
  assert.deepEqual(
    links.map((l) => [l.key, l.embed, l.style, l.size, l.caption]),
    [
      ['obsidian/V/a b.png', true, 'markdown', '300', 'cap'],
      ['x/doc.pdf', false, 'bare', null, null],
    ],
  );
  assert.equal(text.slice(links[1].start, links[1].end), 'https://files.example.com/x/doc.pdf');
});

test('a custom uploader’s links are recognized by their exact URL only', () => {
  const link = uploadedLink({ id: 'U1', filename: 'cat face.png', url: 'https://up.example.com/x7Kq.png', size: 3 }, 'd2');
  const key = uploadedLinkKey(link);
  assert.equal(key, 'U1/cat face.png');
  assert.equal(objectName(key), 'cat face.png', 'brought back under its own name');
  const matchers = [...uploadedLinkMatchers([link], ['d1', 'd2']), linkMatcher('d1', 'https://files.example.com')!];
  assert.equal(matchers.length, 2, 'no matcher for a destination without remembered links');
  assert.deepEqual(matchRemoteURL(' <https://up.example.com/x7Kq.png> ', matchers), { destinationId: 'd2', key });
  assert.equal(matchRemoteURL('https://up.example.com/x7Kq.png?w=1', matchers), null);
  assert.equal(matchRemoteURL('https://up.example.com/X7KQ.png', matchers), null);
  assert.equal(matchRemoteURL('https://up.example.com/other.png', matchers), null);
  assert.equal(matchRemoteURL('https://files.example.com/a.png', matchers)?.destinationId, 'd1');

  const text = '![|300](https://up.example.com/x7Kq.png) and https://up.example.com/x7Kq.png. not https://up.example.com/x7Kq.pngx';
  assert.deepEqual(
    findRemoteLinks(text, matchers).map((l) => [l.destinationId, l.key, l.style, l.size]),
    [
      ['d2', key, 'markdown', '300'],
      ['d2', key, 'bare', null],
    ],
  );
});

test('remembered uploads: newest kept, found by key, forgotten, deleted only when they can be', () => {
  const make = (n: number) => uploadedLink({ id: `U${n}`, filename: `f${n}.png`, url: `https://up.example.com/${n}.png` }, 'd2');
  let links = [make(1), make(2)];
  links = rememberUploadedLink(links, make(1));
  assert.deepEqual(links.map((l) => l.uploadId), ['U2', 'U1'], 'the same URL again moves to the newest');
  links = rememberUploadedLink(links, make(3), 2);
  assert.deepEqual(links.map((l) => l.uploadId), ['U1', 'U3'], 'the oldest past the limit is dropped');
  const found = findUploadedLink(links, 'd2', 'U3/f3.png');
  assert.equal(found?.url, 'https://up.example.com/3.png');
  assert.equal(findUploadedLink(links, 'd1', 'U3/f3.png'), null);
  assert.deepEqual(forgetUploadedLink(links, found!).map((l) => l.uploadId), ['U1']);

  assert.equal(canDeleteUploaded(found, true), true);
  assert.equal(canDeleteUploaded(found, false), false, 'the app has to be there');
  const undeletable = uploadedLink({ id: 'U4', filename: 'a.png', url: 'https://up.example.com/4.png', deletable: false }, 'd2');
  assert.equal(canDeleteUploaded(undeletable, true), false, 'no deletion link');
  assert.equal(canDeleteUploaded(null, true), false);

  assert.equal(uploadedLink({ id: 'U5', url: 'https://up.example.com/a%20b.jpg' }, 'd2').name, 'a b.jpg', 'named from the URL without a filename');
  assert.equal(uploadedLink({ id: 'U6', filename: 'x/y.png', url: 'https://up.example.com/z' }, 'd2').name, 'x-y.png');
  assert.deepEqual(
    normalizeUploadedLinks([make(1), { url: 'javascript:x', destinationId: 'd2', uploadId: 'U', name: 'a' }, { url: 'https://a.example.com/b' }, 'nope', undeletable]),
    [make(1), undeletable],
  );
  assert.deepEqual(normalizeUploadedLinks(undefined), []);
});

test('remote markup keeps caption and size, links non-media', () => {
  assert.equal(remoteMarkup('https://f.co/a.png', 'a.png', { size: '300' }), '![300](https://f.co/a.png)');
  assert.equal(remoteMarkup('https://f.co/a.png', 'a.png', { caption: 'Cat [1]', size: '300' }), '![Cat \\[1\\]|300](https://f.co/a.png)');
  assert.equal(remoteMarkup('https://f.co/a.mp4', 'a.mp4'), '![](https://f.co/a.mp4)');
  assert.equal(remoteMarkup('https://f.co/r(1).pdf', 'r(1).pdf'), '[r(1).pdf](<https://f.co/r(1).pdf>)');
  assert.equal(remoteMarkup('https://f.co/a.png', 'a.png', { embed: false, caption: 'see' }), '[see](https://f.co/a.png)');
});

test('placeholders are found by ID and replaced', () => {
  const id = 'k3j2-1';
  const text = `before ${placeholderMarkup(id, 'shot [1].png', 'Uploading')} after`;
  const range = findPlaceholder(text, id)!;
  assert.equal(applyReplacements(text, [{ ...range, text: '![](u)' }]), 'before ![](u) after');
  assert.equal(findPlaceholder(text, 'other'), null);
});

test('splitSize', () => {
  assert.deepEqual(splitSize('300'), { caption: null, size: '300' });
  assert.deepEqual(splitSize('a|b'), { caption: 'a|b', size: null });
  assert.deepEqual(splitSize(''), { caption: null, size: null });
});

// MARK: EXIF

/** A minimal JPEG: SOI, an APP1 EXIF block with IFD0 (Orientation, GPS pointer) and a GPS IFD, then EOI. */
function jpegWithGPS(): Uint8Array {
  const tiff: number[] = [];
  const u16 = (v: number) => tiff.push(v & 0xff, v >> 8);
  const u32 = (v: number) => tiff.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24);
  tiff.push(0x49, 0x49); // "II"
  u16(42);
  u32(8);
  // IFD0 at 8: 2 entries.
  u16(2);
  u16(0x0112); u16(3); u32(1); u32(6); // Orientation = 6
  u16(0x8825); u16(4); u32(1); u32(38); // GPS IFD at 38
  u32(0);
  // GPS IFD at 38: 1 entry, latitude (3 rationals = 24 bytes) at 56.
  u16(1);
  u16(0x0002); u16(5); u32(3); u32(56);
  u32(0);
  for (let i = 0; i < 24; i++) tiff.push(0xab);
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const length = body.length + 2;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, length >> 8, length & 0xff, ...body, 0xff, 0xd9]);
}

test('location is removed from a JPEG, orientation stays', () => {
  const input = jpegWithGPS();
  const { data, removed } = stripLocation(input.buffer as ArrayBuffer);
  assert.equal(removed, true);
  const out = new Uint8Array(data);
  assert.equal(out.length, input.length);
  assert.ok(!out.includes(0xab), 'latitude bytes are zeroed');
  const tiffStart = 12;
  assert.equal(out[tiffStart + 8 + 2 + 8], 6, 'orientation value kept');
  assert.equal(out[tiffStart + 38] | (out[tiffStart + 39] << 8), 0, 'GPS IFD is empty');
});

test('files without location are returned as they are', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  assert.equal(stripLocation(png.buffer).removed, false);
  assert.equal(stripLocation(new Uint8Array([1, 2, 3]).buffer).removed, false);
});
