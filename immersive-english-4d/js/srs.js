// Spaced repetition. Pure functions, no DOM: unit-tested in tests/unit.test.mjs.
//
// Each word keeps a record:
//   s      stability in days (how long the memory is expected to last)
//   d      difficulty 1..10 (rises with mistakes, slow answers and hints)
//   due    timestamp of the next review
//   reps / lapses / seen / last
//   ok / bad / hints        answer counters
//   ms     moving average of answer time (ms)
//   sk     skill per stage: rec (recognize), comp (comprehend), prod (produce), speak  — 0..100
//   conf   { otherWordId: times confused }
//   hist   last 12 grades (1..4)
//   ctx    index of the last example sentence used (so reviews rotate contexts)
//   pre    set when the learner proved they already knew the word (the "Já sei" test): timestamp
//   prev   the record as it was before that, so "study it again" can undo it (dropped at the next review)
//
// A grade is computed from the attempt, not chosen by the learner:
//   1 = wrong / gave up, 2 = right but with a hint, a typo or very slow, 3 = right, 4 = right and fast
//
// Stages, in the order a new word meets them (receptive before productive): comp (hear it and find the
// thing, or type the word heard), rec (recall: type the word from a picture or a Portuguese sentence),
// prod (write a sentence), speak (read a sentence aloud). The ids are kept from earlier versions so saved
// progress still fits; only the order and the names shown changed.

export const STAGES = ['comp', 'rec', 'prod', 'speak'];
const MIN = 60e3, DAY = 864e5;

// How much a right answer at each stage stretches the interval: the interval is multiplied by
// growth ** weight. Writing the word from its meaning (rec, prod) is the strongest sign it is remembered;
// finding the thing after hearing it is weaker; reading a sentence aloud trains pronunciation, but the
// word is on the screen, so it says little about memory.
export const STAGE_WEIGHT = { comp: 0.6, rec: 1, prod: 1, speak: 0.4 };
// First right answer (days). The word was shown a minute ago, so a fast answer counts as a normal one.
const FIRST = { 2: 0.5, 3: 1, 4: 1 };

// Memory left after a miss, in days: as in FSRS (version 4.5, default weights), assuming the miss came on
// the day the word was due. It falls a lot but not to zero: 60 days -> about 6, 14 -> 3, 3 -> 1.
export function afterLapse(s, d) {
  if (!(s > 0)) return 0;
  const v = 2.1072 * Math.pow(d, -0.0793) * (Math.pow(s + 1, 0.3246) - 1) * Math.exp(1.587 * 0.1);
  return Math.min(s, Math.max(10 * MIN / DAY, v));
}

export function newRecord(now = Date.now()) {
  return { s: 0, d: 5, due: now, reps: 0, lapses: 0, seen: now, last: 0, ok: 0, bad: 0, hints: 0, ms: 0,
    sk: { rec: 0, comp: 0, prod: 0, speak: 0 }, conf: {}, hist: [], ctx: -1 };
}

// Expected time to answer, so a long word is not punished for being long.
export function expectedMs(stage, answerLength = 6) {
  const base = { rec: 3500, comp: 5000, prod: 9000, speak: 6000 }[stage] || 5000;
  return base + Math.max(0, answerLength) * (stage === 'prod' ? 250 : 180);
}

export function gradeAttempt({ correct, hints = 0, typo = false, ms = 0, stage = 'rec', length = 6, partial = false }) {
  if (!correct) return 1;
  const exp = expectedMs(stage, length);
  if (hints > 0 || typo || partial || ms > exp * 2.2) return 2;
  if (ms > 0 && ms < exp * 0.6) return 4;
  return 3;
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// Apply one attempt. Returns a NEW record (the input is not mutated).
// unverified: a Speak attempt the app could not hear (keyboard dictation, or the learner's own rating).
// It still moves the word along (sk.speak decides which stage comes next), but only attempts the app
// heard change sv, the speaking score shown in Progress; su counts the unverified ones.
export function review(rec, { grade, stage = 'rec', ms = 0, hints = 0, confusedWith = null, unverified = false }, now = Date.now()) {
  const r = structuredCloneSafe(rec || newRecord(now));
  r.last = now;
  delete r.prev;                       // after a real review there is nothing to undo
  if (grade === 1) delete r.pre;       // missed: no longer counts as "already knew it"
  r.hist = [...(r.hist || []), grade].slice(-12);
  if (ms > 0) r.ms = r.ms ? Math.round(r.ms * 0.7 + ms * 0.3) : ms;
  r.hints += hints;
  if (confusedWith) r.conf[confusedWith] = (r.conf[confusedWith] || 0) + 1;

  const sk = r.sk;
  if (stage === 'speak') {
    if (unverified) r.su = (r.su || 0) + 1;
    else r.sv = clamp((r.sv || 0) + (grade === 1 ? -20 : grade === 2 ? 12 : grade === 4 ? 30 : 24), 0, 100);
  }
  if (grade === 1) {
    r.bad++;
    r.lapses += r.reps > 0 ? 1 : 0;
    r.s = afterLapse(r.s, r.d);        // kept until the next right answer (see below)
    r.d = clamp(r.d + 1.2, 1, 10);
    r.reps = 0;
    r.due = now + 10 * MIN;            // comes back in the same session / soon
    sk[stage] = clamp((sk[stage] || 0) - 20, 0, 100);
  } else {
    r.ok++;
    // reps 0: the word's first exercise, or the retry right after a miss. The answer was seen moments
    // ago, so speed proves nothing yet: a fast answer counts as a normal one.
    const g = r.reps === 0 && grade === 4 ? 3 : grade;
    r.d = clamp(r.d + (3 - g) * 0.5, 1, 10);
    const ease = 1.3 + (10 - r.d) * 0.17;  // 1.3 (hard word) .. 2.83 (easy word)
    const gm = g === 2 ? 0.55 : g === 4 ? 1.35 : 1;
    // a new word starts at FIRST; a word back after a miss starts from what is left of its memory,
    // never below a new word
    if (r.reps === 0) r.s = Math.max(FIRST[g], (r.s || 0) * Math.min(gm, 1));
    // a word the learner proved they knew ("Já sei") keeps its own rule: the check that brings it back
    // after 30 days is about pronunciation, and passing it sends it months away, as before
    else r.s = r.s * Math.pow(ease * gm, r.pre ? 1 : STAGE_WEIGHT[stage] ?? 1);
    r.s = Math.min(r.s, 365);
    r.reps++;
    r.due = now + Math.round(r.s * DAY);
    sk[stage] = clamp((sk[stage] || 0) + (g === 2 ? 12 : g === 4 ? 30 : 24), 0, 100);
  }
  return r;
}

function structuredCloneSafe(o) { return JSON.parse(JSON.stringify(o)); }

// Status buckets used in the vocabulary list and the dashboard.
export function status(rec, now = Date.now()) {
  if (!rec || (!rec.ok && !rec.bad)) return 'new';
  if (rec.due <= now) return 'due';
  if (rec.pre) return 'pre';
  const avg = STAGES.reduce((a, k) => a + (rec.sk[k] || 0), 0) / 4;
  if (rec.s >= 14 && avg >= 60) return 'known';
  return 'learning';
}

export function mastery(rec) {
  if (!rec) return 0;
  const avg = STAGES.reduce((a, k) => a + (rec.sk[k] || 0), 0) / 4;
  const mem = Math.min(1, (rec.s || 0) / 21);
  return Math.round(avg * 0.6 + mem * 40);
}

// Which stage to practice next for this word. New words start by understanding them (comp); one clean
// success at a stage unlocks the next (so a word reaches speaking by its 4th review), and after
// that each review picks a stage at random, weighted towards the weakest skill.
export const UNLOCK = 20;
export function nextStage(rec, rnd = Math.random) {
  if (!rec) return 'rec';
  const sk = rec.sk;
  for (const k of STAGES) if ((sk[k] || 0) < UNLOCK) return k;
  const weights = STAGES.map(k => 110 - (sk[k] || 0));
  let x = rnd() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < STAGES.length; i++) { x -= weights[i]; if (x <= 0) return STAGES[i]; }
  return 'speak';
}

// Pick the next example sentence index, rotating so a review shows a new context.
export function nextContext(rec, nExamples) {
  if (!nExamples) return 0;
  return ((rec?.ctx ?? -1) + 1) % nExamples;
}

// Priority of a word in the queue: higher = sooner. Overdue, difficult and confused words first.
export function priority(rec, now = Date.now()) {
  if (!rec) return 0;
  const overdue = (now - rec.due) / Math.max(DAY * 0.02, (rec.s || 0.01) * DAY);
  const confusions = Object.values(rec.conf || {}).reduce((a, b) => a + b, 0);
  const recentFails = (rec.hist || []).slice(-4).filter(g => g === 1).length;
  return overdue + rec.d * 0.15 + confusions * 0.2 + recentFails * 0.5;
}

// Build a session queue: due words (by priority), then new words up to newLimit.
// words: [{id, lv, room}], recs: {id: record}
export function buildQueue(words, recs, { now = Date.now(), size = 15, newLimit = 6, room = null, levels = null } = {}) {
  const pool = words.filter(w => (!room || w.room === room) && (!levels || levels.includes(w.lv)));
  const due = pool.filter(w => recs[w.id] && (recs[w.id].ok || recs[w.id].bad) && recs[w.id].due <= now)
    .sort((a, b) => priority(recs[b.id], now) - priority(recs[a.id], now));
  const fresh = pool.filter(w => !recs[w.id] || (!recs[w.id].ok && !recs[w.id].bad))
    .sort((a, b) => a.lv - b.lv);
  const q = due.slice(0, size);
  for (const w of fresh) { if (q.length >= size || q.filter(x => !recs[x.id]?.ok && !recs[x.id]?.bad).length >= newLimit) break; q.push(w); }
  // Mastered words reappear occasionally in a new context: add up to 2 known words not yet due.
  if (q.length < size) {
    const extra = pool.filter(w => status(recs[w.id], now) === 'known' && !q.includes(w))
      .sort((a, b) => recs[a.id].last - recs[b.id].last).slice(0, Math.min(2, size - q.length));
    q.push(...extra);
  }
  return q;
}

export function summarize(words, recs, now = Date.now()) {
  const out = { total: words.length, new: 0, learning: 0, due: 0, known: 0, pre: 0, skills: { rec: 0, comp: 0, prod: 0, speak: 0 }, unverified: 0 };
  let touched = 0;
  for (const w of words) {
    const r = recs[w.id];
    out[status(r, now)]++;
    out.unverified += r?.su || 0;
    // words the learner already knew are left out of the skill averages: the app did not teach them.
    // Speaking counts only attempts the app heard (sv), not keyboard dictation or self-rating.
    if (r && (r.ok || r.bad) && !r.pre) { touched++; for (const k of STAGES) out.skills[k] += (k === 'speak' ? r.sv : r.sk[k]) || 0; }
  }
  for (const k of STAGES) out.skills[k] = touched ? Math.round(out.skills[k] / touched) : 0;
  return out;
}

// "Já sei": the learner typed the English for the Portuguese word (and its picture) without help.
// The word leaves daily practice and comes back once, KNOWN_CHECK_DAYS later, to be said out loud
// (the Speak stage is the one left below UNLOCK). A miss then sends it back to normal practice.
export const KNOWN_CHECK_DAYS = 30;
export function markKnown(rec, now = Date.now()) {
  const had = rec && (rec.ok || rec.bad);
  const r = structuredCloneSafe(rec || newRecord(now));
  const prev = had ? structuredCloneSafe(rec) : null;
  if (prev) { delete prev.prev; delete prev.pre; }
  const sk = r.sk || {};
  return { ...r, pre: now, prev, last: now, due: now + KNOWN_CHECK_DAYS * DAY,
    s: Math.max(r.s || 0, KNOWN_CHECK_DAYS), d: Math.min(r.d ?? 5, 3), reps: Math.max(1, r.reps || 0), ok: (r.ok || 0) + 1,
    sk: { rec: Math.max(80, sk.rec || 0), comp: Math.max(80, sk.comp || 0), prod: Math.max(80, sk.prod || 0), speak: Math.min(sk.speak || 0, UNLOCK - 1) } };
}
// "Voltar a estudar": back to the record before the test (or a new word). `last` is now, so this
// change wins when two devices merge their records.
export function unmarkKnown(rec, now = Date.now()) {
  const r = rec?.prev ? structuredCloneSafe(rec.prev) : { ...newRecord(now), seen: 0 };
  delete r.pre; delete r.prev;
  r.last = now;
  return r;
}
