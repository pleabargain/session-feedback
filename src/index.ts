import { hash, isCode, newCode } from './util';
export { Session } from './session';

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

async function body(req: Request): Promise<Record<string, unknown>> {
  if (!req.headers.get('content-type')?.startsWith('application/json')) return {};
  const t = await req.text();
  if (t.length > 10_000) return {};
  try { const b = JSON.parse(t); return b && typeof b === 'object' ? b : {}; } catch { return {}; }
}
const line = (x: unknown, max: number) =>
  typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : '';

const keepDays = (env: Env) => Math.min(Math.max(Number(env.KEEP_DAYS) || 30, 1), 365);

export default {
  async fetch(req, env): Promise<Response> {
    const parts = new URL(req.url).pathname.split('/').slice(1); // api, s, CODE, action
    const ip = req.headers.get('cf-connecting-ip') ?? 'local';

    if (parts.join('/') === 'api/sessions' && req.method === 'POST') {
      if (!env.INSTRUCTOR_KEY) return json({ error: 'no-key-set' }, 503);
      if (!(await env.CREATE_LIMIT.limit({ key: ip })).success) return json({ error: 'busy' }, 429);
      const b = await body(req);
      // Comparing hashes keeps the time taken from hinting at the key.
      if (await hash(String(b.key ?? '')) !== await hash(env.INSTRUCTOR_KEY)) return json({ error: 'wrong-key' }, 403);
      const title = line(b.title, 120);
      const groups = [...new Set((Array.isArray(b.groups) ? b.groups : []).map(g => line(g, 40)).filter(Boolean))];
      if (!title || groups.length > 8 || groups.length === 1) return json({ error: 'refused' }, 400);
      const keep = keepDays(env);
      for (let i = 0; i < 5; i++) {
        const code = newCode();
        const host = await env.SESSIONS.getByName(code).create(title, groups, keep);
        if (host) return json({ code, host, keep_days: keep });
      }
      return json({ error: 'busy' }, 503);
    }

    if (parts[0] === 'api' && parts[1] === 's' && parts.length <= 4 && isCode(parts[2] ?? '')) {
      if (!(await env.JOIN_LIMIT.limit({ key: ip })).success) return json({ error: 'busy' }, 429);
      const session = env.SESSIONS.getByName(parts[2]);
      if (parts.length === 3 && req.method === 'GET') {
        const info = await session.info();
        return info ? json({ ...info, keep_days: keepDays(env) }) : json({ error: 'not-found' }, 404);
      }
      if (parts[3] === 'join' && req.method === 'POST') {
        const b = await body(req), name = line(b.name, 40), group = Number(b.group ?? 0);
        if (!name || !Number.isInteger(group) || group < 0) return json({ error: 'refused' }, 400);
        const token = await session.join(name, group);
        return token ? json({ token }) : json({ error: 'refused' }, 409);
      }
      if (parts[3] === 'live' && req.headers.get('upgrade') === 'websocket') return session.fetch(req);
    }
    return json({ error: 'not-found' }, 404);
  },
} satisfies ExportedHandler<Env>;
