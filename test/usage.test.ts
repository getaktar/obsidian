import assert from 'node:assert/strict';
import { test } from 'node:test';

import { linkMatcher, type LinkMatcher } from '../src/core/links.ts';
import { NoteLinkCache, type NoteFile, type RemoteFileUsage } from '../src/core/remoteUsage.ts';

const matchers = [linkMatcher('A', 'https://a.example.com'), linkMatcher('B', 'https://b.example.com/files')] as LinkMatcher[];

/** Everything about the answer, the order included. */
const plain = (usage: Map<string, RemoteFileUsage>) => [...usage].map(([id, entry]) => ({ id, ...entry, notes: [...entry.notes] }));

/** Always the same numbers, so a failure can be run again. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * below);
  };
}

test('reading only the changed notes gives the same answer as reading them all', async () => {
  for (let seed = 1; seed <= 25; seed++) {
    const next = random(seed);
    let clock = 1000;
    let notes: (NoteFile & { text: string })[] = [];
    const link = () => {
      const url = `${next(2) ? 'https://a.example.com' : 'https://b.example.com/files'}/f${next(12)}.png`;
      return [`![](${url})`, `[x](${url})`, `\`${url}\``, `<${url}>`, url, 'https://other.example.com/f1.png'][next(6)];
    };
    const body = () => [next(3) === 0 ? `---\ncover: ${link()}\n---` : 'text', ...Array.from({ length: next(4) }, link)].join('\n\n');
    const written = (path: string, text: string) => ({ path, text, stat: { mtime: ++clock, size: text.length } });
    const cache = new NoteLinkCache();
    let reads = 0;
    const read = async (note: NoteFile) => (reads++, (note as (typeof notes)[number]).text);
    for (let step = 0; step < 60; step++) {
      const at = next(Math.max(notes.length, 1));
      const action = notes.length < 4 ? 0 : next(6);
      let changed = 1;
      if (action === 0) notes.splice(at, 0, written(`n${step}.md`, body()));
      else if (action === 1) notes[at] = written(notes[at]!.path, body());
      else if (action === 2) notes.splice(at, 1);
      else if (action === 3) notes[at] = { ...notes[at]!, path: `renamed ${step}.md` };
      else if (action === 4) {
        // Two notes trade names, times and sizes kept: only the vault's events tell.
        const other = next(notes.length);
        const [one, two] = [notes[at]!, notes[other]!];
        notes[at] = { ...one, path: two.path };
        notes[other] = { ...two, path: one.path };
        cache.forget(one.path);
        cache.forget(two.path);
        changed = 2;
      } else {
        // Only the properties at the top change.
        const { path, text } = notes[at]!;
        notes[at] = written(path, `---\ncover: ${link()}\n---\n${text.replace(/^---[\s\S]*?---\n?/, '')}`);
      }
      reads = 0;
      const usage = plain(await cache.usage(notes, matchers, read));
      assert.ok(reads <= changed, `read ${reads} notes for ${changed} changed`);
      assert.deepEqual(usage, plain(await new NoteLinkCache().usage(notes, matchers, read)), `seed ${seed}, step ${step}, action ${action}`);
    }
    notes = [];
    assert.equal((await cache.usage(notes, matchers, read)).size, 0);
  }
});

test('forgetting everything reads every note again', async () => {
  const notes = ['a.md', 'b.md'].map((path) => ({ path, stat: { mtime: 1, size: 1 } }));
  const cache = new NoteLinkCache();
  let text = 'https://a.example.com/x.png';
  const read = async () => text;
  assert.equal((await cache.usage(notes, matchers, read)).get('A/x.png')?.notes.size, 2);
  text = 'nothing';
  assert.equal((await cache.usage(notes, matchers, read)).size, 1, 'no change was seen');
  cache.forget();
  assert.equal((await cache.usage(notes, matchers, read)).size, 0);
});

test('a note changed while it was read is read again', async () => {
  const note = { path: 'a.md', stat: { mtime: 1, size: 1 } };
  const cache = new NoteLinkCache();
  const first = await cache.usage([note], matchers, async () => {
    note.stat = { mtime: 2, size: 2 };
    return 'https://a.example.com/old.png';
  });
  assert.deepEqual([...first.keys()], ['A/old.png']);
  assert.deepEqual([...(await cache.usage([note], matchers, async () => 'https://a.example.com/new.png')).keys()], ['A/new.png']);
});
