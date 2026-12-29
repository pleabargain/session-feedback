// A full room: 100 people join, answer, post and vote at about the same time.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, call, Client, KEY, receipt } from './server.mjs';

let s;
before(async () => { s = await start(8811); });
after(() => s?.stop());

test('100 people take part at once and all end up with the same picture', async t => {
  const N = 100;
  const { code, host } = await call(s.url, 'sessions', { key: KEY, title: 'Full room', groups: ['A', 'B', 'C', 'D'] });
  const lead = new Client(s.url, code, host);
  await lead.until(c => c.view);
  let t0 = performance.now();
  const people = await Promise.all(Array.from({ length: N }, async (_, i) => {
    const r = await call(s.url, `s/${code}/join`, { name: 'Person ' + i, group: i % 4 });
    assert.equal(r.status, 200);
    return new Client(s.url, code, r.token);
  }));
  await Promise.all(people.map(c => c.until(c => c.view, 'first view')));
  t.diagnostic(`joined and connected: ${Math.round(performance.now() - t0)} ms`);

  await lead.act('ask', { text: 'Ready?', list: ['Yes', 'No'] });
  await Promise.all(people.map(c => c.until(c => c.view.prompts.length === 1, 'question')));
  const id = people[0].view.prompts[0].id;
  t0 = performance.now();
  const ok = await Promise.all(people.flatMap((c, i) => [
    c.act('answer', { id, n: i % 2 }),
    c.act('post', { n: 2, text: `Comment from the room, number ${i}. ` + 'Some more words. '.repeat(5), receipt: receipt() })]));
  assert.ok(ok.every(r => r.ok));
  await Promise.all([lead, ...people].map(c => c.until(c => c.view.posts.length === N && c.view.prompts[0].count === N, 'everything')));
  t.diagnostic(`200 actions seen by all 101 screens: ${Math.round(performance.now() - t0)} ms`);
  t.diagnostic(`one screen update: ${Math.round(lead.last.length / 1024)} KB`);
  assert.deepEqual(lead.view.prompts[0].tally, [50, 50]);

  const target = lead.view.posts[0].id;
  t0 = performance.now();
  await Promise.all(people.map(c => c.act('vote', { id: target })));
  await Promise.all(people.map(c => c.until(c => c.view.posts[0].votes === N, 'votes')));
  t.diagnostic(`100 votes seen by everyone: ${Math.round(performance.now() - t0)} ms`);
});
