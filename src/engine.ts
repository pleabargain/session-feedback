// A typed wrapper around the Blood rules engine (engine/, compiled to session.wasm).
// The engine decides what is allowed and who sees what; this file only moves
// JSON in and out of its memory.
import wasm from './session.wasm';

export interface Cmd {
  op: string; who: number; id: number; n: number; named: boolean; text: string; key: string; list: string[];
}
export const cmd = (c: Partial<Cmd>): Cmd =>
  ({ op: '', who: 0, id: 0, n: 0, named: false, text: '', key: '', list: [], ...c });

type Exports = {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;
  blood_alloc(size: number, align: number): number;
  blood_free(ptr: number, size: number): void;
  session_begin(p: number, n: number): bigint;
  session_load(p: number, n: number): bigint;
  session_close(h: bigint): number;
  session_apply(h: bigint, p: number, n: number): number;
  session_seats(h: bigint): number;
  session_view(h: bigint, who: number, p: number, n: number): number;
  session_save(h: bigint, p: number, n: number): number;
  session_mine(h: bigint, p: number, n: number, out: number, cap: number): number;
};

const enc = new TextEncoder(), dec = new TextDecoder();

export class Engine {
  private x: Exports;
  private h: bigint;
  private cap = 1 << 16;
  private out: number;

  private constructor(open: (e: Engine) => bigint) {
    this.x = new WebAssembly.Instance(wasm, {}).exports as unknown as Exports;
    this.x.__wasm_call_ctors?.();
    this.out = this.x.blood_alloc(this.cap, 16) >>> 0;
    this.h = open(this);
    if (!this.h) throw new Error('The rules engine refused to open the session');
  }
  static begin(title: string, groups: string[]) {
    return new Engine(e => e.pass(JSON.stringify(cmd({ text: title, list: groups })), (p, n) => e.x.session_begin(p, n)));
  }
  static load(json: string) {
    return new Engine(e => e.pass(json, (p, n) => e.x.session_load(p, n)));
  }

  private pass<T>(text: string, use: (p: number, n: number) => T): T {
    const b = enc.encode(text), p = this.x.blood_alloc(b.length, 16) >>> 0;
    new Uint8Array(this.x.memory.buffer, p, b.length).set(b);
    try { return use(p, b.length); } finally { this.x.blood_free(p, b.length); }
  }
  private read(write: (out: number, cap: number) => number): string {
    let n = write(this.out, this.cap) >>> 0;
    if (n > this.cap) {
      this.x.blood_free(this.out, this.cap);
      this.cap = n * 2;
      this.out = this.x.blood_alloc(this.cap, 16) >>> 0;
      n = write(this.out, this.cap) >>> 0;
    }
    if (!n) throw new Error('The rules engine returned nothing');
    return dec.decode(new Uint8Array(this.x.memory.buffer, this.out, n));
  }

  apply(c: Cmd) { return this.pass(JSON.stringify(c), (p, n) => this.x.session_apply(this.h, p, n)) === 1; }
  seats() { return this.x.session_seats(this.h); }
  /** Everything participant `who` may see, as JSON. 0 is the instructor. */
  view(who: number) { return this.read((o, c) => this.x.session_view(this.h, who, o, c)); }
  save() { return this.read((o, c) => this.x.session_save(this.h, o, c)); }
  mine(locks: string[]) {
    return this.pass(JSON.stringify(locks), (p, n) => this.read((o, c) => this.x.session_mine(this.h, p, n, o, c)));
  }
}
