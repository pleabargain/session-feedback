import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, call, Client, KEY, receipt } from './server.mjs';

test('a session survives the server restarting', async () => {
  let s = await start(8821);
  try {
    const { code } = await call(s.url, 'sessions', { key: KEY, title: 'Kept', groups: [] });
    const { token } = await call(s.url, `s/${code}/join`, { name: 'Ana' });
    const a = new Client(s.url, code, token);
    await a.until(c => c.view);
    assert.equal((await a.act('post', { n: 1, text: 'no groups here', receipt: receipt() })).ok, false);
    assert.ok((await a.act('post', { n: 2, text: 'still here', receipt: receipt() })).ok);
    await s.stop(true);
    s = await start(8821, s.dir);
    const b = new Client(s.url, code, token);
    await b.until(c => c.view);
    assert.equal(b.view.posts[0].text, 'still here');
    assert.ok((await b.act('post', { n: 2, text: 'and more', receipt: receipt() })).ok);
    await b.until(c => c.view.posts.length === 2);
  } finally { await s.stop(); }
});
