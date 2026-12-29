const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0 or 1

/** A six-character join code. */
export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => LETTERS[b % 32]).join('');
export const isCode = (s: string) => /^[A-HJ-NP-Z2-9]{6}$/.test(s);

const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
export const token = () => hex(crypto.getRandomValues(new Uint8Array(24)));
export const hash = async (s: string) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
