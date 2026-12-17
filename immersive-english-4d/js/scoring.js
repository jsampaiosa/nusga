// Answer checking for typing, production and speech. Pure functions (unit-tested).

const CONTRACTIONS = [
  [/\bi'm\b/g, 'i am'], [/\byou're\b/g, 'you are'], [/\bwe're\b/g, 'we are'], [/\bthey're\b/g, 'they are'],
  [/\bhe's\b/g, 'he is'], [/\bshe's\b/g, 'she is'], [/\bit's\b/g, 'it is'], [/\bthat's\b/g, 'that is'],
  [/\bthere's\b/g, 'there is'], [/\bwhat's\b/g, 'what is'], [/\bwhere's\b/g, 'where is'], [/\blet's\b/g, 'let us'],
  [/\bdon't\b/g, 'do not'], [/\bdoesn't\b/g, 'does not'], [/\bdidn't\b/g, 'did not'], [/\bcan't\b/g, 'can not'],
  [/\bcannot\b/g, 'can not'], [/\bwon't\b/g, 'will not'], [/\bisn't\b/g, 'is not'], [/\baren't\b/g, 'are not'],
  [/\bi'll\b/g, 'i will'], [/\byou'll\b/g, 'you will'], [/\bwe'll\b/g, 'we will'], [/\bit'll\b/g, 'it will'],
  [/\bi'd\b/g, 'i would'], [/\bi've\b/g, 'i have'], [/\bwe've\b/g, 'we have'], [/\bwasn't\b/g, 'was not'],
];
const NUMBERS = { '0': 'zero', '1': 'one', '2': 'two', '3': 'three', '4': 'four', '5': 'five', '6': 'six', '7': 'seven', '8': 'eight', '9': 'nine', '10': 'ten', '11': 'eleven', '12': 'twelve' };

export function normalize(s) {
  let t = String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
  t = t.replace(/[’‘`´]/g, "'").replace(/[“”]/g, '"');
  for (const [re, rep] of CONTRACTIONS) t = t.replace(re, rep);
  t = t.replace(/(\d+)/g, m => NUMBERS[m] || m);
  t = t.replace(/[^a-z0-9' -]+/g, ' ').replace(/-/g, ' ').replace(/'/g, '').replace(/\s+/g, ' ').trim();
  return t;
}
export const tokens = s => normalize(s).split(' ').filter(Boolean);

export function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j), cur = new Array(n + 1);
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}
const typoLimit = len => (len <= 3 ? 0 : len <= 6 ? 1 : 2);
const ARTICLES = /^(the|a|an|some|my|your)\s+/;

// Typed answer for a word (Recognize stage / cloze). allWords lets us detect confusions.
export function checkWord(answer, word, allWords = []) {
  const a = normalize(answer).replace(ARTICLES, '');
  if (!a) return { ok: false, empty: true };
  const forms = [word.en, ...(word.alt || [])].map(f => normalize(f).replace(ARTICLES, ''));
  for (const f of forms) if (a === f) return { ok: true, exact: f === forms[0], alt: f !== forms[0] ? f : null };
  // plural / singular tolerance
  for (const f of forms) if (a === f + 's' || a + 's' === f || a === f + 'es') return { ok: true, typo: true, note: 'plural' };
  let best = Infinity, bestForm = '';
  for (const f of forms) { const d = lev(a, f); if (d < best) { best = d; bestForm = f; } }
  // a real other word from the vocabulary is a confusion, not a typo
  const other = allWords.find(w => w.id !== word.id && [w.en, ...(w.alt || [])].some(f => normalize(f).replace(ARTICLES, '') === a));
  if (other) return { ok: false, confusedWith: other.id };
  if (best <= typoLimit(bestForm.length)) return { ok: true, typo: true, expected: bestForm, distance: best };
  return { ok: false, distance: best };
}

// The "Já sei" test: the Portuguese word (and the picture) -> type the English, no hints.
// pass: the word, another accepted form or its plural; almost: a small misspelling (one more try); fail: anything else.
export function knowCheck(answer, word, allWords = []) {
  const r = checkWord(answer, word, allWords);
  if (r.empty) return { result: 'empty' };
  if (r.ok && (!r.typo || r.note === 'plural')) return { result: 'pass', alt: r.alt || null };
  if (r.ok) return { result: 'almost' };
  return { result: 'fail', confusedWith: r.confusedWith || null };
}

// Align expected and heard word sequences (Levenshtein on tokens). Returns per-expected-word result.
export function alignWords(expected, heard) {
  const E = tokens(expected), H = tokens(heard);
  const close = (e, h) => e === h || h === e + 's' || e === h + 's' || (e.length >= 7 && lev(e, h) <= 1);
  const m = E.length, n = H.length, D = [];
  for (let i = 0; i <= m; i++) { D[i] = [i]; for (let j = 1; j <= n; j++) D[i][j] = i === 0 ? j : 0; }
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (close(E[i - 1], H[j - 1]) ? 0 : 1));
  const out = new Array(m);
  let i = m, j = n;
  while (i > 0) {
    if (j > 0 && D[i][j] === D[i - 1][j - 1] + (close(E[i - 1], H[j - 1]) ? 0 : 1)) {
      out[i - 1] = { w: E[i - 1], ok: close(E[i - 1], H[j - 1]), heard: H[j - 1] }; i--; j--;
    } else if (j > 0 && D[i][j] === D[i][j - 1] + 1) j--;
    else { out[i - 1] = { w: E[i - 1], ok: false, heard: null }; i--; }
  }
  return out;
}

// Speech result scoring. result = {text, confidence (0..1 or null), durationMs (or null), alternatives:[]}
// Intelligibility: share of the target words the recognizer understood (best alternative).
// Clarity: recognizer confidence when the engine gives one; otherwise null (not measured).
// Pace: words per second compared with a natural pace of ~2.6 wps; null when duration is unknown.
export function scoreSpeech(target, result) {
  const cands = [result.text, ...(result.alternatives || [])].filter(Boolean);
  let best = null;
  for (const c of cands) {
    const al = alignWords(target, c);
    const hit = al.filter(x => x.ok).length / Math.max(1, al.length);
    if (!best || hit > best.hit) best = { al, hit, text: c };
  }
  if (!best) best = { al: alignWords(target, ''), hit: 0, text: '' };
  const intelligibility = Math.round(best.hit * 100);
  const clarity = typeof result.confidence === 'number' && result.confidence > 0 ? Math.round(result.confidence * 100) : null;
  let pace = null;
  const n = tokens(target).length;
  if (result.durationMs && result.durationMs > 300 && n > 1) {
    const wps = n / (result.durationMs / 1000);
    const ratio = wps / 2.6;
    pace = { wps: Math.round(wps * 10) / 10, label: ratio < 0.55 ? 'slow' : ratio > 1.5 ? 'fast' : 'natural' };
  }
  const verdict = intelligibility >= 85 ? 'great' : intelligibility >= 60 ? 'good' : intelligibility > 0 ? 'retry' : 'none';
  return { intelligibility, clarity, pace, words: best.al, heard: best.text, verdict, missed: best.al.filter(x => !x.ok).map(x => x.w) };
}

// Pronunciation tips for Brazilian speakers, chosen from the words that were missed (or the whole target).
const TIPS = [
  { re: /th/, pt: 'TH: coloque a ponta da língua entre os dentes e sopre. Não troque por "f", "d" ou "t".', en: 'TH: put your tongue between your teeth and blow gently.' },
  { re: /^s[ptkcmnlw]/, pt: 'Comece direto no "s": "spoon", não "ispoon".', en: 'Start right on the S sound: "spoon," not "ee-spoon."' },
  { re: /^r/, pt: 'R inicial americano: enrole a língua para trás, sem o som de "rr" carioca.', en: 'American R: curl your tongue back; don\'t make an H sound.' },
  { re: /l$/, pt: 'L final: encoste a língua atrás dos dentes ("milk", "bowl"), não vire "u".', en: 'Final L: touch the ridge behind your teeth; don\'t turn it into "oo."' },
  { re: /(ee|ea)/, pt: 'Vogal longa /i/ ("sheet", "clean"): estique o som e sorria.', en: 'Long /i/ ("sheet," "clean"): stretch the sound.' },
  { re: /[bdgkpt]$/, pt: 'Não acrescente "i" no final: "book", não "búki".', en: 'Don\'t add an extra vowel at the end: "book," not "booky."' },
  { re: /ed$/, pt: 'Final -ed: soa /t/, /d/ ou /ɪd/ ("washed" = uóxt). Só vira sílaba depois de t/d.', en: '-ed sounds like /t/, /d/ or /ɪd/; it adds a syllable only after t or d.' },
  { re: /^h/, pt: 'H inicial é aspirado, como um suspiro leve: "hammer", "house".', en: 'Initial H is a soft breath: "hammer," "house."' },
  { re: /^w/, pt: 'W: arredonde os lábios como em "u" antes da vogal.', en: 'W: round your lips first.' },
  { re: /(t|tt)(er|le|y)$/, pt: 'T americano entre vogais soa como um "r" rápido: "water" = "uó-rer".', en: 'American T between vowels is a quick flap: "water" sounds like "wah-der."' },
];
export function pronunciationTips(words, lang = 'pt', max = 2) {
  const seen = new Set(), out = [];
  for (const w of words) for (const t of TIPS) {
    if (out.length >= max) return out;
    if (t.re.test(w) && !seen.has(t)) { seen.add(t); out.push({ word: w, tip: lang === 'pt' ? t.pt : t.en }); }
  }
  return out;
}

// Production (writing a sentence). Offline check: target word present + closeness to a model answer.
// This is a heuristic; the AI tutor gives real feedback when available.
export function checkSentence(answer, word, models) {
  const A = tokens(answer);
  if (A.length === 0) return { verdict: 'empty' };
  const forms = [word.en, ...(word.alt || [])].map(f => tokens(f));
  const joined = ' ' + A.join(' ') + ' ';
  const hasWord = forms.some(f => {
    const p = ' ' + f.join(' ') + ' ';
    if (joined.includes(p)) return true;
    // allow inflected head word (eggs/egg, folded/fold, woke up)
    return f.length === 1 ? A.some(a => a.startsWith(f[0].slice(0, Math.max(3, f[0].length - 1)))) : false;
  });
  let best = null;
  for (const m of models) {
    const M = tokens(m);
    const setM = new Set(M), setA = new Set(A);
    const inter = [...setA].filter(x => setM.has(x)).length;
    const overlap = inter / Math.max(setM.size, setA.size);
    const editSim = 1 - lev(A.join(' '), M.join(' ')) / Math.max(A.join(' ').length, M.join(' ').length);
    const sim = Math.max(overlap, editSim);
    if (!best || sim > best.sim) best = { model: m, sim };
  }
  const sim = best ? best.sim : 0;
  let verdict;
  if (sim >= 0.92) verdict = 'exact';
  else if (hasWord && sim >= 0.55) verdict = 'close';
  else if (hasWord && A.length >= 3) verdict = 'own';     // a different sentence that uses the word
  else if (!hasWord) verdict = 'missing-word';
  else verdict = 'short';
  return { verdict, hasWord, sim: Math.round(sim * 100), model: best?.model, ok: verdict === 'exact' || verdict === 'close' || verdict === 'own' };
}

// Make a cloze (fill-in-the-blank) from an example sentence.
export function cloze(sentence, word) {
  const forms = [word.en, ...(word.alt || [])].sort((a, b) => b.length - a.length);
  for (const f of forms) {
    const esc = f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${esc}(s|es|ed|d|ing)?\\b`, 'i');
    const m = sentence.match(re);
    if (m) return { before: sentence.slice(0, m.index), answer: m[0], after: sentence.slice(m.index + m[0].length), form: f };
  }
  return null;
}
