import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { start, call, Client, KEY } from './server.mjs';

let s;
before(async () => { s = await start(8841); });
after(() => s?.stop());
async function room(names = ['Ana', 'Ben', 'Cy']) {
  const { code, host } = await call(s.url, 'sessions', { key: KEY, title: 'Lessons', groups: [] });
  const lead = new Client(s.url, code, host), people = [];
  for (const name of names) { const { token } = await call(s.url, `s/${code}/join`, { name }); people.push(Object.assign(new Client(s.url, code, token), { token })); }
  await Promise.all([lead, ...people].map(c => c.until(c => c.course)));
  return { code, host, lead, people };
}

test('the starter lessons are complete, and answers stay hidden until given', async () => {
  const { lead, people: [ana] } = await room();
  assert.equal(lead.course.lessons.length, 8);
  for (const l of lead.course.lessons) { assert.ok(l.title && l.body && l.ask && l.ask.length <= 190); assert.ok(l.quiz.length >= 2); for (const q of l.quiz) assert.ok(q.options[q.right] && q.why); }
  assert.ok(!ana.last.includes('"right"') && !ana.last.includes('"why"'));
  const q = lead.course.lessons[0].quiz[0];
  const r = await ana.act('quiz', { id: q.id, n: 0 });
  assert.deepEqual([r.ok, r.right, r.why], [true, q.right, q.why]);
  assert.equal((await ana.act('quiz', { id: q.id, n: 99 })).ok, false);
  assert.equal((await ana.act('quiz', { id: 'nope', n: 0 })).ok, false);
});

test('only first answers count, and totals open after three', async () => {
  const { code, lead, people } = await room();
  const l = lead.course.lessons[0], [q, q2] = l.quiz;
  await people[0].act('quiz', { id: q.id, n: 0 }); await people[0].act('quiz', { id: q.id, n: 1 }); await people[1].act('quiz', { id: q.id, n: 1 });
  await lead.until(c => c.results.quiz[q.id].count === 2);
  assert.equal(lead.results.quiz[q.id].tally, undefined);
  await people[2].act('quiz', { id: q.id, n: 1 });
  await lead.until(c => c.results.quiz[q.id].tally);
  assert.deepEqual(lead.results.quiz[q.id].tally, [1, 2, 0, 0]);
  assert.equal(lead.results.finished[l.id], 0);
  await people[0].act('quiz', { id: q2.id, n: 0 });
  await lead.until(c => c.results.finished[l.id] === 1);
  const back = new Client(s.url, code, people[0].token);
  await back.until(c => c.course);
  assert.equal(back.course.lessons[0].quiz[0].right, q.right, 'answered questions stay answered');
  assert.equal(people[1].results, null, 'participants get no totals');
});

test('an instructor can edit lessons for everyone, and participants cannot', async () => {
  const { lead, people: [ana, ben] } = await room();
  const lessons = structuredClone(lead.course.lessons), base = lead.course.version;
  assert.equal((await ana.act('course', { base, lessons })).ok, false);
  const [q, q2] = lessons[0].quiz;
  await ana.act('quiz', { id: q.id, n: 1 }); await ana.act('quiz', { id: q2.id, n: 1 });
  lessons[0].title = 'New title'; q.options[0] = 'Changed'; lessons.pop();
  assert.equal((await lead.act('course', { base, lessons, keep: false })).ok, true);
  await Promise.all([ana, ben].map(c => c.until(c => c.course.lessons[0].title === 'New title')));
  assert.equal(ana.course.lessons.length, 7);
  assert.equal(ana.course.lessons[0].quiz[0].right, undefined, 'a changed question opens again');
  assert.equal(ana.course.lessons[0].quiz[1].right, q2.right, 'an unchanged one stays answered');
  assert.equal((await lead.act('course', { base, lessons })).error, 'stale');
  for (const bad of [null, {}, [{}], [{ ...lessons[0], title: ' ' }], [lessons[0], lessons[0]], [{ ...lessons[0], quiz: [{ ...q, right: 9 }] }]])
    assert.equal((await lead.act('course', { base: base + 1, lessons: bad })).ok, false);
  assert.equal((await room([])).lead.course.lessons[0].title, 'Profit comes first', 'not kept for later sessions');
});

test('lessons kept for later are used by new sessions only', async () => {
  const one = await room([]), old = await room([]);
  const lessons = structuredClone(one.lead.course.lessons); lessons[0].title = 'Kept';
  const long = 'Прибыль '.repeat(700); for (const l of lessons) l.body = long;
  assert.equal((await one.lead.act('course', { base: 1, lessons, keep: true })).ok, true);
  assert.equal((await room([])).lead.course.lessons[0].title, 'Kept');
  assert.equal(old.lead.course.lessons[0].title, 'Profit comes first');
  await one.lead.until(c => c.course.version === 2);
  assert.equal((await one.lead.act('course', { base: 2, lessons: [], keep: false })).ok, true, 'a session can have no lessons');
});

test('a session opened before lessons existed gets them, and keeps its posts', async () => {
  const { code, host, people: [ana] } = await room(['Ana']);
  await ana.act('post', { n: 2, text: 'from before', receipt: 'r'.repeat(30) });
  const dir = s.dir;
  await s.stop(true);
  let changed = 0;
  for (const f of readdirSync(join(dir, 'v3/do'), { recursive: true }).filter(f => f.endsWith('.sqlite') && !f.includes('metadata'))) {
    const db = new DatabaseSync(join(dir, 'v3/do', f));
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='room'").get() && db.prepare('SELECT json FROM room').get().json.includes('from before')) { db.exec('DROP TABLE course; DROP TABLE done; DROP TABLE tally'); changed++; }
    db.close();
  }
  assert.equal(changed, 1);
  s = await start(8841, dir);
  const a = new Client(s.url, code, ana.token), lead = new Client(s.url, code, host);
  await Promise.all([a, lead].map(c => c.until(c => c.course)));
  assert.equal(a.view.posts[0].text, 'from before');
  assert.ok(a.course.lessons.length > 0);
  assert.ok((await a.act('leave')).ok);
});
