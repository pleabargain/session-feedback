// The page. It shows what the server sends and keeps private notes on this device.
import qrcode from '/vendor/qrcode.mjs';
import { lessons } from '/lessons.js';

const $ = i => document.getElementById(i), esc = t => String(t).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const STEPS = [
  ['Arrive', 'asks what people hope to learn', 'Set a private goal for the session.'],
  ['Learn', 'teaches and watches questions arrive', 'Take private notes and ask without interrupting.'],
  ['Check in', 'asks one quick question and reads the room', 'Answer anonymously in one tap.'],
  ['Discuss', 'shares the results and answers top questions', 'Compare notes and see what others asked.'],
  ['Reflect', 'collects what people will do next', 'Write a takeaway and download your notes.']];
const ROOM = ['Instructor', 'My group', 'Everyone'];
const PRE = [['Confidence', 'How confident are you with this so far?', 'Lost\nShaky\nFollowing\nCould teach it'], ['Pace', 'How is the pace so far?', 'Too slow\nAbout right\nToo fast'], ['Written', 'What is still unclear?', '']];
const ERR = {
  busy: 'Too many tries at once. Wait a minute and try again.', 'not-found': 'No session has that code. Check it with the instructor.',
  'wrong-key': 'That instructor key is not right.', 'no-key-set': 'The instructor key has not been set on the server yet.',
  offline: 'You are offline. Nothing was lost, so try again in a moment.', 'too long': 'That is too long. Shorten it and try again.'};
const why = (e, other) => ERR[e] ?? other;
const n = (k, w, many = w + 's') => k + ' ' + (k === 1 ? w : many);

// ---- What this device remembers -------------------------------------------
const PREFIX = 'session:';
const load = code => { try { return JSON.parse(localStorage.getItem(PREFIX + code)); } catch { return null; } };
let code = '', keep = 30, st = null, storageOk = true;
function save() {
  try { localStorage.setItem(PREFIX + code, JSON.stringify(st)); }
  catch { if (storageOk) { storageOk = false; toast('This browser is not saving your notes. Copy them before you close it.'); } }
}
const fresh = x => ({ role: 'part', token: '', title: '', stage: 0, at: Date.now(), notes: [], next: 1, receipts: {}, direct: [], d: {}, ...x });
// Things that only matter while the page is open.
let ui = { dest: -1, named: false, copy: true, tab: 'notes', room: -1, filter: 'open', find: '', edit: 0, rep: 0, confirm: '', lead: 'live' };
let v = null, gone = false, seenRev = -1;

// ---- Talking to the server --------------------------------------------------
async function api(path, body) {
  try {
    const r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    const d = await r.json().catch(() => ({}));
    return r.ok ? d : { error: d.error ?? 'offline' };
  } catch { return { error: 'offline' }; }
}
let ws, wait = 500, retry, calls = new Map(), re = 0, beat, lastHeard = 0;
function status(t) { $('status').hidden = !t; $('status').textContent = t; }
function connect() {
  clearTimeout(retry);
  if (ws && ws.readyState < 2) return;
  const mine = ws = new WebSocket(location.origin.replace(/^http/, 'ws') + `/api/s/${code}/live`);
  mine.onopen = () => { lastHeard = Date.now(); mine.send(JSON.stringify({ hello: st.token })); };
  mine.onmessage = e => {
    if (mine !== ws) return;
    lastHeard = Date.now();
    if (e.data === 'pong') return;
    const m = JSON.parse(e.data);
    if (m.view) {
      wait = 500; status(''); v = m.view; st.title = v.title; st.stage = v.stage;
      if (v.direct_rev !== seenRev) { seenRev = v.direct_rev; askMine(); }
      draw(); save();
    } else if (LS.take(m)) { draw(); save(); }
    else if (m.mine) { st.direct = m.mine; draw(); save(); }
    else if (calls.has(m.re)) { calls.get(m.re)(m); calls.delete(m.re); }
  };
  mine.onclose = async e => {
    if (mine !== ws) return;
    for (const f of calls.values()) f({ ok: false, error: 'offline' });
    calls.clear();
    if (e.code === 4004 || e.code === 4001) return over();
    if (e.code === 4003) return home();
    status('Reconnecting…');
    retry = setTimeout(async () => {
      // A deleted session refuses the connection without saying why, so ask.
      if ((await api('s/' + code)).error === 'not-found') return over();
      connect();
    }, wait * (0.7 + Math.random() * 0.6));
    wait = Math.min(wait * 2, 15000);
  };
}
function disconnect() { clearTimeout(retry); const w = ws; ws = null; w?.close(); }
/** Runs one action. Resolves to {ok, error} and never rejects. */
function act(m) {
  if (!ws || ws.readyState !== 1 || !v) return Promise.resolve({ ok: false, error: 'offline' });
  return new Promise(done => {
    const id = ++re;
    calls.set(id, done);
    ws.send(JSON.stringify({ ...m, re: id }));
    setTimeout(() => { if (calls.delete(id)) done({ ok: false, error: 'offline' }); }, 10000);
  });
}
function askMine() {
  const locks = Object.keys(st.receipts);
  if (v?.who && locks.length && ws?.readyState === 1) ws.send(JSON.stringify({ op: 'mine', locks }));
}
setInterval(() => {
  if (!ws || ws.readyState !== 1 || document.hidden) return;
  if (Date.now() - lastHeard > 50000) return ws.close();
  ws.send('ping');
}, 20000);
const wake = () => { if (st && !gone && !document.hidden) { wait = 500; if (!ws || ws.readyState > 1) connect(); else if (ws.readyState === 1) ws.send('ping'); } };
document.addEventListener('visibilitychange', wake); addEventListener('online', wake);
/** The session is gone from the server. Notes on this device stay. */
function over() { gone = true; v = null; disconnect(); status(st.role === 'lead' ? 'This session has been deleted.' : 'This session has been deleted. Your own notes are still on this device.'); save(); draw(true); }

const random = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('');
const sha = async s => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), b => b.toString(16).padStart(2, '0')).join('');

// ---- Small helpers ----------------------------------------------------------
let tt;
function toast(t, undo) {
  $('toast').hidden = false; $('toast').firstChild.textContent = t;
  const b = $('toast').lastChild; b.hidden = !undo; b.onclick = () => { undo(); $('toast').hidden = true; draw(true); };
  clearTimeout(tt); tt = setTimeout(() => $('toast').hidden = true, 6000);
}
const btn = (a, id, t, k = '', x = '') => `<button type="button" data-a="${a}" data-id="${id}" class="${k}" ${x}>${t}</button>`;
const press = (a, id, t, on) => btn(a, id, t, '', `aria-pressed="${on}"`);
const by = p => p.by ? esc(p.by) : 'Anonymous';
const D = (k, x = '') => esc(st.d[k] ?? x);
/** Two taps for anything that can't be undone. */
const sure = (id, t, again, k = '') => btn('sure', id, ui.confirm === id ? again : t, k);
function put(id, html, force) {
  const e = $(id), a = document.activeElement;
  if (!force && e.contains(a) && /TEXTAREA|INPUT/.test(a.tagName)) return;
  if (e.last === html) return;
  const f = e.contains(a) && (a.id || a.dataset.a && [a.dataset.a, a.dataset.id]);
  e.innerHTML = e.last = html;
  if (f) (typeof f === 'string' ? $(f) : e.querySelector(`[data-a="${f[0]}"][data-id="${f[1]}"]`))?.focus({ preventScroll: true });
}
function results(q) {
  if (!q.shown) return '';
  if (!q.options.length) return `<ul>${q.texts.map(t => `<li><p>${esc(t.text)}</p><small>${by(t)}</small></li>`).join('')}</ul>`;
  return `<div class="bars">${q.options.map((o, i) => `<div><span>${esc(o)}</span><b>${q.tally[i]}</b><i style="width:${100 * q.tally[i] / q.count}%"></i></div>`).join('')}</div>`;
}

// ---- Drawing ------------------------------------------------------------------
function draw(force) {
  if (!st) return;
  document.body.dataset.screen = st.role;
  const S = st.stage;
  $('r-title').textContent = st.title;
  $('steps').innerHTML = STEPS.map((s, i) => `<span class="${i < S ? 'was' : ''}" ${i === S ? 'aria-current="step"' : ''}>${s[0]}</span>`).join('');
  $('steps').hidden = gone;
  $('now').textContent = gone ? '' : v?.ended ? 'This session has ended. You can still read everything here.' : st.role === 'lead' ? `Now the instructor ${STEPS[S][1]}.` : STEPS[S][2];
  if (st.role === 'lead') drawLead(force); else drawPart(force);
}

function drawPart(force) {
  const live = v && !v.ended, last = v?.prompts.at(-1), grouped = v?.groups.length > 0;
  $('p-name').textContent = v?.name ?? 'Your notes'; $('p-group').textContent = grouped ? v.groups[v.group].name + ' group' : '';
  let a = '';
  if (last) {
    a = `<h3>${esc(last.question)}</h3>`;
    if (last.open && !last.answered) a += last.options.length
      ? `<div class="opts">${last.options.map((o, i) => btn('answer', i, esc(o))).join('')}</div><small>Your answer is anonymous.</small>`
      : `<textarea id="ans" rows="2" maxlength="600" aria-label="Your answer">${D('ans')}</textarea><label class="c"><input type="checkbox" id="sign" ${st.d.sign ? 'checked' : ''}>Sign with my name</label>${btn('write', last.id, 'Send answer', 'go')}`;
    else a += `<p>${last.answered ? 'Your answer is in.' : 'This question is closed.'} ${n(last.count, 'answer')} so far.</p>`;
    a += last.shown ? results(last) : last.answered ? '<small>Results appear here if the instructor shares them.</small>' : '';
  }
  // A new question replaces the old one even while someone is typing an answer to it.
  $('p-ask').hidden = !last;
  const state = last && [last.id, last.open, last.answered].join();
  put('p-ask', a, force || $('p-ask').state !== state); $('p-ask').state = state;
  LS.drawPart(force);
  // Composer. Once a session has ended, only private notes can be added.
  if (!live) ui.dest = -1;
  const rooms = !live ? [] : grouped ? [-1, 0, 1, 2] : [-1, 0, 2];
  $('dest-row').hidden = !live;
  put('dest', rooms.map(i => press('dest', i, i < 0 ? 'Only me' : ROOM[i], ui.dest === i)).join(''));
  put('named', press('named', 0, 'Anonymous', !ui.named) + press('named', 1, 'With my name', ui.named));
  $('named-row').hidden = ui.dest < 0; $('copy').checked = ui.copy;
  const mates = grouped ? v.groups[v.group].people - 1 : 0;
  const who = ui.dest < 0 ? '' : ['the instructor', `the ${n(mates, 'other person', 'other people')} in ${v.groups[v.group]?.name}`, 'the instructor and everyone in the session'][ui.dest];
  $('reach').textContent = ui.dest < 0 ? 'This stays in this browser. Nobody else can read it.'
    : `Goes to ${who}. ` + (ui.named ? `It shows the name ${v.name}.` : 'Your name is not saved with it.' + (ui.dest === 1 && mates < 4 ? ' In a group this small, people may guess who wrote it.' : ''));
  $('send').textContent = ui.dest < 0 ? 'Save to my notes' : ui.named ? 'Send as ' + v.name : 'Send anonymously';
  // Notes and shared items
  const posts = v ? [...v.posts, ...st.direct].sort((x, y) => x.id - y.id) : [];
  const tab = v ? ui.tab : 'notes';
  put('ptabs', [['notes', `My notes (${st.notes.length})`], ...(v ? [['shared', `Shared (${posts.length})`]] : [])].map(t => btn('tab', t[0], t[1], '', `role="tab" aria-selected="${tab === t[0]}"`)).join(''));
  if (tab === 'notes') {
    put('p-tools', st.notes.length ? `<input type="text" id="find" placeholder="Search my notes" aria-label="Search my notes" value="${esc(ui.find)}">` : '', force);
    const f = st.notes.filter(x => x.text.toLowerCase().includes(ui.find.toLowerCase())).reverse();
    put('p-list', f.length ? `<ul>${f.map(x => `<li><small>${STEPS[x.stage][0]}</small>` + (ui.edit === x.id
      ? `<textarea id="edit" rows="3" maxlength="600" aria-label="Edit note">${D('edit', x.text)}</textarea><div class="row">${btn('saveedit', x.id, 'Save', 'go')}${btn('edit', 0, 'Cancel', 'quiet')}</div>`
      : `<p class="note">${esc(x.text)}</p><div class="row">${live ? btn('lift', x.id, 'Share') : ''}${btn('edit', x.id, 'Edit', 'quiet')}${btn('drop', x.id, 'Delete', 'quiet')}</div>`) + '</li>').join('')}</ul><div class="row">${btn('download', 0, 'Download my notes', 'go')}${btn('copyall', 0, 'Copy all')}</div>`
      : `<p>${st.notes.length ? 'No note matches that search.' : 'No notes yet. Anything you save for “Only me” appears here.'}</p>`, force);
  } else {
    put('p-tools', `<div class="row">${rooms.length ? rooms.map(i => press('room', i, i < 0 ? 'All' : ROOM[i], ui.room === i)).join('') : ''}</div>`, force);
    const f = posts.filter(p => ui.room < 0 || p.room === ui.room).reverse();
    put('p-list', f.length ? `<ul>${f.map(p => { const mine = p.lock in st.receipts;
      return `<li><small>${by(p)}${mine ? ' (you)' : ''}, to ${['the instructor', 'my group', 'everyone'][p.room]}</small><p class="note">${esc(p.text)}</p>${p.reply ? `<div class="reply"><small>Instructor</small><p class="note">${esc(p.reply)}</p></div>` : ''}<div class="row">${mine
        ? (p.room ? `<small>${n(p.votes, 'person', 'people')} said “me too”</small>` : '') + sure('withdraw-' + p.id, 'Withdraw', 'Tap again to withdraw', 'quiet')
        : live ? btn('vote', p.id, 'Me too, ' + p.votes, '', `aria-pressed="${p.voted}"`) : `<small>${n(p.votes, 'person', 'people')} said “me too”</small>`}</div></li>`; }).join('')}</ul>` : '<p>Nothing shared here yet.</p>', force);
  }
  put('p-end', v ? sure('leave', 'Leave and remove what I shared', 'Tap again to leave for good') : sure('forget', 'Delete my notes from this device', 'Tap again to delete them'), force);
}

function drawLead(force) {
  $('l-code').textContent = code;
  document.querySelector('.lead .cols').hidden = !v || ui.lead !== 'live'; $('l-lessons').hidden = !v || ui.lead !== 'lessons'; $('ltabs').hidden = !v; $('show-join').hidden = !v || v.ended; $('next').hidden = !v || v.ended || v.stage === 4;
  if (!v) { $('l-people').textContent = gone ? 'Deleted from the server.' : ''; return; }
  const S = v.stage, live = v.prompts.at(-1);
  put('ltabs', [['live', 'Live'], ['lessons', 'Lessons']].map(t => btn('lead', t[0], t[1], '', `role="tab" aria-selected="${ui.lead === t[0]}"`)).join(''));
  LS.drawLead(force);
  $('l-people').textContent = n(v.people, 'person', 'people') + ' joined' + (v.groups.length ? ': ' + v.groups.map(g => `${g.name} ${g.people}`).join(', ') : '');
  $('next').textContent = S < 4 ? 'Move to ' + STEPS[S + 1][0] : '';
  let r = '<h3>No question asked yet</h3>';
  if (live) r = `<h3>${esc(live.question)}</h3><p>${live.count} of ${v.people} answered${live.open ? '' : ', closed'}${live.shared ? ', shared with the room' : ''}</p>`
    + (live.shown ? results(live) : `<p>Results open after ${v.min_shown} answers, to protect whoever answers first.</p>`)
    + `<div class="row">${btn('share', live.id, live.shared ? 'Stop sharing' : 'Share results with the room', 'go', live.shown ? '' : 'disabled')}${live.open ? btn('close', live.id, 'Close question') : ''}</div>`;
  put('l-live', r, force);
  $('ask').hidden = v.ended;
  put('presets', btn('preset', -1, 'Suggested for ' + STEPS[S][0]) + PRE.map((p, i) => btn('preset', i, p[0])).join(''));
  const open = v.posts.filter(p => !p.reply), done = v.posts.filter(p => p.reply);
  put('l-filter', press('filter', 'open', `Waiting (${open.length})`, ui.filter === 'open') + press('filter', 'done', `Answered (${done.length})`, ui.filter === 'done'));
  const box = (ui.filter === 'open' ? open : done).sort((x, y) => y.votes - x.votes || y.id - x.id);
  put('l-inbox', box.length ? `<ul>${box.map(p => `<li><small>${by(p)}, ${p.room ? 'visible to everyone' : 'to you only'}${p.votes ? ', ' + p.votes + ' “me too”' : ''}</small><p class="note">${esc(p.text)}</p>${ui.rep === p.id
    ? `<textarea id="rep" rows="2" maxlength="600" aria-label="Your reply">${D('rep', p.reply)}</textarea><div class="row">${btn('sendrep', p.id, 'Send reply', 'go')}${btn('rep', 0, 'Cancel', 'quiet')}</div>`
    : (p.reply ? `<div class="reply"><small>Your reply</small><p class="note">${esc(p.reply)}</p></div>` : '') + `<div class="row">${btn('rep', p.id, p.reply ? 'Edit reply' : 'Reply')}${sure('remove-' + p.id, 'Remove', 'Tap again to remove', 'quiet')}</div>`}</li>`).join('')}</ul>` : '<p>Nothing here right now.</p>', force);
  const past = v.prompts.slice(0, -1).reverse(); $('l-past').hidden = !past.length;
  put('l-past', `<h3>Earlier questions</h3><ul>${past.map(q => `<li><b>${esc(q.question)}</b><small>${n(q.count, 'answer')}${q.shared ? ', shared' : ''}</small>${results(q)}${q.shown ? `<div class="row">${btn('share', q.id, q.shared ? 'Stop sharing' : 'Share')}</div>` : ''}</li>`).join('')}</ul>`, force);
  $('l-blind').innerHTML = `<b>What you can’t see.</b> <span class="mute">${v.groups.length ? `${n(v.group_posts, 'post')} ${v.group_posts === 1 ? 'is' : 'are'} inside group rooms. You get the number, not the words. ` : ''}Private notes stay on people’s own devices.</span>`;
  put('l-end', btn('hostlink', 0, 'Copy instructor link') + (v.ended ? '' : sure('end', 'End session', 'Tap again to end it for everyone')) + sure('delete', 'Delete session', 'Tap again to delete it all now'), force);
}

// ---- Actions ----------------------------------------------------------------
const fail = (r, t = 'That did not go through. Try again.') => { if (!r.ok) toast(why(r.error, t)); return r.ok; };
function note(text) { const x = { id: st.next++, stage: st.stage, text: text.trim() }; st.notes.push(x); save(); navigator.storage?.persist?.(); }
const noteFile = () => `${st.title}\n\n` + st.notes.map(x => `${STEPS[x.stage][0]}\n${x.text}`).join('\n\n') + '\n';
const fillAsk = (q, o) => { $('q').value = st.d.q = q; $('o').value = st.d.o = o; };
const suggest = () => fillAsk(v.suggest, v.suggest_options.join('\n'));
/** Sends one post and keeps its receipt. Resolves to whether it went through. */
async function share(text, dest, named) {
  // The same receipt is used until the server confirms, so a retry can't post twice.
  const what = JSON.stringify([dest, named, text]);
  if (st.d.pending?.what !== what) st.d.pending = { what, receipt: random() };
  const { receipt } = st.d.pending, lock = await sha(receipt);
  st.receipts[lock] = receipt; save();
  if (!fail(await act({ op: 'post', n: dest, named, text, receipt }), 'That could not be sent.')) return false;
  delete st.d.pending;
  if (dest === 0) askMine();
  return true;
}
const LS = lessons({ $, esc, btn, sure, put, results, n, act, fail, toast, note, share, save, draw, now: () => ({ st, v }) });
const A = {
  ...LS.actions, lead: i => ui.lead = i,
  dest: i => ui.dest = +i, named: i => ui.named = i === '1', tab: i => { ui.tab = i; ui.edit = 0; }, room: i => ui.room = +i, filter: i => { ui.filter = i; ui.rep = 0; },
  answer: async i => fail(await act({ op: 'answer', id: v.prompts.at(-1).id, n: +i })),
  write: async i => { const t = $('ans').value; if (!t.trim()) return $('ans').focus(); if (fail(await act({ op: 'answer', id: +i, text: t, named: $('sign')?.checked }))) { delete st.d.ans; delete st.d.sign; } },
  edit: i => { ui.edit = +i; delete st.d.edit; },
  saveedit: i => { const t = $('edit').value.trim(); if (!t) return toast('A note needs some text.'); st.notes.find(x => x.id === +i).text = t; ui.edit = 0; delete st.d.edit; },
  drop: i => { const k = st.notes.findIndex(x => x.id === +i), [x] = st.notes.splice(k, 1); toast('Note deleted.', () => { st.notes.splice(k, 0, x); save(); }); },
  vote: async i => fail(await act({ op: 'vote', id: +i })),
  lift: i => { const x = st.notes.find(x => x.id === +i); $('draft').value = st.d.draft = x.text; if (ui.dest < 0) ui.dest = v.groups.length ? 1 : 2; ui.copy = false; setTimeout(() => { $('compose').scrollIntoView({ block: 'center' }); $('draft').focus({ preventScroll: true }); }); },
  copyall: async () => { try { await navigator.clipboard.writeText(noteFile()); toast('Notes copied.'); } catch { toast('This browser blocked copying.'); } },
  download: () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([noteFile()], { type: 'text/plain' })); a.download = `Notes ${code}.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); },
  share: async i => fail(await act({ op: 'share', id: +i })), close: async i => fail(await act({ op: 'close', id: +i })),
  rep: i => { ui.rep = +i; delete st.d.rep; },
  sendrep: async i => { const t = $('rep').value; if (!t.trim()) return $('rep').focus(); if (fail(await act({ op: 'reply', id: +i, text: t }))) { ui.rep = 0; delete st.d.rep; } },
  preset: i => i === '-1' ? suggest() : fillAsk(PRE[i][1], PRE[i][2]),
  hostlink: async () => { try { await navigator.clipboard.writeText(`${location.origin}/#host.${code}.${st.token}`); toast('Copied. Anyone with this link can run the session, so keep it private.'); } catch { toast('This browser blocked copying.'); } },
  open: i => enter(i),
  forgetone: i => { localStorage.removeItem(PREFIX + i); home(); },
  sure: async id => {
    if (ui.confirm !== id) { ui.confirm = id; setTimeout(() => { if (ui.confirm === id) { ui.confirm = ''; draw(); } }, 4000); return; }
    ui.confirm = '';
    const [what, i] = id.split('-');
    if (what === 'withdraw') {
      const p = [...v.posts, ...st.direct].find(p => p.id === +i);
      if (p && fail(await act({ op: 'withdraw', id: p.id, receipt: st.receipts[p.lock] }))) { delete st.receipts[p.lock]; st.direct = st.direct.filter(x => x !== p); toast('Withdrawn for everyone.'); }
    }
    if (what === 'remove') fail(await act({ op: 'remove', id: +i }));
    if (what === 'dellesson') await LS.remove(i);
    if (what === 'end') fail(await act({ op: 'end' }));
    if (what === 'delete') { ws?.readyState === 1 ? ws.send(JSON.stringify({ op: 'delete' })) : toast(ERR.offline); }
    if (what === 'forget') { localStorage.removeItem(PREFIX + code); st = null; home(); }
    if (what === 'leave') {
      for (const p of [...v.posts, ...st.direct].filter(p => p.lock in st.receipts))
        if (!fail(await act({ op: 'withdraw', id: p.id, receipt: st.receipts[p.lock] }))) return;
      if (!fail(await act({ op: 'leave' }))) return;
      if (st) { st.receipts = {}; st.direct = []; st.token = ''; over(); status('You have left. Your own notes are still on this device.'); }
    }
  }
};
document.addEventListener('click', async e => {
  const c = e.target.closest('[data-close]'); if (c) return c.closest('dialog').close();
  const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
  const { a, id } = b.dataset;
  if (a !== 'sure') ui.confirm = '';
  const wait = A[a](id);
  if (wait?.then) { b.disabled = true; await wait; b.disabled = false; }
  if (!st) return;
  save(); draw(true);
  if (a === 'edit' && ui.edit) $('edit').focus();
  if (a === 'rep' && ui.rep) $('rep').focus();
});
document.addEventListener('input', e => {
  const t = e.target; if (!st) return;
  if (t.id === 'find') { ui.find = t.value; return draw(); }
  if (t.id === 'copy') ui.copy = t.checked;
  else if (t.id === 'sign') st.d.sign = t.checked;
  else if (['draft', 'ans', 'edit', 'rep', 'q', 'o', 'think'].includes(t.id)) st.d[t.id] = t.value;
  save();
});
// Another tab on the same session may add a note or a receipt.
addEventListener('storage', e => { if (st && e.key === PREFIX + code && e.newValue) { const x = JSON.parse(e.newValue); st = { ...x, d: st.d }; draw(); } });

$('next').onclick = async () => { fail(await act({ op: 'stage', n: v.stage + 1 })); };
$('compose').onsubmit = async e => {
  e.preventDefault();
  const t = $('draft').value; if (!t.trim()) return $('draft').focus();
  const { dest, named, copy } = ui;
  if (dest < 0) { note(t); ui.tab = 'notes'; ui.find = ''; toast('Saved on this device.'); }
  else {
    $('send').disabled = true;
    const ok = await share(t, dest, named);
    $('send').disabled = false;
    if (!ok) return;
    if (copy) note(t);
    ui.tab = 'shared'; ui.room = -1; toast(named ? 'Sent with your name.' : 'Sent anonymously.');
  }
  $('draft').value = ''; delete st.d.draft; ui.copy = true; save(); draw(true);
};
$('ask').onsubmit = async e => {
  e.preventDefault();
  const o = $('o').value.split('\n').map(x => x.trim()).filter(Boolean);
  if (!$('q').value.trim()) return $('q').focus();
  if (o.length === 1 || o.length > 8) return toast('Give two to eight choices, or none.');
  if (o.some(x => x.length > 100)) return toast('Keep each choice under 100 characters.');
  if (fail(await act({ op: 'ask', text: $('q').value, list: o }))) { fillAsk('', ''); save(); draw(true); $('l-live').scrollIntoView({ block: 'center' }); }
};

// ---- Joining, starting and coming back ------------------------------------
const clean = s => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
function home(prefill = '') {
  disconnect(); st = null; v = null; gone = false; status(''); document.body.dataset.screen = 'home';
  $('join').hidden = true; $('find-session').hidden = false; $('find-error').textContent = ''; $('code').value = prefill;
  history.replaceState(null, '', '/');
  const rows = Object.keys(localStorage).filter(k => k.startsWith(PREFIX)).map(k => [k.slice(PREFIX.length), load(k.slice(PREFIX.length))]).filter(r => r[1]).sort((a, b) => b[1].at - a[1].at);
  $('mine-row').hidden = !rows.length;
  $('mine').innerHTML = rows.map(([c, s]) => `<li><div><b>${esc(s.title)}</b><br><small>${c}, ${s.role === 'lead' ? 'you run this' : n(s.notes.length, 'note')}</small></div>${btn('open', c, 'Open')}</li>`).join('');
}
function enter(c, first) {
  code = c; st = fresh(first ?? load(c)); v = null; gone = false; seenRev = -1; wait = 500; LS.reset();
  if (first) save();
  ui = { ...ui, dest: -1, named: false, tab: 'notes', find: '', edit: 0, rep: 0, lead: 'live' };
  history.replaceState(null, '', '/#' + c);
  $('draft').value = st.d.draft ?? ''; $('q').value = st.d.q ?? ''; $('o').value = st.d.o ?? '';
  draw(true); scrollTo(0, 0);
  if (st.token) connect(); else { gone = true; status('You have left. Your own notes are still on this device.'); draw(true); }
}
async function find(c) {
  $('code').value = c; $('find-error').textContent = '';
  if (load(c)?.token) return enter(c);
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(c)) return $('find-error').textContent = 'Codes have six letters and numbers.';
  const i = await api('s/' + c);
  if (i.error) return $('find-error').textContent = why(i.error, 'That did not work. Try again.');
  if (i.ended) return $('find-error').textContent = 'This session has ended.';
  code = c; keep = i.keep_days; $('find-session').hidden = true; $('join').hidden = false; $('join-error').textContent = '';
  $('join-title').textContent = i.title;
  $('group-row').hidden = !i.groups.length; $('group').required = i.groups.length > 0;
  $('group').innerHTML = '<option value="">Choose one</option>' + i.groups.map((g, k) => `<option value="${k}">${esc(g)}</option>`).join('');
  $('join-keep').textContent = `What you share is deleted after ${n(i.keep_days, 'day')} at the latest. Your private notes stay on this device.`;
  $('name').focus();
}
$('find-session').onsubmit = e => { e.preventDefault(); find(clean($('code').value)); };
$('join').onsubmit = async e => {
  e.preventDefault();
  const r = await api(`s/${code}/join`, { name: $('name').value, group: +$('group').value });
  if (r.error) return $('join-error').textContent = r.error === 'refused' ? 'That name is taken, or the session is full. Try another name.' : why(r.error, 'That did not work. Try again.');
  enter(code, { ...(load(code) ?? {}), role: 'part', keep, token: r.token, title: $('join-title').textContent });
};
$('create').onsubmit = async e => {
  e.preventDefault(); $('create-error').textContent = '';
  const groups = $('groups').value.split('\n').map(x => x.trim()).filter(Boolean);
  if (groups.length === 1 || groups.length > 8) return $('create-error').textContent = 'Give two to eight groups, or none.';
  const r = await api('sessions', { key: $('key').value, title: $('title').value, groups });
  if (r.error) return $('create-error').textContent = why(r.error, 'Check the title and groups, then try again.');
  $('key').value = ''; enter(r.code, { role: 'lead', keep: r.keep_days, token: r.host, title: $('title').value });
};
$('show-join').onclick = () => {
  const q = qrcode(0, 'M'); q.addData(`${location.origin}/#${code}`); q.make();
  $('qr').innerHTML = q.createSvgTag({ cellSize: 8, margin: 24, scalable: true, title: 'QR code to join', alt: 'QR code to join' });
  $('j-url').textContent = location.host; $('j-code').textContent = code; $('joinscreen').showModal();
};
$('help').onclick = () => {
  $('g-keep').textContent = `Everything shared is deleted ${n(st.keep ?? 30, 'day')} after the session starts, or as soon as the instructor deletes it. You can leave earlier and remove what you shared. Answers you already gave stay, without your name.`;
  $('guide').showModal();
};
$('matrix').innerHTML = [['Only me', 1, 0, 0, 0], ['Instructor', 1, 0, 1, 0], ['My group', 1, 1, 0, 0], ['Everyone', 1, 1, 1, 1]].map(r => `<tr><th>${r[0]}</th>${r.slice(1).map(x => `<td class="${x ? 'y' : 'n'}">${x ? 'Yes' : 'No'}</td>`).join('')}</tr>`).join('');

function route() {
  const h = decodeURIComponent(location.hash.slice(1)), m = h.match(/^host\.([A-Z2-9]{6})\.([0-9a-f]{48})$/);
  if (m) return enter(m[1], { ...(load(m[1])?.role === 'lead' ? load(m[1]) : {}), role: 'lead', token: m[2] });
  const c = clean(h);
  if (load(c)) return enter(c);
  home(c); if (c) find(c);
}
addEventListener('hashchange', route);
route();
