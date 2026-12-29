import { DurableObject } from 'cloudflare:workers';
import { Engine, cmd, type Cmd } from './engine';
import { STARTER, clean, type Course, type Lesson } from './lessons';
import { hash, token } from './util';

const HOST_OPS = new Set(['ask', 'close', 'share', 'reply', 'remove', 'stage', 'end']);
const SEAT_OPS = new Set(['post', 'withdraw', 'vote', 'answer', 'leave']);
/** Kept well under the largest row Durable Object storage accepts. */
const MAX_STATE = 1_800_000;
const NOT_JOINED = -1;
/** Quiz totals stay hidden from the instructor below this, like other answers. */
const MIN_SHOWN = 3;
/** The object that keeps the lessons new sessions start with. Not a valid join code. */
const LIBRARY = 'library';

/** One live session. Only this object can read or change its data. */
export class Session extends DurableObject<Env> {
  private engine?: Engine;
  private timer?: ReturnType<typeof setTimeout>;
  /** Actions per person in the current minute. In memory only, never stored. */
  private recent = new Map<number, number>();
  private minute = 0;
  private course?: Course;
  private resultsTimer?: ReturnType<typeof setTimeout>;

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
    if (this.resultsTimer) clearTimeout(this.resultsTimer);
    this.timer = this.resultsTimer = undefined;
    this.engine = undefined;
    this.course = undefined;
    for (const ws of this.ctx.getWebSockets()) ws.close(4004, 'deleted');
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  // Lessons. `done` says who has answered a quiz question and `tally` how often
  // each choice was picked. Nothing connects the two.
  private tables() {
    const sql = this.ctx.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS course (json TEXT NOT NULL)');
    sql.exec('CREATE TABLE IF NOT EXISTS done (who INTEGER, item TEXT, PRIMARY KEY (who, item)) WITHOUT ROWID');
    sql.exec('CREATE TABLE IF NOT EXISTS tally (item TEXT, choice INTEGER, n INTEGER NOT NULL, PRIMARY KEY (item, choice)) WITHOUT ROWID');
  }
  private stored(): Course | undefined {
    this.tables();
    const row = this.ctx.storage.sql.exec<{ json: string }>('SELECT json FROM course').toArray()[0];
    return row && JSON.parse(row.json);
  }
  private store(c: Course) {
    this.tables();
    this.ctx.storage.sql.exec('DELETE FROM course');
    this.ctx.storage.sql.exec('INSERT INTO course VALUES (?)', JSON.stringify(c));
    this.course = c;
  }
  /** Called on the library object only. */
  readLibrary(): Lesson[] { return this.stored()?.lessons ?? STARTER; }
  writeLibrary(lessons: Lesson[]) { this.store({ version: 1, lessons }); }

  /** This session's own copy, taken from the library the first time it is needed. */
  private async lessons(): Promise<Course | undefined> {
    if (this.course) return this.course;
    if (!this.exists()) return;
    const own = this.stored();
    if (own) return this.course = own;
    const lessons = await this.env.SESSIONS.getByName(LIBRARY).readLibrary();
    // Someone else may have loaded it, or deleted the session, while we waited.
    if (!this.course && this.exists()) this.store({ version: 1, lessons });
    return this.course;
  }
  private async sendCourse(ws: WebSocket, who: number) {
    const c = await this.lessons();
    if (!c) return;
    if (!who) return ws.send(JSON.stringify({ course: c, results: this.results(c) }));
    const done = new Set(this.ctx.storage.sql.exec<{ item: string }>('SELECT item FROM done WHERE who = ?', who).toArray().map(r => r.item));
    // Right answers are left out until this person has answered.
    const lessons = c.lessons.map(l => ({ ...l, quiz: l.quiz.map(q => done.has(q.id) ? q : { id: q.id, q: q.q, options: q.options }) }));
    ws.send(JSON.stringify({ course: { version: c.version, lessons } }));
  }
  private results(c: Course) {
    const sql = this.ctx.storage.sql, tally = new Map<string, number[]>(), by = new Map<string, Set<number>>();
    for (const r of sql.exec<{ item: string; choice: number; n: number }>('SELECT item, choice, n FROM tally')) {
      const t = tally.get(r.item) ?? []; t[r.choice] = r.n; tally.set(r.item, t);
    }
    for (const r of sql.exec<{ item: string; who: number }>('SELECT item, who FROM done')) by.set(r.item, (by.get(r.item) ?? new Set()).add(r.who));
    const quiz: Record<string, { count: number; tally?: number[] }> = {}, finished: Record<string, number> = {};
    for (const l of c.lessons) {
      for (const q of l.quiz) {
        const t = q.options.map((_, i) => tally.get(q.id)?.[i] ?? 0), count = t.reduce((a, b) => a + b, 0);
        quiz[q.id] = count >= MIN_SHOWN ? { count, tally: t } : { count };
      }
      const [first, ...rest] = l.quiz.map(q => by.get(q.id) ?? new Set<number>());
      finished[l.id] = first ? [...first].filter(w => rest.every(s => s.has(w))).length : 0;
    }
    return { quiz, finished };
  }
  private answerQuiz(c: Course, who: number, id: string, n: number) {
    const q = c.lessons.flatMap(l => l.quiz).find(q => q.id === id);
    if (!q || n >= q.options.length) return null;
    const sql = this.ctx.storage.sql;
    // Only a first answer counts. Asking again just shows the right one.
    if (!sql.exec('SELECT 1 FROM done WHERE who = ? AND item = ?', who, id).toArray().length) {
      sql.exec('INSERT INTO done VALUES (?, ?)', who, id);
      sql.exec('INSERT INTO tally VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1', id, n);
      this.resultsTimer ??= setTimeout(() => {
        this.resultsTimer = undefined;
        if (!this.course || !this.exists()) return;
        const news = JSON.stringify({ results: this.results(this.course) });
        for (const ws of this.ctx.getWebSockets()) if (ws.deserializeAttachment() === 0) try { ws.send(news); } catch { /* Just disconnected. */ }
      }, 300);
    }
    return { right: q.right, why: q.why };
  }
  private async editCourse(old: Course, lessons: Lesson[], keep: boolean) {
    // A question whose choices changed starts again, because its totals no longer fit.
    const same = new Map(lessons.flatMap(l => l.quiz).map(q => [q.id, JSON.stringify([q.options, q.right])]));
    for (const q of old.lessons.flatMap(l => l.quiz)) if (same.get(q.id) !== JSON.stringify([q.options, q.right])) {
      this.ctx.storage.sql.exec('DELETE FROM done WHERE item = ?', q.id);
      this.ctx.storage.sql.exec('DELETE FROM tally WHERE item = ?', q.id);
    }
    this.store({ version: old.version + 1, lessons });
    if (keep) await this.env.SESSIONS.getByName(LIBRARY).writeLibrary(lessons);
    for (const ws of this.ctx.getWebSockets()) {
      const who = ws.deserializeAttachment() as number;
      if (who !== NOT_JOINED) try { await this.sendCourse(ws, who); } catch { /* Just disconnected. */ }
    }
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
      if (typeof raw !== 'string' || raw.length > (ws.deserializeAttachment() === 0 ? 400_000 : 40_000)) throw 0;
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
      return this.sendCourse(ws, seat);
    }
    const answer = (ok: boolean, error?: string, more?: object) => ws.send(JSON.stringify({ re: m.re, ok, error, ...more }));
    if (!this.allowed(who, who ? 60 : 240)) return answer(false, 'busy');
    if (!this.open()) return ws.close(4004, 'deleted');

    if (m.op === 'mine' && who) {
      // Which posts to the instructor belong to this phone. Used once, not kept.
      const locks = Array.isArray(m.locks) ? m.locks.filter(x => typeof x === 'string').slice(0, 500) : [];
      return ws.send(`{"mine":${this.open()!.mine(locks)}}`);
    }
    if (m.op === 'delete' && !who) return this.erase();
    if (m.op === 'quiz' && who) {
      const c = await this.lessons();
      const r = c && typeof m.id === 'string' && Number.isInteger(m.n) && (m.n as number) >= 0 && this.answerQuiz(c, who, m.id, m.n as number);
      return r ? answer(true, undefined, r) : answer(false, 'refused');
    }
    if (m.op === 'course' && !who) {
      const old = await this.lessons(), lessons = clean(m.lessons);
      if (!old || !lessons || JSON.stringify(lessons).length > 300_000) return answer(false, 'refused');
      if (m.base !== old.version) return answer(false, 'stale');
      await this.editCourse(old, lessons, m.keep === true);
      return answer(true);
    }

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
      this.tables();
      this.ctx.storage.sql.exec('DELETE FROM done WHERE who = ?', who);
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
