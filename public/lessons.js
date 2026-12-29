// Lessons on the page: reading and quizzes for participants, and the
// instructor's view of results with an editor for the material.
const FIRST_STAGE = 1; // Lessons open at the Learn step.
const mark = t => t.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

export function lessons({ $, esc, btn, sure, put, results: bars, n, act, fail, toast, note, share, save, draw, now }) {
  let course = null, results = null, edit = null, reading = '';
  const list = () => course?.lessons ?? [];
  const at = id => list().findIndex(l => l.id === id);
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');

  /** Blank lines separate paragraphs, "- " starts a list item and **stars** make bold. */
  const text = t => t.split(/\n\s*\n/).map(p => {
    const lines = p.split('\n');
    return lines.every(x => x.startsWith('- ')) ? `<ul class="dots">${lines.map(x => `<li>${mark(esc(x.slice(2)))}</li>`).join('')}</ul>`
      : `<p>${lines.map(x => mark(esc(x))).join('<br>')}</p>`;
  }).join('');

  // ---- Participant ---------------------------------------------------------
  const answered = q => q.right !== undefined;
  const isDone = l => l.quiz.length ? l.quiz.every(answered) : !!now().st.read?.[l.id];
  function quiz(q, i) {
    const mine = now().st.quiz?.[q.id];
    if (!answered(q)) return `<div class="quiz"><p><b>${i + 1}. ${esc(q.q)}</b></p><div class="opts">${q.options.map((o, k) => btn('quiz', q.id + '-' + k, esc(o))).join('')}</div></div>`;
    return `<div class="quiz"><p><b>${i + 1}. ${esc(q.q)}</b></p>${mine === undefined ? '' : `<p role="status"><b>${mine === q.right ? 'Correct.' : 'Not quite.'}</b></p>`}<ul class="marked">${q.options.map((o, k) =>
      `<li class="${k === q.right ? 'right' : ''}">${esc(o)}${k === q.right ? ' <b>Right answer</b>' : k === mine ? ' <b>Your answer</b>' : ''}</li>`).join('')}</ul>${q.why ? `<p>${esc(q.why)}</p>` : ''}</div>`;
  }
  function drawPart(force) {
    const { st, v } = now(), all = list(), box = $('p-lessons');
    box.hidden = !v || !all.length;
    if (box.hidden) return;
    if (v.stage < FIRST_STAGE) return put('p-lessons', `<h3>Lessons</h3><p>${n(all.length, 'short lesson')} will open when the instructor moves to Learn.</p>`, force);
    const i = at(st.lesson), l = all[i];
    if (!l) return put('p-lessons', `<h3>Lessons</h3><p>${all.filter(isDone).length} of ${all.length} done</p><div class="opts">${all.map((x, k) => btn('lesson', x.id, `${k + 1}. ${esc(x.title)}${isDone(x) ? ' <small>Done</small>' : ''}`)).join('')}</div>`, force);
    put('p-lessons', `<div class="row">${btn('lesson', '', 'All lessons', 'quiet')}<small>Lesson ${i + 1} of ${all.length}</small></div><h2>${esc(l.title)}</h2><div class="prose">${text(l.body)}</div>`
      + (l.quiz.length ? `<h3>Quick quiz</h3>${l.quiz.map(quiz).join('')}<small>The instructor sees totals for the class, not who chose what.</small>` : '')
      + (l.ask ? `<h3>For your business</h3><label for="think">${esc(l.ask)}</label><textarea id="think" rows="3" maxlength="400">${esc(st.d.think ?? '')}</textarea><div class="row">${btn('thinksave', l.id, 'Save to my notes', 'go')}${v.ended ? '' : btn('thinksend', l.id, 'Send to instructor')}</div><small>Saving keeps it on this device. Sending is anonymous.</small>` : '')
      + `<div class="row">${i ? btn('lesson', all[i - 1].id, 'Previous') : ''}${i < all.length - 1 ? btn('lesson', all[i + 1].id, 'Next lesson', isDone(l) ? 'go' : '') : btn('lesson', '', 'Finish')}</div>`, force);
  }

  // ---- Instructor ------------------------------------------------------------
  const field = (path, value, label, rows, max, hint = '') => `<div><label class="f" for="e-${path}">${label}</label>${rows
    ? `<textarea id="e-${path}" data-f="${path}" rows="${rows}" maxlength="${max}">${esc(value)}</textarea>`
    : `<input type="text" id="e-${path}" data-f="${path}" maxlength="${max}" value="${esc(value)}">`}${hint ? `<small>${hint}</small>` : ''}</div>`;
  function form() {
    const l = edit.lesson;
    return `<h3>${edit.isNew ? 'New lesson' : 'Edit lesson'}</h3>${field('title', l.title, 'Title', 0, 120)}`
      + field('body', l.body, 'Lesson', 12, 6000, 'Leave a blank line between paragraphs. Start a line with “- ” for a list. Put **stars** around words to make them bold.')
      + l.quiz.map((q, i) => `<fieldset class="stack"><legend>Quiz question ${i + 1}</legend>${field(`q${i}-q`, q.q, 'Question', 2, 300)}
        <div class="stack tight"><p class="f">Choices. Select the right one.</p>${q.options.map((o, k) => `<div class="choice"><input type="radio" name="right${i}" data-f="q${i}-right-${k}" aria-label="Choice ${k + 1} is right" ${q.right === k ? 'checked' : ''}><input type="text" data-f="q${i}-o-${k}" aria-label="Choice ${k + 1}" maxlength="200" value="${esc(o)}"></div>`).join('')}</div>
        ${field(`q${i}-why`, q.why, 'Explain the answer', 2, 500)}<div class="row">${btn('delquestion', i, 'Remove question', 'quiet')}</div></fieldset>`).join('')
      + (l.quiz.length < 10 ? `<div class="row">${btn('addquestion', 0, 'Add a quiz question')}</div>` : '')
      + field('ask', l.ask, 'Question to think about', 2, 190)
      + `<label class="c"><input type="checkbox" data-f="keep" ${edit.keep ? 'checked' : ''}>Use this in future sessions too</label><div class="row">${btn('savelesson', 0, 'Save lesson', 'go')}${btn('canceledit', 0, 'Cancel', 'quiet')}</div>`;
  }
  function drawLead(force) {
    if (!course) return put('l-lessons', '<p>Loading lessons…</p>', force);
    if (edit) return put('l-lessons', form(), force);
    const i = at(reading), l = list()[i];
    if (!l) return put('l-lessons', `<h3>Lessons</h3><p>Participants see these from the Learn step.</p><ul>${list().map((x, k) => `<li><b>${k + 1}. ${esc(x.title)}</b><small>${n(x.quiz.length, 'quiz question')}, ${n(results?.finished[x.id] ?? 0, 'person', 'people')} finished</small><div class="row">${btn('readlesson', x.id, 'Open')}${btn('editlesson', x.id, 'Edit')}${k ? btn('uplesson', x.id, 'Move up', 'quiet') : ''}${sure('dellesson-' + x.id, 'Delete', 'Tap again to delete', 'quiet')}</div></li>`).join('')}</ul><div class="row">${btn('editlesson', '', 'Add a lesson', 'go')}</div>`, force);
    put('l-lessons', `<div class="row">${btn('readlesson', '', 'All lessons', 'quiet')}<small>Lesson ${i + 1} of ${list().length}</small></div><h2>${esc(l.title)}</h2><div class="prose">${text(l.body)}</div>`
      + l.quiz.map((q, k) => { const r = results?.quiz[q.id] ?? { count: 0 };
        return `<div class="quiz"><p><b>${k + 1}. ${esc(q.q)}</b></p>${r.tally ? bars({ shown: true, options: q.options.map((o, j) => j === q.right ? o + ' (right answer)' : o), tally: r.tally, count: r.count })
          : `<ul class="marked">${q.options.map((o, j) => `<li class="${j === q.right ? 'right' : ''}">${esc(o)}${j === q.right ? ' <b>Right answer</b>' : ''}</li>`).join('')}</ul><small>${n(r.count, 'answer')} so far. Results open after 3.</small>`}${q.why ? `<p>${esc(q.why)}</p>` : ''}</div>`; }).join('')
      + (l.ask ? `<h3>Question to think about</h3><p>${esc(l.ask)}</p>` : '') + `<div class="row">${btn('editlesson', l.id, 'Edit this lesson', 'go')}</div>`, force);
  }
  async function send(lessons, base = course.version, keep = true) {
    const r = await act({ op: 'course', base, lessons, keep });
    return fail(r, r.error === 'stale' ? 'The lessons were changed on another device. Cancel, then edit again.' : 'That could not be saved.');
  }
  document.addEventListener('input', e => {
    const f = e.target.dataset.f; if (!f || !edit) return;
    const l = edit.lesson, m = f.match(/^q(\d+)-(q|why|o|right)(?:-(\d+))?$/);
    if (f === 'keep') edit.keep = e.target.checked;
    else if (!m) l[f] = e.target.value;
    else if (m[2] === 'o') l.quiz[m[1]].options[m[3]] = e.target.value;
    else if (m[2] === 'right') l.quiz[m[1]].right = +m[3];
    else l.quiz[m[1]][m[2]] = e.target.value;
  });
  const pad = q => ({ ...q, options: [...q.options, '', '', '', ''].slice(0, Math.max(4, q.options.length)) });
  const top = id => setTimeout(() => $(id).scrollIntoView({ block: 'start' }));

  const clear = () => { delete now().st.d.think; if ($('think')) $('think').value = ''; };

  const actions = {
    lesson: id => {
      const { st } = now();
      if (st.lesson && st.lesson !== id) (st.read ??= {})[st.lesson] = true;
      if (st.lesson !== id) { const kept = st.d.thinks ??= {}; kept[st.lesson || '-'] = st.d.think; st.d.think = kept[id || '-']; } // Each lesson keeps its own draft.
      st.lesson = id; top('p-lessons');
    },
    quiz: async x => {
      const { st } = now(), [id, k] = x.split('-'), r = await act({ op: 'quiz', id, n: +k });
      if (!fail(r)) return;
      (st.quiz ??= {})[id] = +k;
      const q = list().flatMap(l => l.quiz).find(q => q.id === id);
      if (q) Object.assign(q, { right: r.right, why: r.why });
    },
    thinksave: id => { const t = $('think').value.trim(); if (!t) return $('think').focus(); note(list()[at(id)].ask + '\n' + t); clear(); toast('Saved in your notes.'); },
    thinksend: async id => { const t = $('think').value.trim(); if (!t) return $('think').focus(); if (await share(list()[at(id)].ask + '\n' + t, 0, false)) { clear(); toast('Sent anonymously.'); } },
    readlesson: id => { reading = id; top('l-lessons'); },
    editlesson: id => {
      const l = list()[at(id)];
      edit = { isNew: !l, base: course.version, keep: true, lesson: l ? { ...structuredClone(l), quiz: l.quiz.map(q => pad(structuredClone(q))) } : { id: newId(), title: '', body: '', ask: '', quiz: [] } };
      top('l-lessons');
    },
    canceledit: () => { edit = null; top('l-lessons'); },
    addquestion: () => { edit.lesson.quiz.push(pad({ id: newId(), q: '', options: [], right: -1, why: '' })); },
    delquestion: i => { edit.lesson.quiz.splice(+i, 1); },
    savelesson: async () => {
      const l = structuredClone(edit.lesson);
      if (!l.title.trim() || !l.body.trim()) return toast('Add a title and the lesson text.');
      for (const [i, q] of l.quiz.entries()) {
        const right = q.options[q.right]?.trim(), kept = q.options.map((o, k) => [o.trim(), k]).filter(o => o[0]);
        if (!q.q.trim() || kept.length < 2) return toast(`Quiz question ${i + 1} needs a question and at least two choices.`);
        if (!right) return toast(`Select the right answer for quiz question ${i + 1}.`);
        q.right = kept.findIndex(o => o[1] === q.right); q.options = kept.map(o => o[0]);
      }
      const next = edit.isNew ? [...list(), l] : list().map(x => x.id === l.id ? l : x);
      if (await send(next, edit.base, edit.keep)) { edit = null; reading = l.id; toast('Lesson saved.'); top('l-lessons'); }
    },
    uplesson: async id => { const a = [...list()], i = at(id); a.splice(i - 1, 0, ...a.splice(i, 1)); await send(a); },
  };
  return {
    actions, drawPart, drawLead,
    reset() { course = results = edit = null; reading = ''; },
    /** Takes a message from the server. Returns whether it was about lessons. */
    take(m) {
      if (!m.course && !m.results) return false;
      if (m.results) results = m.results;
      if (m.course) {
        course = m.course;
        const { st, v } = now();
        // A question the instructor changed can be answered again.
        if (v?.who && st.quiz) for (const q of list().flatMap(l => l.quiz)) if (!answered(q)) delete st.quiz[q.id];
      }
      return true;
    },
    async remove(id) { if (await send(list().filter(l => l.id !== id))) toast('Lesson deleted.'); },
  };
}
