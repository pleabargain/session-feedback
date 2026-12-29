// Starts the real Worker locally and gives tests a small client for it.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const KEY = 'test-key';
export async function start(port, dir = mkdtempSync(join(tmpdir(), 'session-'))) {
  const p = spawn('node_modules/.bin/wrangler', ['dev', '--port', port, '--inspector-port', port + 1000, '--persist-to', dir, '--var', `INSTRUCTOR_KEY:${KEY}`, '--show-interactive-dev-session=false'],
    { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
  let log = ''; p.stdout.on('data', d => log += d); p.stderr.on('data', d => log += d);
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (await fetch(url).then(r => r.ok, () => false)) break;
    if (i > 150) throw new Error('The Worker did not start:\n' + log);
    await new Promise(r => setTimeout(r, 200));
  }
  return { url, dir, log: () => log, stop: async keep => { const done = new Promise(r => p.once('exit', r)); process.kill(-p.pid, 'SIGTERM'); await done; if (!keep) rmSync(dir, { recursive: true, force: true }); } };
}
export const lock = r => createHash('sha256').update(r).digest('hex');
export const receipt = () => randomBytes(24).toString('hex');
export async function call(url, path, body) {
  const r = await fetch(`${url}/api/${path}`, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
}
export class Client {
  view = null; mine = null; course = null; results = null; views = 0; closed = null; re = 0; calls = new Map(); wants = [];
  constructor(url, code, token) {
    this.ws = new WebSocket(`${url.replace('http', 'ws')}/api/s/${code}/live`);
    this.ws.onopen = () => this.ws.send(JSON.stringify({ hello: token }));
    this.ws.onclose = e => { this.closed = e.code; this.check(); };
    this.ws.onmessage = e => {
      this.last = e.data; const m = JSON.parse(e.data);
      if (m.view) { this.view = m.view; this.views++; } else if (m.course || m.results) { this.course = m.course ?? this.course; this.results = m.results ?? this.results; } else if (m.mine) this.mine = m.mine; else { this.calls.get(m.re)(m); this.calls.delete(m.re); }
      this.check();
    };
  }
  check() { this.wants = this.wants.filter(w => { if (!w.test(this)) return true; w.done(this); return false; }); }
  until(test, what = test.toString()) {
    if (test(this)) return Promise.resolve(this);
    return new Promise((done, no) => { this.wants.push({ test, done }); setTimeout(() => no(new Error('Timed out waiting for: ' + what)), 15000).unref(); });
  }
  act(op, x = {}) { return new Promise(done => { this.calls.set(++this.re, done); this.ws.send(JSON.stringify({ op, ...x, re: this.re })); }); }
  sends(x) { this.ws.send(JSON.stringify(x)); }
}
