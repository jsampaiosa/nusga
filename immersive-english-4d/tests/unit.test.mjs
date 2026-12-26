// Unit tests: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as srs from '../js/srs.js';
import * as sc from '../js/scoring.js';
import { ROOMS, MISSIONS } from '../js/rooms.js';
import { DID, checkDid, pastRule, pickRound } from '../js/didsay.js';
import { describe, describeForms, thisIs } from '../js/phrases.js';

const vocab = JSON.parse(readFileSync(new URL('../data/vocab.json', import.meta.url)));
const DAY = 864e5;

test('vocabulary: 985 words, 13 places, 4 levels, complete fields', () => {
  assert.equal(vocab.length, 985);
  const rooms = new Set(vocab.map(w => w.room));
  assert.deepEqual([...rooms].sort(), ROOMS.map(r => r.id).sort());
  for (const lv of [1, 2, 3, 4]) assert.ok(vocab.some(w => w.lv === lv), 'level ' + lv);
  const ids = new Set();
  for (const w of vocab) {
    assert.ok(!ids.has(w.id), 'duplicate ' + w.id); ids.add(w.id);
    for (const k of ['en', 'pt', 'ipa', 'pos', 'def']) assert.ok(w[k], `${w.id} missing ${k}`);
    assert.ok(w.ex.length >= 2, `${w.id} needs 2+ examples`);
    assert.ok(w.col.length >= 1, `${w.id} needs collocations`);
    for (const [en, pt] of w.ex) { assert.ok(en && pt, w.id + ' example'); assert.match(en, /[.!?]$/, `${w.id}: "${en}" ends with punctuation`); }
  }
});

test('every room has 50+ tappable objects and every object has a word with a matching home object', () => {
  const objects = JSON.parse(readFileSync(new URL('../data/objects.json', import.meta.url)));
  const byId = Object.fromEntries(vocab.map(w => [w.id, w]));
  const allObj = new Set();
  for (const r of ROOMS) {
    const list = objects[r.id] || [];
    assert.ok(list.length >= 50, `${r.id}: ${list.length} objects`);
    for (const [oid, wid] of list) { assert.ok(byId[wid], `${oid} -> ${wid} has no vocab entry`); assert.ok(!allObj.has(oid), `${oid} is used by two objects`); allObj.add(oid); }
  }
  for (const w of vocab) if (w.obj) assert.ok(allObj.has(w.obj), `${w.id}: home object ${w.obj} not in any room`);
  // big surfaces never get a picture exercise
  for (const id of ['floor', 'wall', 'ceiling', 'sky']) assert.equal(byId[id].pic, false, id);
});

test('every word has at least one example where the word can be blanked (cloze)', () => {
  const missing = vocab.filter(w => !w.ex.some(([en]) => sc.cloze(en, w)));
  assert.deepEqual(missing.map(w => w.id), []);
});

test('checkWord: exact, alternative, article, typo, plural, confusion, wrong', () => {
  const fridge = vocab.find(w => w.id === 'refrigerator');
  assert.equal(sc.checkWord('refrigerator', fridge).ok, true);
  assert.equal(sc.checkWord('the fridge', fridge).ok, true);
  assert.equal(sc.checkWord('Refrigerator!', fridge).alt, 'refrigerator');
  const t = sc.checkWord('refrigirator', fridge);
  assert.equal(t.ok, true); assert.equal(t.typo, true);
  const oven = vocab.find(w => w.id === 'oven');
  const c = sc.checkWord('stove', oven, vocab);
  assert.equal(c.ok, false); assert.equal(c.confusedWith, 'stove');
  assert.equal(sc.checkWord('banana', oven, vocab).ok, false);
  assert.equal(sc.checkWord('', oven).empty, true);
  const egg = vocab.find(w => w.id === 'eggs');
  assert.equal(sc.checkWord('egg', egg).ok, true);
});

test('normalize handles contractions, punctuation and numbers', () => {
  assert.equal(sc.normalize("I'm going to bed!"), 'i am going to bed');
  assert.equal(sc.normalize('Don’t touch the stove.'), 'do not touch the stove');
  assert.equal(sc.normalize('Set it for 7'), 'set it for seven');
});

test('scoreSpeech: perfect, partial, alternatives, clarity and pace', () => {
  const p = sc.scoreSpeech('Put the milk in the fridge.', { text: 'put the milk in the fridge', confidence: 0.92, durationMs: 2300 });
  assert.equal(p.intelligibility, 100); assert.equal(p.clarity, 92); assert.equal(p.pace.label, 'natural'); assert.equal(p.verdict, 'great');
  const q = sc.scoreSpeech('Put the milk in the fridge.', { text: 'put the mill in the bridge', confidence: 0 });
  assert.ok(q.intelligibility < 85 && q.intelligibility >= 50, String(q.intelligibility));
  assert.equal(q.clarity, null);
  assert.ok(q.missed.includes('fridge'));
  const r = sc.scoreSpeech('sheets', { text: 'shits', alternatives: ['sheets'] });
  assert.equal(r.intelligibility, 100);
  assert.equal(sc.scoreSpeech('bowl', { text: '' }).verdict, 'none');
});

test('checkSentence: exact, close, own sentence (free mode only), missing word', () => {
  const w = vocab.find(x => x.id === 'refrigerator');
  const models = w.ex.map(e => e[0]);
  assert.equal(sc.checkSentence('Put the milk in the refrigerator', w, models).verdict, 'exact');
  assert.equal(sc.checkSentence('Please put the milk in the fridge', w, models).verdict, 'close');
  assert.equal(sc.checkSentence('My fridge is very old and noisy', w, models, { free: true }).verdict, 'own');
  assert.equal(sc.checkSentence('My fridge is very old and noisy', w, models).verdict, 'wrong');
  const r = sc.checkSentence('Put the milk on the table', w, models);
  assert.equal(r.verdict, 'wrong'); assert.equal(r.reason, 'missing-word');
});

test('checkSentence: word order, small mistakes and repetition (audit cases)', () => {
  const dinner = { en: 'dinner', alt: [] }, bed = { en: 'bed', alt: [] }, M = ['Dinner is on the table!'], B = ["I'm going to bed."];
  const v = (a, w, m, o) => { const r = sc.checkSentence(a, w, m, o); return r.verdict + (r.reason ? '/' + r.reason : ''); };
  assert.equal(v('table the on is dinner', dinner, M), 'wrong/order');
  assert.equal(v('Dinner is in the table', dinner, M), 'close');
  assert.equal(v('The dinner are on table', dinner, M), 'wrong/many');
  assert.equal(v('bed bed bed', bed, B), 'wrong/repeat');
  assert.equal(v('bed bed bed', bed, B, { free: true }), 'wrong/repeat');
  assert.equal(v('I go to the bed yesterday', bed, B), 'wrong/many');
  assert.equal(v('bed', bed, B), 'wrong/short');
  // contractions, with or without the apostrophe, and "dinner's" = "dinner is"
  assert.equal(v('I am going to bed', bed, B), 'exact');
  assert.equal(v('im going to bed', bed, B), 'exact');
  assert.equal(v("Dinner's on the table", dinner, M), 'exact');
  // one misspelling, a moved particle, the past tense of the right verb: almost
  assert.equal(v('Dinner is on the tabel', dinner, M), 'close');
  assert.equal(v('Can you turn down the TV?', { en: 'turn down', alt: [] }, ['Can you turn the TV down?']), 'close');
  assert.equal(v('We run out of coffee.', { en: 'run out of', alt: [] }, ['We ran out of coffee.']), 'close');
  // the marked-up answer: what to strike and what to add
  const ops = sc.checkSentence('Dinner is in the table', dinner, M).ops.filter(o => o.op !== 'eq');
  assert.deepEqual(ops.map(o => [o.op, o.a, o.m]), [['sub', 'in', 'on']]);
  // the shown answer keeps what was typed (fridge), even though it counts as the word
  const fr = vocab.find(x => x.id === 'refrigerator');
  assert.ok(sc.checkSentence('Please put the milk in the fridge', fr, fr.ex.map(e => e[0])).ops.some(o => o.op === 'eq' && o.a === 'fridge'));
});

test('checkSentence: every example sentence matches itself, with or without punctuation and capitals', () => {
  for (const w of vocab) for (const [en] of w.ex) {
    assert.equal(sc.checkSentence(en, w, [en]).verdict, 'exact', en);
    assert.equal(sc.checkSentence(en.toLowerCase().replace(/[.!?,]/g, ''), w, [en]).verdict, 'exact', en);
  }
});

test('pronunciation tips pick relevant rules', () => {
  const tips = sc.pronunciationTips(['three', 'spoon'], 'pt', 3);
  assert.ok(tips.some(t => t.word === 'three')); assert.ok(tips.some(t => t.word === 'spoon'));
});

test('SRS: grades from correctness, hints, typos and time', () => {
  assert.equal(srs.gradeAttempt({ correct: false }), 1);
  assert.equal(srs.gradeAttempt({ correct: true, hints: 1 }), 2);
  assert.equal(srs.gradeAttempt({ correct: true, typo: true }), 2);
  assert.equal(srs.gradeAttempt({ correct: true, ms: 60000, stage: 'rec' }), 2);
  assert.equal(srs.gradeAttempt({ correct: true, ms: 1000, stage: 'rec' }), 4);
  assert.equal(srs.gradeAttempt({ correct: true, ms: 4000, stage: 'rec' }), 3);
});

test('SRS: intervals grow on success, shrink on failure; difficult words come back sooner', () => {
  const now = Date.UTC(2026, 0, 1);
  let r = srs.newRecord(now);
  r = srs.review(r, { grade: 3, stage: 'rec' }, now);
  assert.equal(r.s, 1); assert.equal(r.due, now + DAY);
  const r2 = srs.review(r, { grade: 3, stage: 'rec' }, now + DAY);
  assert.ok(r2.s > 1.5, 'interval grows: ' + r2.s);
  const fail = srs.review(r2, { grade: 1, stage: 'rec' }, now + 3 * DAY);
  assert.ok(fail.due - (now + 3 * DAY) <= 10 * 60e3 + 1, 'failed word due within 10 min');
  assert.equal(fail.lapses, 1); assert.ok(fail.d > r2.d);
  // a hard word (many failures) grows its interval more slowly than an easy one
  let easy = srs.newRecord(now), hard = srs.newRecord(now);
  for (let i = 0; i < 4; i++) easy = srs.review(easy, { grade: 4 }, now + i * DAY);
  for (let i = 0; i < 4; i++) { hard = srs.review(hard, { grade: 1 }, now); hard = srs.review(hard, { grade: 2 }, now + i * DAY); }
  assert.ok(easy.s > hard.s * 3, `easy ${easy.s} vs hard ${hard.s}`);
  assert.ok(hard.d > easy.d);
  // input not mutated
  assert.equal(r.reps, 1);
});

test('SRS: confusions, latency, hints and skills are recorded', () => {
  const now = Date.now();
  let r = srs.review(srs.newRecord(now), { grade: 1, stage: 'rec', confusedWith: 'stove', ms: 5000 }, now);
  r = srs.review(r, { grade: 2, stage: 'comp', hints: 1, ms: 3000 }, now);
  assert.equal(r.conf.stove, 1); assert.equal(r.hints, 1); assert.ok(r.ms > 3000 && r.ms < 5000);
  assert.equal(r.sk.rec, 0); assert.equal(r.sk.comp, 12);
});

test('SRS: nextStage walks comp → rec → prod → speak (receptive before productive)', () => {
  const r = srs.newRecord();
  assert.equal(srs.nextStage(r), 'comp');
  r.sk.comp = 70; assert.equal(srs.nextStage(r), 'rec');
  r.sk.rec = 70; assert.equal(srs.nextStage(r), 'prod');
  r.sk.prod = 70; assert.equal(srs.nextStage(r), 'speak');
  r.sk.speak = 70; assert.ok(srs.STAGES.includes(srs.nextStage(r, () => 0.5)));
  // one clean success unlocks the next stage; weak skills are picked more often afterwards
  const q = srs.review(srs.newRecord(), { grade: 3, stage: 'comp' });
  assert.equal(srs.nextStage(q), 'rec');
  const all = { ...srs.newRecord(), sk: { rec: 90, comp: 90, prod: 90, speak: 25 } };
  const picks = Array.from({ length: 200 }, (_, i) => srs.nextStage(all, () => (i + 0.5) / 200));
  assert.ok(picks.filter(s => s === 'speak').length > 100);
});

test('SRS: queue puts overdue and difficult words first, limits new words, revisits known words', () => {
  const now = Date.UTC(2026, 5, 1);
  const words = vocab.filter(w => w.room === 'kitchen');
  const recs = {};
  recs.oven = { ...srs.newRecord(now), ok: 3, reps: 3, s: 5, d: 3, due: now - DAY };
  recs.stove = { ...srs.newRecord(now), ok: 3, bad: 3, reps: 1, s: 1, d: 9, due: now - DAY, conf: { oven: 2 } };
  recs.sink = { ...srs.newRecord(now), ok: 9, reps: 6, s: 40, d: 2, due: now + 20 * DAY, last: now - 10 * DAY, sk: { rec: 90, comp: 90, prod: 80, speak: 70 } };
  const q = srs.buildQueue(words, recs, { now, size: 10, newLimit: 4 });
  assert.equal(q[0].id, 'stove');
  assert.equal(q[1].id, 'oven');
  const newOnes = q.filter(w => !recs[w.id]);
  assert.equal(newOnes.length, 4);
  assert.ok(q.some(w => w.id === 'sink'), 'known word revisited');
  assert.equal(srs.status(recs.sink, now), 'known');
  assert.equal(srs.status(recs.oven, now), 'due');
  assert.equal(srs.status(undefined, now), 'new');
});

test('missions reference words-bearing rooms and have steps', () => {
  for (const r of ROOMS) {
    assert.ok(MISSIONS[r.id] && MISSIONS[r.id].length >= 2, 'missions for ' + r.id);
    for (const m of MISSIONS[r.id]) for (const s of m.steps) {
      assert.ok(s.say && s.pt && s.obj && s.act, `${m.id} step incomplete`);
      assert.ok(s.obj.split('_')[0].length <= 2, 'object id prefix');
    }
  }
});

test('daily plan: rooms in house order, one at a time', async () => {
  const plan = await import('../js/plan.js');
  const ids = ['a', 'b', 'c'];
  const words = [{ id: 'a1', room: 'a' }, { id: 'a2', room: 'a' }, { id: 'b1', room: 'b' }, { id: 'c1', room: 'c' }];
  const missions = { a: [{ id: 'am' }], b: [{ id: 'bm' }], c: [] };
  const info = { words, missions };
  const st = { words: {}, missions: {}, planRoom: null };

  // Fresh learner: first room in order, kept for the day.
  const d1 = {};
  assert.equal(plan.todayRoom(st, d1, ids, info), 'a');
  assert.equal(st.planRoom, 'a');
  st.words.a1 = { ok: 1 };
  assert.equal(plan.roomProgress(st, 'a', info).complete, false);
  assert.equal(plan.todayRoom(st, d1, ids, info), 'a', 'same day keeps the room');

  // Not complete yet (a2 never practised, mission not done): next day stays on a.
  assert.equal(plan.todayRoom(st, {}, ids, info), 'a');
  st.words.a2 = { bad: 1 }; // a wrong answer still counts as practised
  assert.equal(plan.todayRoom(st, {}, ids, info), 'a', 'mission still missing');
  st.missions.am = { done: 1 };
  const rp = plan.roomProgress(st, 'a', info);
  assert.deepEqual([rp.started, rp.words, rp.missionsDone, rp.missions, rp.complete], [2, 2, 1, 1, true]);

  // Complete: the next day moves on; a room the learner picked is kept until it is complete.
  assert.equal(plan.todayRoom(st, {}, ids, info), 'b');
  st.planRoom = 'c';
  assert.equal(plan.todayRoom(st, {}, ids, info), 'c', 'chosen room kept');
  // A room with no missions is complete once its words are started.
  st.words.c1 = { ok: 1 };
  assert.equal(plan.todayRoom(st, {}, ids, info), 'b', 'c complete, back to the first incomplete room');
  // Everything complete: falls back to the first room.
  st.words.b1 = { ok: 1 }; st.missions.bm = { done: 1 };
  assert.equal(plan.todayRoom(st, {}, ids, info), 'a');
});

test('daily plan: the four steps and when each one counts as done', async () => {
  const plan = await import('../js/plan.js');
  const day = {};
  let s = plan.steps(day, 'a', { unexplored: 30, canPractise: true, due: 4 });
  assert.deepEqual(s.list.map(x => x.id), plan.STEPS);
  assert.deepEqual(s.list.map(x => x.n0), [1, 2, 3, 4]);
  assert.equal(s.current.id, 'explore');
  assert.equal(s.list[0].n, plan.EXPLORE_GOAL);
  assert.ok(!s.allDone);

  const p = plan.dayPlan(day);
  p.ex.a = 5;
  s = plan.steps(day, 'a', { unexplored: 25, canPractise: true, due: 4 });
  assert.ok(s.list[0].done); assert.equal(s.current.id, 'practice');
  p.pr.a = 1; p.mi.a = 1;
  s = plan.steps(day, 'a', { unexplored: 25, canPractise: true, due: 4 });
  assert.equal(s.current.id, 'review');
  p.review = 1;
  s = plan.steps(day, 'a', { unexplored: 25, canPractise: true, due: 4 });
  assert.ok(s.allDone); assert.equal(s.current, null);

  // Counters are per room: another room starts from step 1, but review is shared.
  s = plan.steps(day, 'b', { unexplored: 30, canPractise: true, due: 4 });
  assert.equal(s.current.id, 'explore'); assert.ok(s.list[3].done);

  // Fewer than 5 things left: the goal shrinks to what is left; none left = done.
  s = plan.steps({}, 'a', { unexplored: 2, canPractise: true, due: 0 });
  assert.equal(s.list[0].n, 2);
  s = plan.steps({}, 'a', { unexplored: 0, canPractise: true, due: 0 });
  assert.ok(s.list[0].done); assert.equal(s.list[0].n, 0);

  // Nothing to practise / nothing due: those steps are done and flagged empty.
  s = plan.steps({}, 'a', { unexplored: 0, canPractise: false, due: 0 });
  assert.ok(s.list[1].done && s.list[1].empty);
  assert.ok(s.list[3].done && s.list[3].empty);
  assert.equal(s.current.id, 'mission');
});

test('"Já sei": the typed check from Portuguese', () => {
  const bed = vocab.find(w => w.id === 'bed'), pillow = vocab.find(w => w.id === 'pillow');
  assert.equal(sc.knowCheck('bed', bed, vocab).result, 'pass');
  assert.equal(sc.knowCheck('  The Bed ', bed, vocab).result, 'pass', 'article and case ignored');
  assert.equal(sc.knowCheck('beds', bed, vocab).result, 'pass', 'plural is fine');
  assert.equal(sc.knowCheck('bad', bed, vocab).result, 'fail', 'short word: no typo allowance');
  assert.equal(sc.knowCheck('pilow', pillow, vocab).result, 'almost', 'one letter off: one more try');
  assert.equal(sc.knowCheck('cushion', pillow, vocab).result, 'fail');
  assert.equal(sc.knowCheck('', bed, vocab).result, 'empty');
  const withAlt = vocab.find(w => (w.alt || []).length);
  assert.equal(sc.knowCheck(withAlt.alt[0], withAlt, vocab).result, 'pass', 'another accepted form');
});

test('related forms (item 2): not a right answer, explained, one more try', () => {
  const W = id => vocab.find(w => w.id === id);
  const bread = W('bread'), lamp = W('floor-lamp'), fan = W('ceiling-fan'), fridge = W('refrigerator');
  // the data: 145 related forms and 90 British ones, never also accepted, each with a kind and a meaning
  let n = 0, nb = 0;
  for (const w of vocab) for (const [f, k, g] of w.rel || []) {
    n++; if (k === 'b') nb++;
    assert.ok(['g', 'o', 'b'].includes(k) && g, `${w.id} ${f}`);
    assert.ok(!w.alt.some(a => a.toLowerCase() === f.toLowerCase()), `${w.id}: ${f} is both accepted and related`);
  }
  assert.equal(n, 235); assert.equal(nb, 90);
  // American English: a British form is explained and counts as almost at most in a sentence
  assert.equal(sc.checkWord('tap', W('faucet'), vocab).related?.kind, 'b');
  assert.equal(sc.checkWord('trousers', W('pants'), vocab).related?.kind, 'b');
  assert.equal(sc.checkWord('faucet', W('faucet'), vocab).ok, true);
  const tap = sc.checkSentence('Turn off the tap.', W('faucet'), ['Turn off the faucet.']);
  assert.equal(tap.verdict, 'close'); assert.deepEqual(tap.ops.filter(o => o.op !== 'eq').map(o => [o.op, o.a, o.m]), [['sub', 'tap', 'faucet']]);
  for (const w of vocab) for (const a of w.alt) assert.ok(!/(our|yre|ise)\b/.test(a) || !/colour|tyre|stabilis/.test(a), `${w.id}: British spelling ${a}`);
  // typed word: "toast" for bread is explained, not accepted and not a confusion
  const r = sc.checkWord('toast', bread, vocab);
  assert.equal(r.ok, false);
  assert.deepEqual(r.related, { form: 'toast', kind: 'o', gloss: 'torrada' });
  const l = sc.checkWord('the lamp', lamp, vocab);
  assert.equal(l.related?.kind, 'g', 'lamp for floor lamp is more general, not a confusion with lamp');
  assert.equal(l.confusedWith, undefined);
  assert.equal(sc.checkWord('lamps', lamp, vocab).related?.form, 'lamp', 'plural of the related form');
  assert.equal(sc.checkWord('floor lamps', lamp, vocab).ok, true);
  assert.equal(sc.checkWord('fridge', fridge, vocab).ok, true, 'real synonyms stay accepted');
  assert.equal(sc.checkWord('skate', W('skateboard'), vocab).related?.kind, 'o', 'false friend explained');
  assert.equal(sc.checkWord('pilow', W('pillow'), vocab).typo, true, 'typos still work');
  // "Já sei": one more try with the explanation
  assert.equal(sc.knowCheck('toast', bread, vocab).result, 'related');
  assert.equal(sc.knowCheck('bread', bread, vocab).result, 'pass');
  // sentences: a more general form is "almost" at best; something else does not count as the word
  const v = (a, w, m) => sc.checkSentence(a, w, [m]);
  assert.equal(v('Turn on the fan.', fan, 'Turn on the ceiling fan.').verdict, 'close');
  assert.equal(v('Turn on the ceiling fan.', fan, 'Turn on the ceiling fan.').verdict, 'exact');
  const t = v('Put the toast on the table.', bread, 'Put the bread on the table.');
  assert.equal(t.verdict, 'wrong'); assert.equal(t.reason, 'missing-word');
  // fill-in-the-blank: no gap on a form that no longer counts; "isn't rocket science" is now accepted
  assert.equal(sc.cloze('Take out the trash, please.', W('trash-can')), null);
  assert.equal(sc.cloze("Cooking rice isn't rocket science.", W('its-not-rocket-science'))?.answer, "isn't rocket science");
  // every word still has at least one example with a gap if it had one before
  for (const w of vocab) if ((w.rel || []).length) assert.ok(w.ex.some(e => sc.cloze(e[0], w)), w.id + ' has no gap left');
});

test('"Já sei": marked words leave practice, come back once to be spoken, and can be undone', () => {
  const now = Date.UTC(2026, 0, 1), DAYMS = 864e5;
  const words = vocab.filter(w => w.room === 'bedroom');
  const bed = words.find(w => w.id === 'bed');
  // a new word, marked
  const r = srs.markKnown(undefined, now);
  assert.equal(srs.status(r, now), 'pre');
  assert.equal(srs.status(r, now + 29 * DAYMS), 'pre');
  assert.equal(srs.status(r, now + 31 * DAYMS), 'due', 'back after ~30 days');
  assert.equal(srs.nextStage(r), 'speak', 'the check is the Speak stage');
  assert.ok(r.ok > 0, 'counts as practised (for the room in the daily plan)');
  // it is neither a new word nor an occasional "known" extra in practice
  const recs = { bed: r };
  const q = srs.buildQueue(words, recs, { now: now + DAYMS, size: 15, newLimit: 6, room: 'bedroom' });
  assert.ok(!q.includes(bed));
  const q2 = srs.buildQueue(words, recs, { now: now + 31 * DAYMS, size: 15, newLimit: 6, room: 'bedroom' });
  assert.equal(q2[0], bed, 'due again: first in the queue');
  // summary: its own bucket, out of the skill averages
  const sum = srs.summarize(words, recs, now);
  assert.equal(sum.pre, 1); assert.equal(sum.known, 0); assert.equal(sum.skills.rec, 0);
  // the check: right keeps the label and pushes it months away; wrong sends it back to practice
  const okR = srs.review(r, { grade: 3, stage: 'speak' }, now + 31 * DAYMS);
  assert.equal(srs.status(okR, now + 32 * DAYMS), 'pre');
  assert.ok(okR.due - (now + 31 * DAYMS) > 60 * DAYMS);
  assert.equal(okR.prev, undefined, 'nothing to undo after a real review');
  const badR = srs.review(r, { grade: 1, stage: 'speak' }, now + 31 * DAYMS);
  assert.equal(badR.pre, undefined);
  assert.notEqual(srs.status(badR, now + 32 * DAYMS), 'pre');
  // undo: a new word again (newer `last`, so it wins a cloud merge), or the record from before the test
  const u = srs.unmarkKnown(r, now + 5);
  assert.equal(srs.status(u, now + 5), 'new'); assert.equal(u.last, now + 5);
  const learning = srs.review(undefined, { grade: 3, stage: 'rec' }, now);
  const m = srs.markKnown(learning, now + 10);
  assert.ok(m.sk.rec >= 80 && m.sk.speak < srs.UNLOCK);
  const back = srs.unmarkKnown(m, now + 20);
  assert.deepEqual(back.sk, learning.sk); assert.equal(back.ok, learning.ok); assert.equal(back.last, now + 20); assert.equal(back.pre, undefined);
});

test('speaking: only what the app heard counts in the speaking score (item 3)', () => {
  const now = Date.UTC(2026, 0, 1);
  // keyboard dictation: the word still moves on (stage progress), but the speaking score does not change
  let kb = srs.newRecord(now);
  kb = srs.review(kb, { grade: 2, stage: 'speak', unverified: true }, now);
  assert.equal(kb.sk.speak, 12); assert.equal(kb.sv || 0, 0); assert.equal(kb.su, 1);
  kb = srs.review(kb, { grade: 1, stage: 'speak', unverified: true }, now);
  assert.equal(kb.sv || 0, 0); assert.equal(kb.su, 2);
  // microphone: both change
  let mic = srs.review(srs.newRecord(now), { grade: 3, stage: 'speak' }, now);
  assert.equal(mic.sk.speak, 24); assert.equal(mic.sv, 24); assert.equal(mic.su || 0, 0);
  mic = srs.review(mic, { grade: 1, stage: 'speak' }, now);
  assert.equal(mic.sv, 4);
  // other stages never touch the speaking score
  const rec = srs.review(srs.newRecord(now), { grade: 3, stage: 'rec', unverified: true }, now);
  assert.equal(rec.sv, undefined); assert.equal(rec.su, undefined);
  // Progress: the Speak average uses sv, and the unverified attempts are counted apart
  const words = [{ id: 'a' }, { id: 'b' }];
  const sum = srs.summarize(words, { a: kb, b: mic }, now);
  assert.equal(sum.skills.speak, 2); assert.equal(sum.unverified, 2);
  // a record from before this change (sk.speak but no sv) shows 0 in the speaking score
  const old = srs.review(srs.newRecord(now), { grade: 3, stage: 'rec' }, now); old.sk.speak = 50;
  assert.equal(srs.summarize([{ id: 'o' }], { o: old }, now).skills.speak, 0);
});

test('item 6: everyday American headwords, same ids; a missing word in Speak', () => {
  const W = id => vocab.find(w => w.id === id);
  // the headword changed, the id did not (saved progress and the 3D object still point to it)
  for (const [id, en, old] of [['refrigerator', 'fridge', 'refrigerator'], ['remote-control', 'remote', 'remote control'],
    ['cushion', 'throw pillow', 'cushion'], ['go-round-in-circles', 'go around in circles', 'go round in circles']]) {
    assert.equal(W(id)?.en, en, id);
    assert.equal(sc.checkWord(old, W(id), vocab).ok, true, `${old} still accepted`);
  }
  const objs = JSON.parse(readFileSync(new URL('../data/objects.json', import.meta.url)));
  const ids = new Set(vocab.map(w => w.id));
  for (const list of Object.values(objs)) for (const [o, id] of list) assert.ok(ids.has(id), `${o} -> ${id}`);
  assert.equal(sc.checkWord('pillow', W('cushion'), vocab).related?.kind, 'g');
  assert.ok(!/biscuit/.test(W('crackers').def));
  // the first example on the new-word card has the word: every word has one
  for (const w of vocab) assert.ok(w.ex.some(e => sc.cloze(e[0], w)), w.id);
  // Speak: leaving out the word itself is "missing", not "almost"
  const faucet = W('faucet');
  const miss = sc.scoreSpeech('Turn off the faucet.', { text: 'turn off the' }, faucet);
  assert.equal(miss.verdict, 'missing'); assert.equal(miss.missingWord, 'faucet');
  assert.equal(sc.scoreSpeech('Turn off the faucet.', { text: 'turn off the faucet' }, faucet).verdict, 'great');
  assert.equal(sc.scoreSpeech('Turn off the faucet.', { text: 'turn the faucet' }, faucet).verdict, 'good');
  assert.equal(sc.scoreSpeech('Turn off the faucet.', { text: 'turn off the' }).verdict, 'good');
  assert.equal(sc.scoreSpeech('Turn off the faucet.', { text: '' }, faucet).verdict, 'none');
  const phr = sc.scoreSpeech("Please don't knock down your sister's tower.", { text: "please don't knock your sister's tower" }, W('knock-down'));
  assert.equal(phr.verdict, 'missing');
});

test('items 4 and 5: translations, levels and IPA as approved', () => {
  const W = id => vocab.find(w => w.id === id);
  assert.equal(W('nightstand').pt, 'mesa de cabeceira (criado-mudo)');
  assert.ok(!vocab.some(w => w.ex.some(e => /criado-mudo/.test(e[1]))), 'no example still says criado-mudo');
  assert.equal(W('soap-dispenser').pt, 'dispenser de sabonete líquido');
  assert.notEqual(W('soap-dispenser').pt, W('soap-dish').pt);
  assert.equal(W('snail').pt, 'caracol');
  assert.notEqual(W('beanbag').pt, W('ottoman').pt);
  // headword in American English; the old one still counts, progress keeps its id
  assert.equal(W('card-machine').en, 'card reader');
  assert.equal(sc.checkWord('card machine', W('card-machine'), vocab).ok, true);
  // everyday actions come early; rarer words leave level 1
  for (const [id, lv] of [['wake-up', 1], ['brush-your-teeth', 1], ['take-a-shower', 1], ['run-out-of', 2], ['microwave', 1], ['magnet', 2], ['piggy-bank', 2]])
    assert.equal(W(id).lv, lv, id);
  // every expression marks its stressed syllable, and IPA uses ɡ, not the keyboard g
  for (const w of vocab) {
    if (/[ -]/.test(w.en)) assert.ok(w.ipa.includes('ˈ'), w.id);
    assert.ok(!w.ipa.includes('g'), w.id);
  }
  assert.equal(W('wake-up').ipa, 'ˌweɪk ˈʌp');
});

test('method: a miss keeps part of the memory, writing counts more than listening, speed counts later', () => {
  const now = Date.UTC(2026, 0, 1), D = 864e5;
  // a word remembered for 60 days, missed once, then right on the retry: about 6 days, not 1
  const mature = { ...srs.newRecord(now), ok: 8, reps: 6, s: 60, d: 5, sk: { comp: 90, rec: 90, prod: 90, speak: 90 } };
  const miss = srs.review(mature, { grade: 1, stage: 'rec' }, now);
  assert.ok(miss.due - now <= 10 * 60e3, 'still back in 10 minutes');
  assert.equal(miss.lapses, 1);
  const back = srs.review(miss, { grade: 3, stage: 'rec' }, now + 10 * 60e3);
  assert.ok(back.s > 5 && back.s < 7.5, 'after the retry: ' + back.s);
  // the lapse curve: falls a lot, never to zero, never above what it was; a new word keeps 0
  assert.ok(srs.afterLapse(14, 5) > 2.5 && srs.afterLapse(14, 5) < 3.5);
  assert.ok(srs.afterLapse(3, 5) <= 3 && srs.afterLapse(3, 5) > 0.9);
  assert.equal(srs.afterLapse(0, 5), 0);
  // a weak memory after a miss is never worse than a new word: a right retry still gives 1 day
  const young = srs.review(srs.review(srs.newRecord(now), { grade: 3 }, now), { grade: 1 }, now + D);
  assert.equal(srs.review(young, { grade: 3 }, now + D).s, 1);
  // first exercise of a new word: a fast answer counts as a normal one (1 day, not 3)
  const fast = srs.review(srs.newRecord(now), { grade: 4, stage: 'comp' }, now);
  assert.equal(fast.s, 1); assert.equal(fast.due, now + D); assert.equal(fast.d, 5);
  // ...but later it does count
  assert.ok(srs.review(fast, { grade: 4, stage: 'rec' }, now + D).s > srs.review(fast, { grade: 3, stage: 'rec' }, now + D).s);
  // same right answer, different stage: writing stretches the interval most, listening less, reading aloud least
  const base = { ...srs.newRecord(now), ok: 2, reps: 2, s: 4, d: 5 };
  const by = Object.fromEntries(srs.STAGES.map(k => [k, srs.review(base, { grade: 3, stage: k }, now).s]));
  assert.equal(by.rec, by.prod);
  assert.ok(by.rec > by.comp && by.comp > by.speak && by.speak > 4, JSON.stringify(by));
  // a new word starts with Compreender
  assert.equal(srs.STAGES[0], 'comp');
});

test('Faça e diga: every sentence, the past checked, the opposite action refused', () => {
  const objs = JSON.parse(readFileSync(new URL('../data/objects.json', import.meta.url)));
  const objW = Object.fromEntries(Object.values(objs).flat());
  const W = Object.fromEntries(vocab.map(w => [w.id, w]));
  const word = it => W[objW[it.objs[0]]] || { en: '', alt: [] };
  const items = DID.kitchen, ids = new Set();
  assert.ok(items.length >= 80, 'kitchen sentences: ' + items.length);
  for (const it of items) {
    assert.ok(!ids.has(it.id), 'duplicate ' + it.id); ids.add(it.id);
    for (const o of it.objs) assert.ok(objW[o], `${it.id}: ${o} is not a kitchen object`);
    assert.match(it.say, /^[A-Z].*\.$/); assert.match(it.did[0], /^I [a-z]/); assert.ok(it.pt && it.dpt);
    // each accepted answer is right as it is, and its verb is the past
    for (const d of it.did) assert.equal(checkDid(d, it, word(it)).verdict, 'exact', `${it.id}: ${d}`);
    assert.ok(it.did[0].split(' ').includes(it.p), `${it.id}: ${it.p} in "${it.did[0]}"`);
    // the present ("I open the fridge") is wrong when the past is a different word
    if (it.b !== it.p) {
      const present = it.did[0].replace(new RegExp(`\\b${it.p}\\b`), it.b);
      const r = checkDid(present, it, word(it));
      assert.equal(r.ok, false, `${it.id}: "${present}" should be wrong`);
      assert.ok(['tense', 'irregular'].includes(r.reason), `${it.id}: ${r.reason}`);
    }
  }
  const it = id => items.find(x => x.id === id), chk = (id, a) => checkDid(a, it(id), word(it(id)));
  assert.equal(chk('k_fridge.open+', 'I opened the refrigerator').verdict, 'exact');
  assert.equal(chk('k_fridge.open+', 'i just opened the fridge').verdict, 'exact');
  assert.equal(chk('k_fridge.open+', 'I opend the fridge').verdict, 'close');
  assert.equal(chk('k_fridge.open+', 'Opened the fridge').verdict, 'close');
  assert.deepEqual([chk('k_fridge.open+', "I've opened the fridge").verdict, chk('k_fridge.open+', "I've opened the fridge").reason], ['close', 'perfect']);
  assert.equal(chk('k_fridge.open+', 'I closed the fridge').reason, 'verb');
  assert.equal(chk('k_fridge.open+', 'I opened the oven').ok, false);
  assert.equal(chk('k_milk.take+', 'I taked out the milk').reason, 'irregular');
  assert.equal(chk('k_glass.drink+', 'I drunk my milk').reason, 'irregular');
  assert.equal(chk('k_milk.take+', 'I have taken out the milk').reason, 'perfect');
  assert.equal(chk('k_oven.on-', 'I turned on the oven').reason, 'particle');
  assert.equal(chk('k_oven.on-', 'I turned the oven off').verdict, 'exact');
  assert.equal(chk('k_knob.lock-', 'I locked the door').ok, false);
  assert.equal(chk('k_highchair.tray+', 'I pushed in the tray').ok, false);
  assert.deepEqual([chk('k_outlet.plug+', 'I pluged in my phone').verdict, chk('k_outlet.plug+', 'I pluged in my phone').reason], ['close', 'spelling']);
  assert.equal(chk('k_fridge.open+', '').verdict, 'empty');
  // spelling of the past
  assert.deepEqual(['open opened', 'close closed', 'dry dried', 'stir stirred', 'take took', 'put put'].map(x => pastRule(...x.split(' '))), ['ed', 'd', 'ied', 'double', 'irregular', 'same']);
  // a round: six things that can be done now, never the same object or the same verb twice; misses first
  const st = {}; const state = (o, k) => (objW[o] ? (st[o + k] ?? (/^(turn|wipe|dry|toast|whisk|squirt|scrub|tear|cookie|water|peel|shake|fry|flip|stir|slice|sip|sit|fold|wash|out)$/.test(k) ? null : false)) : undefined);
  const r1 = pickRound(items, {}, state, 6, () => 0.5);
  assert.equal(r1.length, 6);
  assert.equal(new Set(r1.flatMap(x => x.objs)).size, r1.flatMap(x => x.objs).length);
  for (const x of r1) assert.ok(x.v === undefined || x.v === true, 'everything starts closed or off: ' + x.id);
  const recs = Object.fromEntries(items.map(x => [x.id, { n: 3, ok: 3, last: 1 }])); recs['k_fridge.open+'] = { n: 2, ok: 0, miss: true, last: 1 };
  assert.equal(pickRound(items, recs, state, 6, () => 0.5)[0].id, 'k_fridge.open+');
});

test('recorded voice: every place has a clip for each fixed text, and every clip exists', () => {
  const ix = JSON.parse(readFileSync(new URL('../audio/index.json', import.meta.url)));
  const key = t => t.replace(/\s+/g, ' ').trim();
  const objW = Object.fromEntries(Object.values(JSON.parse(readFileSync(new URL('../data/objects.json', import.meta.url)))).flat());
  const packs = {};
  const clip = ([p, i]) => { const n = ix.packs[p]; packs[n] ||= JSON.parse(readFileSync(new URL(`../audio/${n}.json`, import.meta.url))).a; return packs[n][i]; };
  for (const e of [...Object.values(ix.t), ...Object.values(ix.b)]) { const c = clip(e); assert.ok(c && /^(SUQz|\/\/)/.test(c), 'MP3 clip ' + e); }
  assert.deepEqual(Object.keys(ix.rooms).filter(r => r !== 'common').sort(), ROOMS.map(r => r.id).sort(), 'every place is recorded');
  for (const room of Object.keys(ix.rooms).filter(r => r !== 'common')) {
    const need = [];
    for (const w of vocab.filter(w => w.room === room)) need.push(w.en, ...w.ex.map(e => e[0]), ...w.col);
    for (const m of MISSIONS[room] || []) for (const s of m.steps) need.push(s.say);
    for (const it of DID[room] || []) need.push(it.say, it.did[0]);
    for (const w of vocab.filter(w => w.room === room && w.obj && objW[w.obj] === w.id)) need.push(...describeForms(w.def));
    const miss = need.filter(t => !ix.t[key(t)]);
    assert.deepEqual(miss, [], `${room}: texts without a recording (run tools/voice again)`);
    for (const w of vocab.filter(w => w.room === room)) for (const [en] of w.ex) assert.ok(ix.b[key(en)], `${room}: second voice for "${en}"`);
  }
  for (const t of ['Mission complete! Great job.', 'What did you just do?']) assert.ok(ix.t[t], t);
  // "What is this?" recordings follow the singular/plural rule the app uses
  for (const t of Object.keys(ix.t)) { const m = t.match(/^(?:This is|These are) (.+)\.$/); if (m && /^(the|your|a|an|my|our) /.test(m[1])) assert.equal(t, thisIs(m[1])); }
});

test('phrases: find-it sentences read as English, and plural names take "These are"', () => {
  assert.equal(describe('something sweet you eat at the end of a meal.'), 'Find something sweet you eat at the end of a meal.');
  assert.equal(describe('what babies wear before they use the toilet'), 'Find what babies wear before they use the toilet.');
  assert.equal(describe('with lines of different colors'), 'Find something with lines of different colors.');
  assert.equal(describe('to fill something with air'), null);
  assert.equal(describe('not in the store right now'), null);
  assert.equal(describe('a soft thing you sleep on', 1), 'Show me a soft thing you sleep on.');
  for (const w of vocab) for (const f of describeForms(w.def)) assert.ok(!/^Find the (something|to|not|what|when|how|with|all|wait)\b/.test(f), f);
  assert.equal(thisIs('the eggs'), 'These are the eggs.');
  assert.equal(thisIs('the scissors'), 'These are the scissors.');
  assert.equal(thisIs('the dice'), 'These are the dice.');
  assert.equal(thisIs('your headphones'), 'These are your headphones.');
  for (const n of ['the glass', 'the grass', 'the dental floss', 'the mattress', 'the fish', 'the towel']) assert.equal(thisIs(n), `This is ${n}.`);
});
