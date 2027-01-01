import assert from 'node:assert/strict';
import { test } from 'node:test';

import { keyGroup, runLimited, Turns } from '../src/core/batch.ts';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('a few run at once, started in order', async () => {
  let running = 0;
  let most = 0;
  const started: number[] = [];
  await runLimited([30, 5, 5, 5, 5], 3, async (ms, index) => {
    started.push(index);
    most = Math.max(most, ++running);
    await pause(ms);
    running--;
  });
  assert.deepEqual([most, started], [3, [0, 1, 2, 3, 4]]);
});

test('after a failure or a stop nothing new starts, and what runs is finished', async () => {
  const finished: number[] = [];
  await assert.rejects(
    runLimited([1, 2, 3, 4, 5, 6], 3, async (n) => {
      if (n === 1) throw new Error('no');
      await pause(10);
      finished.push(n);
    }),
    /no/,
  );
  assert.deepEqual(finished, [2, 3]);

  let stop = false;
  let count = 0;
  await runLimited(
    [1, 2, 3, 4, 5],
    2,
    async () => {
      count++;
      await pause(5);
      stop = true;
    },
    () => stop,
  );
  assert.equal(count, 2);
});

test('files that may want the same key share a group', () => {
  const date = new Date(2026, 11, 31, 10, 20, 30);
  const group = (template: string, filename: string) => keyGroup(template, filename, { date });
  assert.equal(group('{year}/{short}.{ext}', 'a.png'), null);
  assert.equal(group('{filename}.{ext}', 'a 2.png'), group('{filename}.{ext}', 'a.png'));
  assert.equal(group('{filename}.{ext}', 'a.heic'), group('{filename}.{ext}', 'a.jpg'), 'one may be converted');
  assert.notEqual(group('{filename}.{ext}', 'a.png'), group('{filename}.{ext}', 'b.png'));
  assert.equal(group('{date}/{time}.{ext}', 'a.png'), group('{date}/{time}.{ext}', 'b.png'), 'no name in the key');
});

test('work of one group takes turns in order, also after a failure', async () => {
  const turns = new Turns();
  const order: string[] = [];
  const work = (name: string, ms: number, fails = false) => async () => {
    order.push(`${name}+`);
    await pause(ms);
    order.push(`${name}-`);
    if (fails) throw new Error(name);
    return name;
  };
  const results = await Promise.allSettled([turns.take(['x'], work('a', 20, true)), turns.take(['x', 'y'], work('b', 1)), turns.take(['z'], work('c', 1)), turns.take([], work('d', 1)), turns.take(['y'], work('e', 1))]);
  assert.deepEqual(results.map((r) => r.status), ['rejected', 'fulfilled', 'fulfilled', 'fulfilled', 'fulfilled']);
  const at = (step: string) => order.indexOf(step);
  assert.ok(at('b+') > at('a-') && at('e+') > at('b-'));
  assert.ok(at('c+') < at('a-') && at('d+') < at('a-'));
});
