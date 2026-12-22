// Practice session: the four stages, built from the spaced-repetition queue.
//   comp  Understand  hear an English description and tap the right thing in the room / picture, or hear a sentence and type the missing word
//   rec   Recall      type the name of the highlighted object / picture, or fill a sentence gap (no multiple choice)
//   prod  Produce     write the English sentence for a Portuguese one (assisted) or your own sentence about a picture (immersion)
//   speak Speak       repeat a sentence out loud; scored by speech recognition when the device has it
// New words get a short introduction first; their first exercise comes a few items later.
// Mistakes come back at the end of the same session (automatic error review).
import { h, clear, fill, icon } from './ui.js';
import { t } from './i18n.js';
import { checkWord, checkSentence, scoreSpeech, pronunciationTips, cloze, normalize, knowCheck } from './scoring.js';
import { nextStage, nextContext, gradeAttempt, STAGES } from './srs.js';
import { speak, stopSpeaking, listen, stopListening, sttMode, canRecord, recordClip } from './speech.js';
import * as sound from './sound.js';

// "dryer sheet" -> "d _ _ _ _     _ _ _ _ _": first letter, one dash per letter, and a clear gap between words
// (the hint box keeps spaces as typed, so the gap does not collapse)
const mask = a => a.split(' ').map((wd, k) => wd.split('').map((c, i) => (k === 0 && i === 0) || c === '-' || c === "'" ? c : '_').join(' ')).join('     ');

const STAGE_KEY = { rec: 'stage_rec', comp: 'stage_comp', prod: 'stage_prod', speak: 'stage_speak' };
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// The person's sentence with the differences marked: extra or wrong words struck out, missing or right words in bold.
// A form that looks right but is not the word: say what it means and ask for another try.
function relatedMsg(r, imm) {
  if (imm) return r.kind === 'g' ? `Almost! "${r.form}" is more general. What's the full name?`
    : r.kind === 'b' ? `"${r.form}" is British English. What's the American word?` : `"${r.form}" is something else. Try again.`;
  return r.kind === 'g' ? `Quase! "${r.form}" = ${r.gloss}. É mais geral: qual é o nome completo?`
    : r.kind === 'b' ? `"${r.form}" = ${r.gloss}. Aqui o inglês é americano: qual é a palavra?`
    : `"${r.form}" = ${r.gloss}. Não é bem isso, tente de novo.`;
}
export function diffView(ops) {
  const out = [];
  for (const o of ops) {
    if (out.length) out.push(' ');
    if (o.op === 'eq') out.push(out.length ? o.a : o.a.charAt(0).toUpperCase() + o.a.slice(1));
    else if (o.op === 'sub') out.push(h('s', null, o.a), ' ', h('b', null, o.m));
    else if (o.op === 'ins') out.push(h('s', { class: o.moved ? 'mv' : null }, o.a));
    else out.push(h('b', { class: o.moved ? 'mv' : null }, o.m));
  }
  return out;
}

export class Practice {
  // ctx: { store, words, wordsById, objW, imm(), showPt(), engine, roomId, thumbs(room, ids), tutor, commit(r), logError(c), onExit(sum), onCompact(bool) }
  constructor(host, ctx) {
    this.host = host; this.ctx = ctx;
    this.items = []; this.i = 0; this.results = []; this.retried = new Set(); this.knew = [];
    this.pickHandler = null; this.cleanup = [];
  }
  get recs() { return this.ctx.store.s.words; }
  inRoom(w) { const e = this.ctx.engine; return !!(e && w.obj && this.ctx.roomId && e.obj(w.obj)); }
  // a picture of the object only helps for things a thumbnail can show; big surfaces (floor, wall, sky…)
  // have pic:false in the vocab and are only "nameable" inside their room, where you can tap them
  hasPic(w) { return !!w.obj && w.pic !== false; }
  // pic 'show': a bottle or a box told apart only by its label is shown while teaching, never asked from its picture
  nameable(w) { return !!(w.obj && this.ctx.objW[w.obj] === w.id) && ((this.hasPic(w) && w.pic !== 'show') || this.inRoom(w)); }

  start(words) {
    const out = [], delayed = [];
    const tick = () => { for (const d of delayed) d.n--; while (delayed.length && delayed[0].n <= 0) out.push(delayed.shift().item); };
    for (const w of words) {
      const r = this.recs[w.id];
      const isNew = !r || (!r.ok && !r.bad);
      if (isNew) { out.push({ w, kind: 'intro' }); tick(); delayed.push({ n: 2, item: { w, stage: STAGES[0], first: true } }); }
      else { out.push({ w, stage: nextStage(r) }); tick(); }
    }
    for (const d of delayed) out.push(d.item);
    this.run(out);
  }
  run(items) {
    this.items = items; this.i = 0; this.results = []; this.retried.clear(); this.knew = []; this.xp0 = this.ctx.store.s.profile.xp;
    this.prefetch(items);
    this.show();
  }
  // Pictures for the whole session at once, in session order: one room build per room instead of one per word.
  prefetch(items) {
    const byRoom = new Map();
    for (const { w } of items) if (w?.obj && this.hasPic(w) && !this.inRoom(w)) {
      if (!byRoom.has(w.room)) byRoom.set(w.room, new Set());
      byRoom.get(w.room).add(w.obj);
    }
    for (const [room, ids] of byRoom) this.ctx.thumbs?.(room, [...ids])?.catch?.(() => {});
  }

  destroy() {
    this.flush();
    this.pickHandler = null; stopListening(); stopSpeaking();
    this.cleanup.forEach(f => f()); this.cleanup = [];
    this.ctx.engine?.select(null);
    this.ctx.onCompact?.(false);
  }
  // Called by the room view when the person taps an object. Returns true when the exercise used the tap.
  handlePick(id) { return this.pickHandler ? (this.pickHandler(id), true) : false; }

  // ---------- frame ----------
  frame(stage, body, actions, { compact = false, chip: chipKind = null } = {}) {
    this.pickHandler = null; stopListening();
    this.ctx.engine?.select(null);
    this.ctx.onCompact?.(compact);
    const total = this.items.length;
    const chip = stage ? h('span', { class: `chip st-${stage}` }, t(STAGE_KEY[stage]))
      : chipKind === 'know' ? h('span', { class: 'chip st-pre' }, this.ctx.imm() ? 'I know it' : 'Já sei') : h('span', { class: 'chip st-new' }, t('newWordsIntro'));
    const top = h('div', { class: 'ex-top' }, chip,
      h('span', { class: 'count' }, `${Math.min(this.i + 1, total)} ${t('ofTotal')} ${total}`),
      h('button', { class: 'icon-btn', 'aria-label': t('close'), onclick: () => this.exit() }, icon('close')));
    const bar = h('div', { class: 'bar' }, h('i', { style: { width: `${(this.i / Math.max(1, total)) * 100}%` } }));
    this.fb = h('div', { class: 'ex-fb', 'aria-live': 'polite' });
    this.frameNo = (this.frameNo || 0) + 1;
    // With an answer field, its buttons go right beside it (Check) and just above it (Hint, I don't know):
    // on a phone the keyboard covers everything under the field, so buttons at the bottom were out of reach.
    let foot = actions;
    const field = body.querySelector?.('.answer');
    if (field) {
      const list = [actions].flat(Infinity).filter(Boolean);
      const go = list.find(b => b.classList?.contains('primary'));
      const tools = list.filter(b => b !== go);
      const row = h('div', { class: 'answer-row' });
      field.replaceWith(row); row.append(field);
      if (go) { go.classList.add('go'); row.append(go); }
      if (tools.length) row.before(h('div', { class: 'answer-tools' }, tools));
      foot = [];
    }
    this.actions = h('div', { class: 'ex-actions' }, foot);
    fill(this.host, h('div', { class: 'ex' + (compact ? ' compact' : '') }, h('div', { class: 'ex-main' }, top, bar, h('div', { class: 'ex-body' }, body), this.fb), this.actions));
    this.t0 = performance.now();
  }
  setActions(...btns) {
    this.host.querySelectorAll('.answer-tools, .answer-row > .btn, .nudge').forEach(n => n.remove());
    fill(this.actions, ...btns.flat().filter(Boolean));
  }
  // Check with an empty field: say so where it can be seen (above the field, never under the keyboard).
  needAnswer(input, key) { this.nudge(input, t(key)); }
  nudge(input, text) {
    let n = this.host.querySelector('.nudge');
    if (!n) { n = h('p', { class: 'nudge', role: 'status' }); (input.closest('.answer-row') || input).before(n); }
    n.textContent = text;
    input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake');
    input.focus();
  }
  // The answer is shown: close the phone keyboard (it would hide the answer and this button) and bring the
  // answer and the Next button into view; below the field they can start out of sight.
  nextBtn() {
    const b = h('button', { class: 'btn primary', onclick: () => this.next() }, t('next'));
    const f = document.activeElement;
    if (f && /^(input|textarea)$/i.test(f.tagName) && this.host.contains(f)) f.blur();
    setTimeout(() => {
      if (!b.isConnected) return;
      b.focus({ preventScroll: true });
      const inSheet = !!this.host.closest('.sheet-practice') || this.host.classList.contains('sheet-practice');
      (inSheet ? this.fb : b).scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 60);
    return b;
  }
  audio(text, opts = {}) {
    return h('span', { class: 'audio' },
      h('button', { class: 'icon-btn', 'aria-label': t('listen'), onclick: () => speak(text, opts) }, icon('speaker')),
      h('button', { class: 'icon-btn', 'aria-label': t('slow'), onclick: () => speak(text, { ...opts, slow: true }) }, icon('slow'), h('span', { class: 'sr' }, t('slow'))));
  }
  pt(text) { return !this.ctx.imm() && text ? h('p', { class: 'pt' }, text) : null; }
  answerInput(ph = t('typeHere'), multi = false) {
    const a = { class: 'answer', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', lang: 'en', enterkeyhint: 'done', placeholder: ph, 'aria-label': ph };
    const el = multi ? h('textarea', { ...a, rows: 2 }) : h('input', { ...a, type: 'text' });
    el.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.keyCode === 13) && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.onEnter?.(); } });
    setTimeout(() => el.focus({ preventScroll: true }), 60);
    return el;
  }
  // named: the 3D viewer shows the word's name (only where the word is already on screen, like the introduction)
  async picture(w, cls = 'pic', onNone, { named = false } = {}) {
    const box = h('div', { class: cls + ' loading' });
    const none = () => { box.classList.remove('loading'); box.classList.add('none'); onNone?.(); };
    this.ctx.thumbs(w.room, [w.obj]).then(m => {
      if (!m?.[w.obj]) return none();
      box.classList.remove('loading');
      box.append(h('img', { src: m[w.obj], alt: '' }));
      // a tap opens the thing in 3D: it can be turned and zoomed without ever turning blurry
      if (this.ctx.view3d) {
        box.classList.add('zoomable'); box.setAttribute('role', 'button'); box.tabIndex = 0;
        box.setAttribute('aria-label', t('zoomPic'));
        box.append(h('span', { class: 'zoom-badge', 'aria-hidden': 'true' }, icon('zoom')));
        const open = () => this.ctx.view3d(w, { named });
        box.addEventListener('click', open);
        box.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
      }
    }).catch(none);
    return box;
  }
  exampleIndex(w) {
    const r = this.recs[w.id]; const n = w.ex.length;
    let ci = nextContext(r, n);
    for (let k = 0; k < n; k++) { const j = (ci + k) % n; if (cloze(w.ex[j][0], w)) return j; }
    return ci;
  }
  wordLine(w, { big = false } = {}) {
    return h('div', { class: 'wordline' + (big ? ' big' : '') },
      h('b', { lang: 'en' }, w.en), h('span', { class: 'ipa' }, `/${w.ipa}/`), this.audio(w.en),
      !this.ctx.imm() ? h('span', { class: 'ptw' }, w.pt) : null);
  }

  // ---------- flow ----------
  show() {
    this.onEnter = null;
    const it = this.items[this.i];
    if (!it) return this.summary();
    if (it.kind === 'know') return this.know(it);
    if (it.kind === 'intro') return this.ctx.pretest?.() && !it.asked ? this.know(it) : this.intro(it);
    const w = it.w, inRoom = this.inRoom(w), r = this.recs[w.id];
    switch (it.stage) {
      case 'rec': return this.nameable(w) ? this.recName(it, inRoom) : this.recCloze(it);
      case 'comp': return this.nameable(w) && ((r?.reps || 0) + this.i) % 2 === 0 ? (inRoom ? this.compTap(it) : this.compPics(it)) : this.compCloze(it);
      case 'prod': return this.prod(it);
      default: return this.speakEx(it);
    }
  }
  next() { this.flush(); stopSpeaking(); this.i++; this.show(); }
  exit() { this.flush(); const s = this.sum(); this.destroy(); this.ctx.onExit?.(s); }
  sum() { const ok = this.results.filter(r => r.grade > 1).length; return { total: this.results.length, ok, xp: this.ctx.store.s.profile.xp - this.xp0, missed: [...new Set(this.results.filter(r => r.grade === 1).map(r => r.w))] }; }

  // An answer that can still be re-graded (the "my sentence is right too" button) is kept here and
  // recorded when the person moves on or leaves.
  flush() { const p = this.pending; if (!p) return; this.pending = null; this.record(p.it, p.grade, p.extra, true); }
  record(it, grade, extra = {}, quiet = false) {
    const ms = Math.round(performance.now() - this.t0);
    const res = { w: it.w, stage: it.stage, grade, ms, ...extra };
    this.results.push(res);
    this.ctx.commit({ word: it.w, stage: it.stage, grade, ms, hints: extra.hints || 0, confusedWith: extra.confusedWith || null, ctxIndex: extra.ctxIndex, first: !!it.first, unverified: !!extra.unverified });
    if (!quiet) sound.one(grade > 1 ? 'success' : 'error');
    // automatic error review: a missed item comes back once at the end of this session
    if (grade === 1 && !this.retried.has(it.w.id)) { this.retried.add(it.w.id); this.items.push({ w: it.w, stage: it.stage === 'comp' ? 'comp' : 'rec', retry: true }); }
  }

  // ---------- intro ----------
  intro(it, note = null) {
    const w = it.w, imm = this.ctx.imm();
    let vis = null;
    if (this.inRoom(w)) { this.ctx.engine.focusOn(w.obj); setTimeout(() => this.ctx.engine?.select(w.obj), 400); }
    else if (this.hasPic(w)) vis = this.picture(w, 'pic small', null, { named: true });
    // the first example that has the word as it is (some first examples are only a scene: "The toast popped up.")
    const ex = w.ex.find(e => cloze(e[0], w)) || w.ex[0];
    const body = h('div', { class: 'intro' },
      note,
      vis ? h('div', { class: 'pic-slot' }) : null,
      this.wordLine(w, { big: true }),
      h('p', { class: 'def', lang: 'en' }, w.def),
      h('div', { class: 'sent' }, h('p', { lang: 'en' }, ex[0], ' ', this.audio(ex[0])), this.pt(ex[1])),
      w.note ? h('p', { class: 'note' }, imm ? w.note[1] : w.note[0]) : null);
    if (vis) vis.then(v => body.querySelector('.pic-slot')?.replaceWith(v));
    this.frame(null, body, [h('button', { class: 'btn primary', onclick: () => { this.ctx.commitIntro?.(w); this.next(); } }, imm ? 'Got it' : 'Entendi')]);
    speak(w.en);
  }

  // ---------- "Já sei" test ----------
  // The Portuguese word (in immersion, the English definition) and the picture, or the thing shown in the
  // room: type the English, no hints. Passing marks the word as already known (ctx.markKnown): it leaves daily
  // practice and comes back once, weeks later, to be said out loud. Failing costs nothing.
  // Before a new word is introduced (kind 'intro') it is offered as a choice: "I know it" or "show me".
  know(it) {
    const w = it.w, imm = this.ctx.imm(), first = it.kind === 'intro';
    const L = (pt, en) => (imm ? en : pt);
    let tries = 0;
    const input = this.answerInput(L('Escreva em inglês', 'Type it in English'));
    const inRoom = this.inRoom(w);
    // a picture whose label spells the name (pic 'show') would give the answer away
    const showPic = !inRoom && this.hasPic(w) && w.pic !== 'show';
    const body = h('div', { class: 'know' },
      h('p', { class: 'q' }, first ? L('Palavra nova. Você já sabe como se diz em inglês?', 'New word. Do you already know it in English?') : L('Como se diz em inglês?', 'How do you say it in English?')),
      showPic ? h('div', { class: 'pic-slot' }) : null,
      h('p', { class: 'know-cue', lang: imm ? 'en' : 'pt' }, imm ? w.def : w.pt),
      h('p', { class: 'muted small' }, L('Acertando sem ajuda, ela fica marcada como "Já sabia" e não entra no treino.', 'Get it right with no help and it is marked "Already knew" and left out of practice.')),
      input);
    if (showPic) this.picture(w, 'pic small').then(v => body.querySelector('.pic-slot')?.replaceWith(v));
    if (inRoom) { this.ctx.engine.focusOn(w.obj); setTimeout(() => this.ctx.engine?.select(w.obj), 450); }
    const notYet = (typed, other) => {
      this.onEnter = null;
      this.knew.push({ w, ok: false });
      if (first) {
        it.asked = true;
        const note = typed ? h('p', { class: 'know-note' }, L(`Você escreveu "${typed}"`, `You wrote "${typed}"`),
          other ? (imm ? ` (that is ${other.en})` : ` (isso é ${other.pt})`) : '', L('. Esta ainda é nova: veja e ouça.', '. This one is still new: look and listen.')) : null;
        return this.intro(it, note);
      }
      fill(this.fb, h('p', { class: 'verdict bad' }, L('Ainda não: continua no treino.', 'Not yet: it stays in practice.')),
        other ? h('p', { class: 'confusion' }, h('b', { lang: 'en' }, other.en), imm ? ` (${other.def})` : ` = ${other.pt}`) : null,
        this.wordLine(w), w.note ? h('p', { class: 'note' }, imm ? w.note[1] : w.note[0]) : null);
      this.host.querySelector('.answer')?.setAttribute('disabled', '');
      this.setActions(this.nextBtn());
      speak(w.en);
    };
    const check = () => {
      const r = knowCheck(input.value, w, this.ctx.words);
      if (r.result === 'empty') return this.needAnswer(input, 'typeFirst');
      if (r.result === 'almost' && !tries) {
        tries++;
        return this.nudge(input, L('Quase! Confira a grafia e tente mais uma vez.', 'Almost! Check the spelling and try once more.'));
      }
      if (r.result === 'related' && !tries) { tries++; return this.nudge(input, relatedMsg(r.related, imm)); }
      if (r.result !== 'pass') return notYet(input.value.trim(), r.confusedWith ? this.ctx.wordsById[r.confusedWith] : null);
      this.onEnter = null;
      this.ctx.markKnown?.(w);
      this.knew.push({ w, ok: true });
      // its first exercise, a few items later in this round, is no longer needed
      if (first) this.items = this.items.filter((x, k) => k <= this.i || x.w?.id !== w.id);
      sound.one('success');
      fill(this.fb, h('p', { class: 'verdict ok' }, L('Certo! Marcada como "Já sabia" ✓', 'Right! Marked "Already knew" ✓')),
        this.wordLine(w),
        r.alt ? h('p', { class: 'note' }, imm ? `Also right. The most common word is "${w.en}".` : `Também está certo. A palavra mais comum é "${w.en}".`) : null,
        h('p', { class: 'muted small' }, L('Ela volta uma vez, daqui a uns 30 dias, para você falar em voz alta.', 'It comes back once, in about 30 days, for you to say it out loud.')));
      this.host.querySelector('.answer')?.setAttribute('disabled', '');
      this.setActions(this.nextBtn());
      speak(w.en);
    };
    this.onEnter = check;
    this.frame(null, body, [
      h('button', { class: first ? 'btn' : 'btn ghost', onclick: () => notYet('', null) }, first ? L('Não sei · mostrar', "I don't know · show me") : t('dontKnow')),
      h('button', { class: 'btn primary', onclick: check }, t('check'))], { chip: first ? null : 'know' });
  }

  // ---------- recognize ----------
  recName(it, inRoom) {
    const w = it.w; let hints = 0;
    const input = this.answerInput();
    const hintBox = h('p', { class: 'hintbox' });
    const body = h('div', null, h('p', { class: 'q' }, t('q_rec')), inRoom ? null : h('div', { class: 'pic-slot' }), hintBox, input);
    let fno = 0;
    if (inRoom) { this.ctx.engine.focusOn(w.obj); }
    else this.picture(w, 'pic', () => { if (this.frameNo === fno && !this.fb.childElementCount) this.recCloze(it); })
      .then(v => body.querySelector('.pic-slot')?.replaceWith(v));
    // A picture made of simple shapes can be hard to place, so the first hint says what the thing is
    // (in Portuguese, or in English in full immersion); the second gives the letters; the third says the word.
    const meaning = this.ctx.imm() ? w.def : w.pt;
    const hint = () => {
      hints++;
      if (hints === 1) hintBox.textContent = meaning;
      else if (hints === 2) hintBox.textContent = meaning + '\n' + mask(w.en);
      else speak(w.en);
    };
    const check = () => this.checkTyped(it, input.value, { hints, onEmpty: () => this.needAnswer(input, 'typeFirst') });
    this.onEnter = check;
    this.frame('rec', body, [
      h('button', { class: 'btn ghost', onclick: hint }, icon('hint'), t('hint')),
      h('button', { class: 'btn ghost', onclick: () => this.checkTyped(it, '', { hints, giveUp: true }) }, t('dontKnow')),
      h('button', { class: 'btn primary', onclick: check }, t('check'))]);
    fno = this.frameNo;
    if (inRoom) setTimeout(() => this.ctx.engine?.select(w.obj), 450);
  }
  recCloze(it) {
    const w = it.w; let hints = 0;
    const ci = this.exampleIndex(w);
    const [en, ptS] = w.ex[ci];
    const cz = cloze(en, w);
    const input = this.answerInput();
    const hintBox = h('p', { class: 'hintbox' });
    const sentence = cz ? h('p', { class: 'cloze', lang: 'en' }, cz.before, h('span', { class: 'gap' }, '_____'), cz.after) : h('p', { class: 'cloze', lang: 'en' }, w.def);
    const body = h('div', null, h('p', { class: 'q' }, t('q_rec_cloze')), sentence, this.ctx.imm() ? h('p', { class: 'def' }, w.def) : this.pt(ptS), hintBox, input);
    if (this.inRoom(w)) { this.ctx.engine.focusOn(w.obj); setTimeout(() => this.ctx.engine?.select(w.obj), 450); }
    const hint = () => {
      hints++;
      const target = cz ? cz.answer : w.en;
      if (hints === 1) hintBox.textContent = mask(target);
      else if (hints === 2) hintBox.textContent += '   ·   ' + (this.ctx.imm() ? w.def : w.pt);
      else speak(target);
    };
    const check = () => this.checkTyped(it, input.value, { hints, alsoOk: cz?.answer, ctxIndex: ci, onEmpty: () => this.needAnswer(input, 'typeFirst') });
    this.onEnter = check;
    this.frame('rec', body, [
      h('button', { class: 'btn ghost', onclick: hint }, icon('hint'), t('hint')),
      h('button', { class: 'btn ghost', onclick: () => this.checkTyped(it, '', { hints, giveUp: true, ctxIndex: ci }) }, t('dontKnow')),
      h('button', { class: 'btn primary', onclick: check }, t('check'))]);
  }
  checkTyped(it, value, { hints = 0, alsoOk = null, giveUp = false, ctxIndex, onEmpty, listening = false }) {
    const w = it.w;
    let res = giveUp ? { ok: false } : checkWord(value, w, this.ctx.words);
    if (!giveUp && res.empty) { onEmpty && onEmpty(); return; }
    if (!res.ok && alsoOk && normalize(value) === normalize(alsoOk)) res = { ok: true, exact: true };
    // "lamp" for "floor lamp", "toast" for "bread": explained once, then one more try worth "almost" at best
    const input = this.host.querySelector('.answer');
    if (res.related && this.relFrame !== this.frameNo && input) {
      this.relFrame = this.frameNo;
      return this.nudge(input, relatedMsg(res.related, this.ctx.imm()));
    }
    const retried = this.relFrame === this.frameNo;
    this.onEnter = null;
    const ms = performance.now() - this.t0;
    const grade = gradeAttempt({ correct: res.ok, hints, typo: !!res.typo, partial: retried, ms, stage: it.stage, length: w.en.length });
    const other = res.confusedWith ? this.ctx.wordsById[res.confusedWith] : null;
    this.record(it, grade, { hints, confusedWith: res.confusedWith, ctxIndex });
    const imm = this.ctx.imm();
    fill(this.fb, 
      h('p', { class: 'verdict ' + (res.ok ? 'ok' : 'bad') },
        res.ok ? (res.typo ? t('almost') : t('correct')) : other ? t('confused') : t('wrong')),
      other ? h('p', { class: 'confusion' }, h('b', { lang: 'en' }, other.en), imm ? ` (${other.def})` : ` = ${other.pt}`) : null,
      res.related ? h('p', { class: 'confusion' }, h('b', { lang: 'en' }, res.related.form), imm ? '' : ` = ${res.related.gloss}`) : null,
      this.wordLine(w),
      ctxIndex != null ? h('p', { class: 'sent', lang: 'en' }, w.ex[ctxIndex][0], ' ', this.audio(w.ex[ctxIndex][0])) : null,
      res.ok && res.alt ? h('p', { class: 'note' }, imm ? `Also right. The most common word is "${w.en}".` : `Também está certo. A palavra mais comum é "${w.en}".`) : null,
      w.note && !res.ok ? h('p', { class: 'note' }, imm ? w.note[1] : w.note[0]) : null);
    this.host.querySelector('.answer')?.setAttribute('disabled', '');
    this.setActions(this.nextBtn());
    if (!listening) speak(w.en);
  }

  // ---------- understand ----------
  describe(w) {
    const d = w.def.replace(/\.$/, '');
    if (/^(a|an|the)\b/i.test(d)) return `${this.i % 2 ? 'Show me' : 'Find'} ${d}.`;
    if (/^(you|it)\b/i.test(d)) return `Find this: ${d}.`;
    if (/^one of\b/i.test(d)) return `Find ${d}.`;
    return `Find the ${d}.`;
  }
  compTap(it) {
    const w = it.w; let hints = 0, tries = 0;
    const phrase = this.describe(w);
    const textBox = h('p', { class: 'hintbox', lang: 'en' });
    const body = h('div', null, h('p', { class: 'q' }, t('q_comp_tap')), h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => speak(phrase) }, icon('speaker'), t('replay')),
      h('button', { class: 'btn', onclick: () => speak(phrase, { slow: true }) }, icon('slow'), t('slow'))), textBox);
    const reveal = (grade) => {
      this.pickHandler = null;
      this.record(it, grade, { hints });
      this.ctx.onCompact?.(false);
      this.ctx.engine.focusOn(w.obj); setTimeout(() => this.ctx.engine?.select(w.obj), 450);
      fill(this.fb, h('p', { class: 'verdict ' + (grade > 1 ? 'ok' : 'bad') }, grade > 1 ? t('correct') : t('wrong')),
        h('p', { lang: 'en', class: 'sent' }, phrase), this.wordLine(w));
      this.setActions(this.nextBtn());
      speak(w.en);
    };
    this.frame('comp', body, [
      h('button', { class: 'btn ghost', onclick: () => { hints++; textBox.textContent = phrase; } }, icon('hint'), t('hint')),
      h('button', { class: 'btn ghost', onclick: () => reveal(1) }, t('dontKnow'))], { compact: true });
    this.pickHandler = id => {
      const o = this.ctx.engine.obj(id);
      if (!o) return;
      if (o.w === w.id || id === w.obj) { const ms = performance.now() - this.t0; return reveal(gradeAttempt({ correct: true, hints: hints + tries, ms, stage: 'comp', length: phrase.length / 4 })); }
      tries++;
      const ow = this.ctx.wordsById[o.w];
      this.ctx.engine.select(id);
      fill(this.fb, h('p', { class: 'verdict bad' }, `${t('wrongObject')} `, h('b', { lang: 'en' }, ow ? ow.en : o.w), '. ', tries < 2 ? (this.ctx.imm() ? 'Try again.' : 'Tente de novo.') : ''));
      if (ow) speak(`That's the ${ow.en}.`);
      if (tries >= 2) setTimeout(() => reveal(1), 900);
    };
    setTimeout(() => speak(phrase), 300);
  }
  compPics(it) {
    const w = it.w; let hints = 0;
    const phrase = this.describe(w);
    const pool = shuffle(this.ctx.words.filter(x => x.room === w.room && this.nameable(x) && this.hasPic(x) && x.obj !== w.obj && x.id !== w.id)).slice(0, 3);
    const opts = shuffle([w, ...pool]);
    const grid = h('div', { class: 'pics' });
    const textBox = h('p', { class: 'hintbox', lang: 'en' });
    let done = false;
    const choose = (x, btn) => {
      if (done) return; done = true;
      const ms = performance.now() - this.t0;
      const ok = x.id === w.id;
      const grade = gradeAttempt({ correct: ok, hints, ms, stage: 'comp', length: phrase.length / 4 });
      this.record(it, grade, { hints, confusedWith: ok ? null : x.id });
      grid.querySelectorAll('button').forEach(b => b.classList.add(b.dataset.id === w.id ? 'right' : b === btn ? 'wrongpick' : 'dim'));
      fill(this.fb, h('p', { class: 'verdict ' + (ok ? 'ok' : 'bad') }, ok ? t('correct') : t('wrong')), h('p', { class: 'sent', lang: 'en' }, phrase), this.wordLine(w),
        ok ? null : h('p', { class: 'confusion' }, `${t('wrongObject')} `, h('b', { lang: 'en' }, x.en)));
      this.setActions(this.nextBtn());
      speak(w.en);
    };
    for (const x of opts) {
      const b = h('button', { class: 'pic-opt loading', dataset: { id: x.id }, 'aria-label': 'picture', onclick: () => choose(x, b) });
      grid.append(b);
    }
    const fno = this.frameNo + 1;   // the frame drawn just below
    const fallback = () => { if (this.frameNo === fno && !done) this.compCloze(it); };
    this.ctx.thumbs(w.room, opts.map(x => x.obj)).then(m => {
      grid.querySelectorAll('button').forEach((b, i) => {
        b.classList.remove('loading');
        const src = m?.[opts[i].obj];
        if (src) b.append(h('img', { src, alt: '' })); else if (opts[i] !== w) b.remove();
      });
      if (!m?.[w.obj] || grid.children.length < 2) fallback();
    }).catch(fallback);
    const body = h('div', null, h('p', { class: 'q' }, t('q_comp_tap')), h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => speak(phrase) }, icon('speaker'), t('replay')),
      h('button', { class: 'btn', onclick: () => speak(phrase, { slow: true }) }, icon('slow'), t('slow'))), textBox, grid);
    this.frame('comp', body, [
      h('button', { class: 'btn ghost', onclick: () => { hints++; textBox.textContent = phrase; } }, icon('hint'), t('hint'))]);
    setTimeout(() => speak(phrase), 300);
  }
  compCloze(it) {
    const w = it.w; let hints = 0;
    const ci = this.exampleIndex(w);
    const [en] = w.ex[ci];
    const cz = cloze(en, w);
    const input = this.answerInput();
    const shown = h('p', { class: 'cloze', lang: 'en' }, cz ? [cz.before, h('span', { class: 'gap' }, '_____'), cz.after] : '_____');
    const hintBox = h('p', { class: 'hintbox' });
    const body = h('div', null, h('p', { class: 'q' }, t('q_comp_cloze')), h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => speak(en, { speaker: 1 }) }, icon('speaker'), t('replay')),
      h('button', { class: 'btn', onclick: () => speak(en, { slow: true, speaker: 1 }) }, icon('slow'), t('slow'))), shown, hintBox, input);
    const check = () => this.checkTyped(it, input.value, { hints, alsoOk: cz?.answer, ctxIndex: ci, onEmpty: () => this.needAnswer(input, 'typeFirst') });
    this.onEnter = check;
    this.frame('comp', body, [
      h('button', { class: 'btn ghost', onclick: () => { hints++; const a = cz ? cz.answer : w.en; hintBox.textContent = mask(a); } }, icon('hint'), t('hint')),
      h('button', { class: 'btn ghost', onclick: () => this.checkTyped(it, '', { hints, giveUp: true, ctxIndex: ci }) }, t('dontKnow')),
      h('button', { class: 'btn primary', onclick: check }, t('check'))]);
    // a different voice from the word audio: listening to "different people"
    setTimeout(() => speak(en, { speaker: 1 }), 300);
  }

  // ---------- produce ----------
  prod(it) {
    const w = it.w, imm = this.ctx.imm(); let hints = 0;
    const ci = this.exampleIndex(w);
    const [en, ptS] = w.ex[ci];
    const input = this.answerInput(t('typeHere'), true);
    const hintBox = h('p', { class: 'hintbox', lang: 'en' });
    let vis = null;
    if (imm) {
      if (this.inRoom(w)) { this.ctx.engine.focusOn(w.obj); setTimeout(() => this.ctx.engine?.select(w.obj), 450); }
      else if (this.hasPic(w)) vis = h('div', { class: 'pic-slot' });
    }
    const body = h('div', null,
      h('p', { class: 'q' }, imm ? t('q_prod_imm') : t('q_prod')),
      vis,
      imm ? h('p', { class: 'target' }, h('b', { lang: 'en' }, w.en), ' · ', h('span', { class: 'def' }, w.def))
        : h('p', { class: 'prompt-pt' }, ptS),
      hintBox, input);
    if (vis) this.picture(w).then(v => vis.replaceWith(v));
    const models = imm ? w.ex.map(e => e[0]) : [en];
    const check = () => {
      const val = input.value.trim();
      if (!val) { this.needAnswer(input, 'typeFirstProd'); return; }
      this.onEnter = null;
      const r = checkSentence(val, w, models, { free: imm });
      const ms = performance.now() - this.t0;
      let grade;
      if (r.verdict === 'exact') grade = gradeAttempt({ correct: true, hints, ms, stage: 'prod', length: en.length / 5 });
      else if (r.verdict === 'close' || r.verdict === 'own') grade = 2;
      else grade = 1;
      this.pending = { it, grade, extra: { hints, ctxIndex: ci } };
      sound.one(grade > 1 ? 'success' : 'error');
      const vkey = r.verdict === 'wrong' ? { order: 'v_order', repeat: 'v_repeat', 'missing-word': 'v_missing', short: 'v_short' }[r.reason] || 'v_wrong' : 'v_' + r.verdict;
      const model = r.model || en;
      const verdict = h('p', { class: 'verdict ' + (grade > 1 ? 'ok' : 'bad') }, t(vkey), r.reason === 'missing-word' ? h('b', { lang: 'en' }, ' ' + w.en) : null);
      const marks = (r.ops || []).filter(o => o.op !== 'eq').length;
      const showDiff = r.ops && marks && (r.verdict === 'close' || (r.verdict === 'wrong' && ['many', 'missing-word'].includes(r.reason) && marks <= 5));
      fill(this.fb,
        verdict,
        showDiff ? h('p', { class: 'model diff' }, h('span', { class: 'lbl' }, t('yourSentence')), h('span', { lang: 'en' }, diffView(r.ops))) : null,
        h('p', { class: 'model' }, h('span', { class: 'lbl' }, t('model')), h('span', { lang: 'en' }, model), ' ', this.audio(model)),
        !imm ? h('p', { class: 'pt' }, ptS) : null);
      input.setAttribute('disabled', '');
      const acts = [this.nextBtn()];
      if (this.ctx.tutor?.provider()) acts.unshift(h('button', { class: 'btn', onclick: e => this.askTutor(e.currentTarget, w, imm ? w.def : ptS, val) }, icon('chat'), t('askTutor')));
      // A right sentence in other words: the person says so; it counts as "almost" (never full marks)
      // and is saved so it can be added as an accepted answer.
      if (r.verdict === 'close' || (r.verdict === 'wrong' && !['repeat', 'short'].includes(r.reason))) {
        acts.unshift(h('button', { class: 'btn ghost claim', onclick: e => {
          e.currentTarget.remove();
          if (this.pending && this.pending.it === it && this.pending.grade < 2) this.pending.grade = 2;
          this.ctx.store?.change?.(s => { s.claims = [...(s.claims || []), { t: Date.now(), id: w.id, model, you: val, v: r.verdict }].slice(-40); });
          verdict.className = 'verdict ok';
          this.fb.append(h('p', { class: 'muted small' }, t(r.reason === 'missing-word' ? 'claimDoneWord' : 'claimDone'), r.reason === 'missing-word' ? h('b', { lang: 'en' }, ' ' + w.en) : null));
        } }, t('claimRight')));
      }
      this.setActions(...acts);
      speak(model);
    };
    this.onEnter = check;
    this.frame('prod', body, [
      h('button', { class: 'btn ghost', onclick: () => { hints++; hintBox.textContent = en.split(' ').slice(0, Math.min(3 * hints, 99)).join(' ') + ' …'; } }, icon('hint'), t('hint')),
      h('button', { class: 'btn primary', onclick: check }, t('check'))]);
  }
  async askTutor(btn, w, prompt, answer) {
    btn.disabled = true;
    const box = h('div', { class: 'tutor-note' }, h('p', { class: 'muted' }, '…'));
    this.fb.append(box);
    try {
      const { data } = await this.ctx.tutor.turn([{ role: 'user', text: `Target word: "${w.en}". Prompt (${this.ctx.imm() ? 'English meaning' : 'Portuguese'}): "${prompt}". Learner's sentence: "${answer}"` }], '', { mode: 'check' });
      fill(box, h('p', { lang: 'en' }, data.reply));
      if (data.correction) {
        box.append(h('p', { class: 'model' }, h('span', { class: 'lbl' }, t('correction')), h('span', { lang: 'en' }, data.correction.better), ' ', this.audio(data.correction.better)),
          h('p', { class: 'muted' }, this.ctx.imm() ? data.correction.why_en : data.correction.why_pt));
        this.ctx.logError(data.correction);
      }
    } catch (e) {
      fill(box, h('p', { class: 'muted' }, this.ctx.tutorError(e)));
      btn.disabled = false;
    }
  }

  // ---------- speak ----------
  speakEx(it) {
    const w = it.w, imm = this.ctx.imm();
    const ci = this.exampleIndex(w);
    const [en, ptS] = w.ex[ci];
    let attempts = 0, last = null, clipUrl = null;
    const live = h('p', { class: 'live', lang: 'en' });
    const sentence = h('p', { class: 'say', lang: 'en' }, ...highlight(en, w));
    const result = h('div', { class: 'speech-result' });
    const mode = sttMode();
    // keyboard dictation: the app gets only text, never the voice, so it checks the words and says so;
    // the attempt counts as practice (grade 2 at most) and stays out of the speaking score
    const kb = mode === 'keyboard';
    const micBtn = h('button', { class: 'mic', 'aria-label': t('tapMic') }, icon('mic'), h('span', null, t('tapMic')));
    const kbInput = mode === 'keyboard' ? this.answerInput(t('typeHere')) : null;
    const extras = h('div', { class: 'row wrap' });
    if (canRecord()) {
      const rb = h('button', { class: 'btn', onclick: async () => {
        rb.disabled = true; rb.lastChild.textContent = t('listening');
        try {
          await speak(en);
          clipUrl = await recordClip(Math.min(8000, 1800 + en.length * 90));
          const a = new Audio(clipUrl); a.play().catch(() => {});
          pm.hidden = false;
        } catch (e) { /* microphone refused */ }
        rb.disabled = false; rb.lastChild.textContent = t('record');
      } }, icon('record'), h('span', null, t('record')));
      const pm = h('button', { class: 'btn', hidden: true, onclick: () => { speak(en).then(() => clipUrl && new Audio(clipUrl).play().catch(() => {})); } }, icon('repeat'), t('playMine'));
      extras.append(rb, pm);
    }
    const body = h('div', null, h('p', { class: 'q' }, t('q_speak')), sentence, this.pt(ptS),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => speak(en) }, icon('speaker'), t('listen')),
        h('button', { class: 'btn', onclick: () => speak(en, { slow: true }) }, icon('slow'), t('slow'))),
      kb ? [h('p', { class: 'kb-note' }, t('kbSpeakNote')), kbInput] : [micBtn, live],
      result, extras);
    const finish = () => {
      const grade = !last ? 1 : last.verdict === 'great' ? (attempts > 1 || kb ? 2 : 3) : last.verdict === 'good' ? 2 : 1;
      this.record(it, grade, { ctxIndex: ci, speech: last, unverified: kb });
      this.next();
    };
    const show = (res) => {
      const sc = scoreSpeech(en, res, w);
      if (sc.verdict === 'none') { fill(result, h('p', { class: 'verdict bad' }, t('sp_none'))); return; }
      attempts++; last = sc;
      const tips = pronunciationTips(sc.missed.length ? sc.missed : [], imm ? 'en' : 'pt', 2);
      const bad = sc.verdict === 'retry' || sc.verdict === 'missing';
      const vText = sc.verdict === 'missing' ? (imm ? `The word "${sc.missingWord}" is missing. Try again.` : `Faltou a palavra "${sc.missingWord}". Tente de novo.`) : null;
      const words = h('p', { class: 'words' }, ...sc.words.map(x => h('span', { class: x.ok ? 'w ok' : 'w miss', lang: 'en' }, x.w)));
      if (kb) fill(result,
        h('p', { class: 'verdict ' + (bad ? 'bad' : 'ok') }, vText || t('kb_' + sc.verdict)),
        words,
        h('p', { class: 'muted small' }, `${t('kbReceived')}: `, h('i', { lang: 'en' }, sc.heard || '—')),
        h('div', { class: 'metrics' }, metric(t('wordsRight'), sc.intelligibility + '%', sc.intelligibility)),
        h('p', { class: 'kb-note' }, t('kbNotHeard')));
      else fill(result,
        h('p', { class: 'verdict ' + (bad ? 'bad' : 'ok') }, vText || t('sp_' + sc.verdict)),
        words,
        h('p', { class: 'muted small' }, `${t('heard')}: `, h('i', { lang: 'en' }, sc.heard || '—')),
        h('div', { class: 'metrics' },
          metric(t('intelligibility'), sc.intelligibility + '%', sc.intelligibility),
          metric(t('clarity'), sc.clarity != null ? sc.clarity + '%' : t('notMeasured'), sc.clarity),
          metric(t('pace'), sc.pace ? `${t('pace_' + sc.pace.label)} · ${sc.pace.wps} w/s` : t('notMeasured'), null),
          metric(t('intonation'), t('notMeasured'), null)),
        h('p', { class: 'muted small' }, t('intonationNote')),
        ...tips.map(x => h('p', { class: 'tip' }, h('b', { lang: 'en' }, x.word), ' — ', x.tip)));
      this.setActions(
        sc.verdict !== 'great' && attempts < 3 ? h('button', { class: 'btn ghost', onclick: () => { clear(result); if (kbInput) kbAgain(); } }, icon('repeat'), t('replay')) : null,
        h('button', { class: 'btn primary', onclick: finish }, t('next')));
    };
    micBtn.onclick = () => {
      if (micBtn.classList.contains('on')) { stopListening(); return; }
      stopSpeaking();
      live.textContent = '';
      micBtn.classList.add('on'); micBtn.lastChild.textContent = t('listening');
      // started straight from the tap: some engines only allow the microphone from a direct gesture
      const p = listen({ maxMs: Math.min(12000, 4000 + en.length * 120), onPartial: txt => { live.textContent = txt; } });
      p.then(res => show(res))
        .catch(err => {
          if (err?.code === 'keyboard') { this.speakEx(it); return; }   // re-render with the keyboard-dictation fallback
          fill(result, h('p', { class: 'verdict bad' }, t('sp_none')));
        })
        .finally(() => { micBtn.classList.remove('on'); micBtn.lastChild.textContent = t('tapMic'); });
    };
    const kbCheck = () => { if (!kbInput.value.trim()) return this.needAnswer(kbInput, 'typeFirstSpeak'); show({ text: kbInput.value, confidence: null, durationMs: null, alternatives: [] }); };
    if (kbInput) this.onEnter = kbCheck;
    const acts = mode === 'keyboard'
      ? [h('button', { class: 'btn ghost', onclick: () => { this.record(it, 1, { ctxIndex: ci, self: true, unverified: true }); this.next(); } }, t('selfRetry')),
         h('button', { class: 'btn ghost', onclick: () => { this.record(it, 2, { ctxIndex: ci, self: true, unverified: true }); this.next(); } }, t('selfOk')),
         h('button', { class: 'btn primary', onclick: kbCheck }, t('check'))]
      : [h('button', { class: 'btn ghost', onclick: () => finish() }, t('next'))];
    // "Try again" after a keyboard answer: the answer shown took the Check button away, so put the
    // field's buttons back where they were (rating above it, Check beside it)
    const kbAgain = () => {
      this.setActions();
      const row = kbInput.closest('.answer-row');
      row.before(h('div', { class: 'answer-tools' }, acts[0], acts[1]));
      row.append(acts[2]);
      kbInput.value = ''; kbInput.focus();
    };
    this.frame('speak', body, acts);
    setTimeout(() => speak(en), 250);
  }

  // ---------- end ----------
  summary() {
    this.destroy();
    const s = this.sum();
    const imm = this.ctx.imm();
    const L = (pt, en) => (imm ? en : pt);
    const list = ws => h('ul', { class: 'missed' }, ws.map(w => h('li', null, h('b', { lang: 'en' }, w.en), ' ', this.audio(w.en), imm ? null : h('span', { class: 'ptw' }, w.pt))));
    const knew = this.knew.filter(k => k.ok).map(k => k.w);
    // a "Já sei" test on its own (Words tab): how many were marked, which stay in practice
    if (this.ctx.knowOnly) {
      const not = this.knew.filter(k => !k.ok).map(k => k.w);
      fill(this.host, h('div', { class: 'ex done' },
        h('div', { class: 'ex-top' }, h('span', { class: 'chip st-pre' }, L('Teste concluído', 'Test done')),
          h('button', { class: 'icon-btn', 'aria-label': t('close'), onclick: () => this.ctx.onExit?.(s) }, icon('close'))),
        h('div', { class: 'big-score' }, h('b', null, `${knew.length}/${this.knew.length}`), h('span', null, L('marcadas como "Já sabia"', 'marked "Already knew"'))),
        knew.length ? [h('p', { class: 'q' }, L('Já sabia (saem do treino; voltam uma vez em ~30 dias para falar):', 'Already knew (out of practice; back once in ~30 days to say them):')), list(knew)] : null,
        not.length ? [h('p', { class: 'q' }, L('Continuam no treino:', 'Stay in practice:')), list(not)] : null,
        h('div', { class: 'ex-actions' }, h('button', { class: 'btn primary', onclick: () => this.ctx.onExit?.(s) }, t('close')))));
      sound.one('fanfare');
      return;
    }
    // the app counts the finished round for today's plan and may offer the next step
    const nx = this.ctx.onDone?.(s);
    fill(this.host, h('div', { class: 'ex done' },
      h('div', { class: 'ex-top' }, h('span', { class: 'chip st-done' }, t('sessionDone')),
        h('button', { class: 'icon-btn', 'aria-label': t('close'), onclick: () => this.ctx.onExit?.(s) }, icon('close'))),
      h('div', { class: 'big-score' }, h('b', null, `${s.ok}/${s.total}`), h('span', null, `+${s.xp} XP`)),
      knew.length ? [h('p', { class: 'q' }, L('Você já sabia (saem do treino):', 'You already knew (out of practice):')), list(knew)] : null,
      s.missed.length ? [h('p', { class: 'q' }, imm ? 'Review these again soon:' : 'Revise estas de novo em breve:'), list(s.missed)] : null,
      h('div', { class: 'ex-actions' + (nx ? ' wrap' : '') },
        h('button', { class: 'btn ghost', onclick: () => this.ctx.onExit?.(s) }, t('close')),
        h('button', { class: 'btn ' + (nx ? '' : 'primary'), onclick: () => this.ctx.onAgain?.() }, t('again')),
        nx ? h('button', { class: 'btn primary next-step', onclick: () => { this.ctx.onExit?.(s); nx.go(); } }, nx.label) : null)));
    sound.one('fanfare');
  }
}

function metric(label, value, v) {
  return h('div', { class: 'metric' }, h('span', { class: 'lbl' }, label), h('b', null, value),
    v != null ? h('i', { class: 'meter' }, h('i', { style: { width: v + '%' } })) : null);
}
function highlight(sentence, w) {
  const c = cloze(sentence, w);
  if (!c) return [sentence];
  return [c.before, h('mark', null, c.answer), c.after];
}
export { STAGES };
