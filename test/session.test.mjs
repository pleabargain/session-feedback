import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { start, call, Client, KEY, receipt, lock } from './server.mjs';

let s;
before(async () => { s = await start(8801); });
after(() => s?.stop());

async function room(names = ['Ana', 'Ben', 'Cy', 'Dee'], groups = ['Red', 'Blue']) {
  const { code, host } = await call(s.url, 'sessions', { key: KEY, title: 'Test session', groups });
  const lead = new Client(s.url, code, host);
  const people = [];
  for (const [i, name] of names.entries()) {
    const { token } = await call(s.url, `s/${code}/join`, { name, group: groups.length ? i % 2 : 0 });
    people.push(Object.assign(new Client(s.url, code, token), { token }));
  }
  await Promise.all([lead, ...people].map(c => c.until(c => c.view)));
  return { code, host, lead, people };
}
const has = (c, t) => c.view.posts.some(p => p.text === t);
const settle = () => new Promise(r => setTimeout(r, 500));

test('starting a session needs the instructor key', async () => {
  assert.equal((await call(s.url, 'sessions', { key: 'nope', title: 'x' })).status, 403);
  assert.equal((await call(s.url, 'sessions', { title: 'x' })).status, 403);
  assert.equal((await call(s.url, 's/ABCDEF')).status, 404);
  assert.equal((await call(s.url, 's/ABCDEF/join', { name: 'x' })).status, 409);
});

test('posts reach only the people they were sent to, live', async () => {
  const { lead, people: [ana, ben, cy] } = await room();
  for (const [n, text] of [[0, 'teacher'], [1, 'group'], [2, 'all']]) assert.ok((await ana.act('post', { n, text, receipt: receipt() })).ok);
  await Promise.all([lead, ben, cy].map(c => c.until(c => has(c, 'all'))));
  await settle();
  assert.deepEqual([lead, ana, ben, cy].map(c => has(c, 'teacher')), [true, false, false, false]);
  assert.deepEqual([lead, ana, ben, cy].map(c => has(c, 'group')), [false, true, false, true]);
  assert.equal(lead.view.group_posts, 1);
});

test('an anonymous author can follow and withdraw a post, and nobody else can', async () => {
  const { lead, people: [ana, ben] } = await room();
  const r = receipt();
  await ana.act('post', { n: 0, text: 'secret question', receipt: r });
  await lead.until(c => has(c, 'secret question'));
  const { id } = lead.view.posts[0];
  await lead.act('reply', { id, text: 'an answer' });
  await ana.until(c => c.view.direct_rev === 1);
  ana.sends({ op: 'mine', locks: [lock(r)] });
  await ana.until(c => c.mine?.[0]?.reply === 'an answer');
  assert.equal((await ben.act('withdraw', { id, receipt: receipt() })).ok, false);
  assert.equal((await ben.act('withdraw', { id })).ok, false);
  assert.equal((await ana.act('withdraw', { id, receipt: r })).ok, true);
  await lead.until(c => !has(c, 'secret question'));
});

test('nothing stored links an anonymous post or answer to its author', async () => {
  const { code, lead, people: [ana] } = await room(['Zebedee', 'Ben', 'Cy']);
  await lead.act('ask', { text: 'Why?', list: [] });
  await ana.until(c => c.view.prompts.length);
  await ana.act('answer', { id: ana.view.prompts[0].id, text: 'anonymous answer text' });
  const r = receipt();
  await ana.act('post', { n: 2, text: 'anonymous post text', receipt: r });
  await settle();
  let seen = false;
  const dir = join(s.dir, 'v3/do');
  for (const f of readdirSync(dir, { recursive: true }).filter(f => f.endsWith('.sqlite') && !f.includes('metadata'))) {
    const db = new DatabaseSync(join(dir, f), { readOnly: true });
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='room'").get()) { db.close(); continue; }
    const json = db.prepare('SELECT json FROM room').get()?.json ?? '';
    const door = JSON.stringify(db.prepare('SELECT * FROM door').all()); db.close();
    if (!json.includes('anonymous post text')) continue;
    seen = true;
    const state = JSON.parse(json);
    assert.equal(state.posts[0].by, ''); assert.equal(state.posts[0].group, 0);
    assert.equal(state.prompts[0].answers[0].by, '');
    assert.ok(!json.includes(r) && !door.includes(r), 'the receipt itself is never stored');
    assert.ok(!door.includes(ana.token), 'sign-in tokens are stored only as hashes');
    assert.ok(!JSON.stringify(state.seats).includes(lock(r)));
    assert.ok(!json.includes(code));
  }
  assert.ok(seen, 'found the stored session');
});

test('results stay closed until three answers, then until shared', async () => {
  const { lead, people } = await room();
  await lead.act('ask', { text: 'Pace?', list: ['Slow', 'Fast'] });
  await Promise.all(people.map(c => c.until(c => c.view.prompts.length)));
  const id = lead.view.prompts[0]?.id ?? people[0].view.prompts[0].id;
  await people[0].act('answer', { id, n: 1 }); await people[1].act('answer', { id, n: 1 });
  await lead.until(c => c.view.prompts[0]?.count === 2);
  assert.equal(lead.view.prompts[0].shown, false); assert.deepEqual(lead.view.prompts[0].tally, []);
  assert.equal((await lead.act('share', { id })).ok, false);
  assert.equal((await people[0].act('answer', { id, n: 0 })).ok, false, 'one answer each');
  await people[2].act('answer', { id, n: 0 });
  await lead.until(c => c.view.prompts[0].shown);
  assert.deepEqual(lead.view.prompts[0].tally, [1, 2]);
  assert.equal(people[3].view.prompts[0].shown, false);
  await lead.act('share', { id });
  await people[3].until(c => c.view.prompts[0].shown);
});

test('participants cannot act as the instructor or as someone else', async () => {
  const { code, people: [ana, ben] } = await room();
  await ben.act('post', { n: 2, text: 'hello', receipt: receipt() });
  await ana.until(c => has(c, 'hello'));
  for (const op of ['ask', 'close', 'share', 'reply', 'remove', 'stage', 'end', 'delete', 'join', 'constructor'])
    assert.equal((await ana.act(op, { who: 0, id: ana.view.posts[0].id, text: 'x', n: 1 })).ok, false, op);
  await ana.act('post', { who: 2, n: 2, named: true, text: 'signed', receipt: receipt() });
  await ben.until(c => has(c, 'signed'));
  assert.equal(ben.view.posts.at(-1).by, 'Ana');
  const stranger = new Client(s.url, code, 'f'.repeat(48));
  await stranger.until(c => c.closed);
  assert.equal(stranger.closed, 4001); assert.equal(stranger.views, 0);
  assert.equal((await call(s.url, `s/${code}/join`, { name: 'ANA', group: 0 })).status, 409, 'names are unique');
});

test('leaving removes a name and signed posts, and locks the seat', async () => {
  const { code, people: [ana, ben] } = await room();
  await ana.act('post', { n: 2, named: true, text: 'signed', receipt: receipt() });
  await ben.until(c => has(c, 'signed'));
  await ana.act('leave');
  await ana.until(c => c.closed === 4003);
  await ben.until(c => !has(c, 'signed') && c.view.people === 3);
  const again = new Client(s.url, code, ana.token);
  await again.until(c => c.closed === 4001);
});

test('ending closes the session and deleting erases it', async () => {
  const { code, lead, people: [ana] } = await room();
  await lead.act('end');
  await ana.until(c => c.view.ended);
  assert.equal((await ana.act('post', { n: 2, text: 'late', receipt: receipt() })).ok, false);
  assert.equal((await call(s.url, `s/${code}/join`, { name: 'Late', group: 0 })).status, 409);
  lead.sends({ op: 'delete' });
  await ana.until(c => c.closed === 4004);
  assert.equal((await call(s.url, `s/${code}`)).status, 404);
});

test('bad messages are refused without harming the session', async () => {
  const { lead, people: [ana, ben] } = await room();
  assert.equal((await ana.act('post', { n: 2, text: 'x'.repeat(601), receipt: receipt() })).ok, false);
  assert.equal((await ana.act('post', { n: 9, text: 'x', receipt: receipt() })).ok, false);
  assert.equal((await ana.act('post', { n: -1.5, text: '   ', receipt: receipt() })).ok, false);
  assert.equal((await ana.act('vote', { id: 1e15 })).ok, false);
  const text = '<img src=x onerror=alert(1)> "Привет" 👋\n\\u0000 \ud800';
  assert.equal((await ana.act('post', { n: 2, text, receipt: receipt() })).ok, true);
  await ben.until(c => c.view.posts.length === 1);
  assert.ok(ben.view.posts[0].text.includes('"Привет" 👋'));
  ana.ws.send('not json');
  await ana.until(c => c.closed === 4000);
  assert.ok((await lead.act('stage', { n: 1 })).ok);
});
