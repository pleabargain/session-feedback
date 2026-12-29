import { DurableObject } from 'cloudflare:workers';
import { Engine, cmd, type Cmd } from './engine';
import { hash, token } from './util';

const HOST_OPS = new Set(['ask', 'close', 'share', 'reply', 'remove', 'stage', 'end']);
const SEAT_OPS = new Set(['post', 'withdraw', 'vote', 'answer', 'leave']);
/** Kept well under the largest row Durable Object storage accepts. */
const MAX_STATE = 1_800_000;
const NOT_JOINED = -1;

/** One live session. Only this object can read or change its data. */
export class Session extends DurableObject<Env> {
  private engine?: Engine;
  private timer?: ReturnType<typeof setTimeout>;
  /** Actions per person in the current minute. In memory only, never stored. */
  private recent = new Map<number, number>();
  private minute = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // Storage. Sign-in tokens live in `door`, apart from the session content in
  // `room`, and neither records who sent an anonymous item.
  private exists() {
    return this.ctx.storage.sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'room'").toArray().length > 0;
  }
  private open(): Engine | undefined {
    if (this.engine) return this.engine;
    if (!this.exists()) return;
    const row = this.ctx.storage.sql.exec<{ json: string }>('SELECT json FROM room').one();
    return this.engine = Engine.load(row.json);
  }
  private apply(c: Cmd): boolean {
    const e = this.open();
    if (!e) return false;
    try {
      if (!e.apply(c)) return false;
      const json = e.save();
      if (json.length * 3 > MAX_STATE && new TextEncoder().encode(json).length > MAX_STATE) throw new Error('Session is full');
      this.ctx.storage.sql.exec('UPDATE room SET json = ?', json);
    } catch (err) {
      // Forget the engine, so the next request starts again from what was saved.
      this.engine = undefined;
      console.error('Action failed:', c.op, err instanceof Error ? err.message : 'unknown');
      return false;
    }
    this.changed();
    return true;
  }
  private who(tokenHash: string): number | undefined {
    return this.ctx.storage.sql.exec<{ who: number }>('SELECT who FROM door WHERE token = ?', tokenHash).toArray()[0]?.who;
  }

  /** Returns the instructor's token, or null if this code is already in use. */
  async create(title: string, groups: string[], keepDays: number): Promise<string | null> {
    const secret = token(), hashed = await hash(secret);
    if (this.exists()) return null;
    const engine = Engine.begin(title, groups);
    const sql = this.ctx.storage.sql;
    sql.exec('CREATE TABLE room (json TEXT NOT NULL)');
    sql.exec('CREATE TABLE door (token TEXT PRIMARY KEY, who INTEGER NOT NULL) WITHOUT ROWID');
    sql.exec('INSERT INTO room VALUES (?)', engine.save());
    sql.exec('INSERT INTO door VALUES (?, 0)', hashed);
    this.engine = engine;
    await this.ctx.storage.setAlarm(Date.now() + keepDays * 86_400_000);
    return secret;
  }

  info() {
    const e = this.open();
    if (!e) return null;
    const v = JSON.parse(e.view(0));
    return { title: v.title as string, groups: v.groups.map((g: { name: string }) => g.name) as string[], ended: v.ended as boolean };
  }

  async join(name: string, group: number): Promise<string | null> {
    const secret = token(), hashed = await hash(secret);
    const key = name.normalize('NFKC').toLowerCase();
    if (!this.apply(cmd({ op: 'join', text: name, key, n: group }))) return null;
    this.ctx.storage.sql.exec('INSERT INTO door VALUES (?, ?)', hashed, this.engine!.seats());
    return secret;
  }

  async alarm() { await this.erase(); }
  private async erase() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.engine = undefined;
    for (const ws of this.ctx.getWebSockets()) ws.close(4004, 'deleted');
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  // Live connections
  async fetch(): Promise<Response> {
    if (!this.exists()) return new Response(null, { status: 404 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(NOT_JOINED);
    return new Response(null, { status: 101, webSocket: client });
  }

  private allowed(who: number, most: number) {
    const now = Math.floor(Date.now() / 60_000);
    if (now !== this.minute) { this.minute = now; this.recent.clear(); }
    const n = (this.recent.get(who) ?? 0) + 1;
    this.recent.set(who, n);
    return n <= most;
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    let m: Record<string, unknown>;
    try {
      if (typeof raw !== 'string' || raw.length > 40_000) throw 0;
      m = JSON.parse(raw);
      if (!m || typeof m !== 'object') throw 0;
    } catch { return ws.close(4000, 'bad message'); }

    let who = ws.deserializeAttachment() as number;
    if (who === NOT_JOINED) {
      // The token comes in a message, not in the address, so it stays out of any log.
      const found = typeof m.hello === 'string' && this.exists() ? await hash(m.hello) : undefined;
      const seat = found && this.exists() ? this.who(found) : undefined;
      if (seat === undefined) return ws.close(4001, 'not joined');
      ws.serializeAttachment(seat);
      ws.send(`{"view":${this.open()!.view(seat)}}`);
      return;
    }
    const answer = (ok: boolean, error?: string) => ws.send(JSON.stringify({ re: m.re, ok, error }));
    if (!this.allowed(who, who ? 60 : 240)) return answer(false, 'busy');
    if (!this.open()) return ws.close(4004, 'deleted');

    if (m.op === 'mine' && who) {
      // Which posts to the instructor belong to this phone. Used once, not kept.
      const locks = Array.isArray(m.locks) ? m.locks.filter(x => typeof x === 'string').slice(0, 500) : [];
      return ws.send(`{"mine":${this.open()!.mine(locks)}}`);
    }
    if (m.op === 'delete' && !who) return this.erase();

    const op = String(m.op);
    if (!(who ? SEAT_OPS : HOST_OPS).has(op)) return answer(false, 'refused');
    const int = (x: unknown) => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 ? x : 0;
    const text = typeof m.text === 'string' ? m.text : '';
    const list = Array.isArray(m.list) ? m.list.map(String) : [];
    if (text.length > 600 || list.some(x => x.length > 100)) return answer(false, 'too long');
    // A post arrives with the random receipt its sender keeps. Only its hash is stored.
    const key = typeof m.receipt === 'string' && m.receipt.length >= 20 ? await hash(m.receipt) : '';
    const ok = this.apply(cmd({ op, who, id: int(m.id), n: int(m.n), named: m.named === true, text, key, list }));
    answer(ok, ok ? undefined : 'refused');
    if (ok && op === 'leave') {
      this.ctx.storage.sql.exec('DELETE FROM door WHERE who = ?', who);
      for (const other of this.ctx.getWebSockets()) if (other.deserializeAttachment() === who) other.close(4003, 'left');
    }
  }
  webSocketError(ws: WebSocket) { ws.close(1011, 'error'); }

  /** Sends everyone their own view, at most about five times a second. */
  private changed() {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      const e = this.open();
      if (!e) return;
      const views = new Map<number, string>();
      for (const ws of this.ctx.getWebSockets()) {
        const who = ws.deserializeAttachment() as number;
        if (who === NOT_JOINED) continue;
        let v = views.get(who);
        if (!v) views.set(who, v = `{"view":${e.view(who)}}`);
        try { ws.send(v); } catch { /* This one has just disconnected. */ }
      }
    }, 200);
  }
}
