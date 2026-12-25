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

// Typed answer for a word (Recall stage / cloze). allWords lets us detect confusions.
export function checkWord(answer, word, allWords = []) {
  const a = normalize(answer).replace(ARTICLES, '');
  if (!a) return { ok: false, empty: true };
  const forms = [word.en, ...(word.alt || [])].map(f => normalize(f).replace(ARTICLES, ''));
  for (const f of forms) if (a === f) return { ok: true, exact: f === forms[0], alt: f !== forms[0] ? f : null };
  // plural / singular tolerance
  for (const f of forms) if (a === f + 's' || a + 's' === f || a === f + 'es') return { ok: true, typo: true, note: 'plural' };
  // a word that looks right but is not this one: more general (lamp for floor lamp) or something else
  // (toast for bread). Not a right answer, but the app explains it and lets the person try again.
  const rel = relatedForm(a, word);
  if (rel) return { ok: false, related: rel };
  let best = Infinity, bestForm = '';
  for (const f of forms) { const d = lev(a, f); if (d < best) { best = d; bestForm = f; } }
  // a real other word from the vocabulary is a confusion, not a typo
  const other = allWords.find(w => w.id !== word.id && [w.en, ...(w.alt || [])].some(f => normalize(f).replace(ARTICLES, '') === a));
  if (other) return { ok: false, confusedWith: other.id };
  if (best <= typoLimit(bestForm.length)) return { ok: true, typo: true, expected: bestForm, distance: best };
  return { ok: false, distance: best };
}

function relatedForm(a, word) {
  for (const [form, kind, gloss] of word.rel || []) {
    const f = normalize(form).replace(ARTICLES, '');
    if (a === f || a === f + 's' || a + 's' === f || a === f + 'es') return { form, kind, gloss };
  }
  return null;
}

// The "Já sei" test: the Portuguese word (and the picture) -> type the English, no hints.
// pass: the word, another accepted form or its plural; almost: a small misspelling (one more try); fail: anything else.
export function knowCheck(answer, word, allWords = []) {
  const r = checkWord(answer, word, allWords);
  if (r.empty) return { result: 'empty' };
  if (r.ok && (!r.typo || r.note === 'plural')) return { result: 'pass', alt: r.alt || null };
  if (r.ok) return { result: 'almost' };
  if (r.related) return { result: 'related', related: r.related };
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
// word (optional): the word being practiced. If the learner left it out, the verdict is "missing" (try
// again; it counts as a miss), however many of the other words were right.
export function scoreSpeech(target, result, word = null) {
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
  let verdict = intelligibility >= 85 ? 'great' : intelligibility >= 60 ? 'good' : intelligibility > 0 ? 'retry' : 'none';
  let missingWord = null;
  const cz = word && verdict !== 'none' ? cloze(target, word) : null;
  if (cz) {
    const at = tokens(cz.before).length, len = tokens(cz.answer).length;
    if (best.al.slice(at, at + len).some(x => !x.ok)) { verdict = 'missing'; missingWord = cz.answer; }
  }
  return { intelligibility, clarity, pace, words: best.al, heard: best.text, verdict, missingWord, missed: best.al.filter(x => !x.ok).map(x => x.w) };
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

// ---------- Production (writing a sentence) ----------
// Word-by-word comparison with the model answer, in order. Contractions count as the full form
// (I'm = I am, don't = do not, dinner's = dinner is). Each difference is classed as:
//   small: articles, prepositions, auxiliaries, pronouns, plural or tense of the same word
//   typo:  a misspelling of the right word
//   big:   a different word
// Verdicts: exact (no difference), close (target word used, at most 2 small/typo differences, one more in
// sentences of 8+ words, or a single different word), wrong (anything else, with a reason), and in free
// mode (immersion) own: a sentence of the learner's own with the target word, which offline cannot be
// checked for grammar.
const SMALL = new Set(('a an the some any this that these those my your his her its our their it them him me us you we they i he she ' +
  'in on at to of for with by from into onto off out up down over under about after before near next than and or but so ' +
  'is are am was were be been being do does did have has had will would can could should must not no there here').split(' '));
const DET = new Set('a an the some any this that these those my your his her its our their'.split(' '));
const IRREG = {
  be: 'is are am was were been being', do: 'does did done doing', have: 'has had having', go: 'goes went gone going',
  get: 'got gotten', take: 'took taken', make: 'made', come: 'came', run: 'ran', throw: 'threw thrown', hang: 'hung',
  sit: 'sat', stand: 'stood', give: 'gave given', fall: 'fell fallen', sweep: 'swept', sleep: 'slept', buy: 'bought',
  bring: 'brought', eat: 'ate eaten', drink: 'drank drunk', hold: 'held', lie: 'lay lain lying', feed: 'fed', leave: 'left',
  find: 'found', break: 'broke broken', wear: 'wore worn', tear: 'tore torn', blow: 'blew blown', see: 'saw seen',
  write: 'wrote written', ride: 'rode ridden', shake: 'shook shaken', wake: 'woke woken', fly: 'flew flown',
  grow: 'grew grown', know: 'knew known', drive: 'drove driven', swim: 'swam swum', sing: 'sang sung', ring: 'rang rung',
  begin: 'began begun', choose: 'chose chosen', forget: 'forgot forgotten', freeze: 'froze frozen', hide: 'hid hidden',
  bite: 'bit bitten', dig: 'dug', spin: 'spun', stick: 'stuck', swing: 'swung', teach: 'taught', catch: 'caught',
  think: 'thought', fight: 'fought', keep: 'kept', feel: 'felt', meet: 'met', send: 'sent', spend: 'spent', build: 'built',
  lose: 'lost', pay: 'paid', say: 'said', tell: 'told', sell: 'sold', hear: 'heard', mean: 'meant', light: 'lit',
  slide: 'slid', shoot: 'shot', lead: 'led', bend: 'bent', lend: 'lent', burn: 'burnt', spill: 'spilt', smell: 'smelt',
};
const LEMMA = {};
for (const [base, forms] of Object.entries(IRREG)) { LEMMA[base] = base; for (const f of forms.split(' ')) LEMMA[f] = LEMMA[f] || base; }
const BARE = [ // contractions typed without the apostrophe (common on phone keyboards)
  [/\bim\b/g, 'i am'], [/\bive\b/g, 'i have'], [/\bdont\b/g, 'do not'], [/\bdoesnt\b/g, 'does not'], [/\bdidnt\b/g, 'did not'],
  [/\bcant\b/g, 'can not'], [/\bisnt\b/g, 'is not'], [/\barent\b/g, 'are not'], [/\bwasnt\b/g, 'was not'], [/\bwerent\b/g, 'were not'],
  [/\bwont\b/g, 'will not'], [/\bshouldnt\b/g, 'should not'], [/\bcouldnt\b/g, 'could not'], [/\bwouldnt\b/g, 'would not'],
  [/\bhavent\b/g, 'have not'], [/\bhasnt\b/g, 'has not'], [/\byoure\b/g, 'you are'], [/\btheyre\b/g, 'they are'],
  [/\bthats\b/g, 'that is'], [/\bwhats\b/g, 'what is'], [/\btheres\b/g, 'there is'], [/\bwheres\b/g, 'where is'],
];
export function sentTokens(s) {
  let t = String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  t = t.replace(/[’‘`´]/g, "'").replace(/[“”]/g, '"');
  for (const [re, rep] of CONTRACTIONS) t = t.replace(re, rep);
  t = t.replace(/\b(\w+)n't\b/g, '$1 not').replace(/'re\b/g, ' are').replace(/'ve\b/g, ' have').replace(/'ll\b/g, ' will').replace(/'d\b/g, ' would');
  for (const [re, rep] of BARE) t = t.replace(re, rep);
  t = t.replace(/(\d+)/g, m => NUMBERS[m] || m);
  t = t.replace(/[^a-z0-9' -]+/g, ' ').replace(/-/g, ' ');
  return t.split(/\s+/).map(x => x.replace(/^'+|'+$/g, '')).filter(Boolean);
}
const bare = x => x.replace(/'/g, '');
const same = (a, b) => a === b || bare(a) === bare(b);
// possible base forms of a word: plates -> plate, baked -> bake, running -> run, went -> go
export function stems(x) {
  x = bare(x);
  const out = new Set([x]);
  if (LEMMA[x]) out.add(LEMMA[x]);
  const add = b => { if (b.length >= 2) { out.add(b); if (/([b-df-hj-np-tv-z])\1$/.test(b)) out.add(b.slice(0, -1)); } };
  if (/ies$/.test(x)) out.add(x.slice(0, -3) + 'y');
  if (/ied$/.test(x)) out.add(x.slice(0, -3) + 'y');
  if (/ing$/.test(x)) { add(x.slice(0, -3)); out.add(x.slice(0, -3) + 'e'); }
  if (/ed$/.test(x)) { add(x.slice(0, -2)); out.add(x.slice(0, -1)); }
  if (/es$/.test(x)) out.add(x.slice(0, -2));
  if (/[^s]s$/.test(x)) out.add(x.slice(0, -1));
  return out;
}
export const sameLemma = (a, b) => { const sa = stems(a); for (const t of stems(b)) if (sa.has(t)) return true; return false; };
// how one answer word relates to one model word: same | typo | inflection | small | big
function relate(a, m) {
  if (same(a, m)) return 'same';
  if (SMALL.has(bare(a)) && SMALL.has(bare(m))) return 'small';
  if (sameLemma(a, m)) return 'small';             // plate/plates, go/went, wash/washed
  if (bare(a).length >= 4 && bare(m).length >= 4 && (lev(bare(a), bare(m)) <= typoLimit(bare(m).length) || swapped(bare(a), bare(m)))) return 'typo';
  return 'big';
}
// two letters swapped next to each other ("tabel" for "table")
const swapped = (a, b) => {
  if (a.length !== b.length) return false;
  const d = []; for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) d.push(k);
  return d.length === 2 && d[1] === d[0] + 1 && a[d[0]] === b[d[1]] && a[d[1]] === b[d[0]];
};
const COST = { same: 0, typo: 0.4, small: 0.6, big: 1 };
const isBe = x => x === 'is' || x === 'has';

// Align answer A with model M; returns the list of operations, model order.
// D = what to show for each answer word (defaults to A).
export function alignSentence(A, M, D0 = A) {
  const n = A.length, m = M.length, D = [], B = [];
  for (let i = 0; i <= n; i++) { D[i] = new Array(m + 1).fill(Infinity); B[i] = new Array(m + 1); }
  D[0][0] = 0;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    const d = D[i][j]; if (d === Infinity) continue;
    const go = (ii, jj, c, op) => { if (d + c < D[ii][jj] - 1e-9) { D[ii][jj] = d + c; B[ii][jj] = { i, j, op }; } };
    if (i < n && j < m) { const r = relate(A[i], M[j]); go(i + 1, j + 1, COST[r], r === 'same' ? 'eq' : r); }
    if (i < n) go(i + 1, j, SMALL.has(bare(A[i])) ? 0.6 : 1, 'ins');        // extra word in the answer
    if (j < m) go(i, j + 1, SMALL.has(bare(M[j])) ? 0.6 : 1, 'del');        // model word missing
    // "dinner's" in one = "dinner is/has" in the other
    if (i < n && j + 1 < m && /'s$/.test(A[i]) && same(A[i].slice(0, -2), M[j]) && isBe(M[j + 1])) go(i + 1, j + 2, 0, 'eq2');
    if (j < m && i + 1 < n && /'s$/.test(M[j]) && same(M[j].slice(0, -2), A[i]) && isBe(A[i + 1])) go(i + 2, j + 1, 0, 'eq2');
  }
  const ops = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    const b = B[i][j];
    const a = D0.slice(b.i, i).filter(Boolean).join(' '), mm = M.slice(b.j, j).join(' ');
    if (b.op === 'eq' || b.op === 'eq2') ops.push({ op: 'eq', a, m: mm });
    else if (b.op === 'ins') ops.push({ op: 'ins', a, kind: SMALL.has(bare(A[b.i])) ? 'small' : 'big' });
    else if (b.op === 'del') ops.push({ op: 'del', m: mm, kind: SMALL.has(bare(mm)) ? 'small' : 'big' });
    else ops.push({ op: 'sub', a, m: mm, kind: b.op });
    i = b.i; j = b.j;
  }
  return { ops: ops.reverse(), cost: D[n][m] };
}

// Is the target word (or an accepted form) in the answer? Inflections and irregular forms count, and so do
// split forms: "turn the TV down" uses "turn down", "make your bed" uses "make the bed".
// loose: a more general or a British form also counts ("turn on the fan" for "ceiling fan", "turn off the
// tap" for "faucet"); the sentence then differs from the model, so it is "almost" at best and the marked-up
// answer shows the word to use. A form that means something else never counts.
const wordLike = (a, w) => same(a, w) || sameLemma(a, w) || (w.length >= 4 && a.startsWith(w.slice(0, Math.max(3, w.length - 1))));
export function usesWord(A, word, loose = false) {
  const general = loose ? (word.rel || []).filter(r => r[1] !== 'o').map(r => r[0]) : [];
  const forms = [word.en, ...(word.alt || []), ...general].map(sentTokens).filter(f => f.length);
  return forms.some(f => {
    const core = f.filter(w => !SMALL.has(w));
    const need = core.length ? core : f;          // "it's on me": every word counts
    for (let k = 0; k < A.length; k++) {
      if (!wordLike(A[k], need[0])) continue;
      let pos = k, ok = true;
      for (let q = 1; q < need.length && ok; q++) {
        let found = -1;
        for (let r = pos + 1; r < A.length && r <= pos + 4; r++) if (wordLike(A[r], need[q])) { found = r; break; }
        if (found < 0) ok = false; else pos = found;
      }
      if (ok) return true;
    }
    return false;
  });
}
// "bed bed bed": a content word three times, or a short answer made of the same few words
const repeated = A => {
  const c = {}; for (const a of A) if (!SMALL.has(bare(a))) c[a] = (c[a] || 0) + 1;
  const top = Math.max(0, ...Object.values(c));
  return A.length >= 3 && (top >= 3 || (A.length <= 6 && new Set(A).size / A.length < 0.6));
};

// Another accepted form of the word (fridge for refrigerator) counts as the word itself: both sentences
// get the main form; shown keeps what the person typed, for the marked-up answer.
function canon(T, word) {
  const main = sentTokens(word.en);
  const forms = [word.en, ...(word.alt || [])].map(sentTokens).filter(f => f.length).sort((a, b) => b.length - a.length);
  const out = [], shown = [];
  for (let k = 0; k < T.length;) {
    const f = forms.find(f => f.every((x, q) => T[k + q] !== undefined && same(T[k + q], x)));
    if (f && f.join(' ') !== main.join(' ')) {
      main.forEach((x, q) => { out.push(x); shown.push(q === 0 ? T.slice(k, k + f.length).join(' ') : ''); });
      k += f.length;
    } else { out.push(T[k]); shown.push(T[k]); k++; }
  }
  return { T: out, shown };
}

export function checkSentence(answer, word, models, { free = false } = {}) {
  const { T: A, shown } = canon(sentTokens(answer), word);
  if (A.length === 0) return { verdict: 'empty', ok: false };
  const hasWord = usesWord(A, word, true);
  const rep = repeated(A);
  let best = null;
  for (const model of models) {
    const M = canon(sentTokens(model), word).T;
    if (!M.length) continue;
    const { ops, cost } = alignSentence(A, M, shown);
    const needWord = usesWord(M, word, true) ? hasWord : true;   // a model without the word cannot ask for it
    // a word in another place ("put back the milk" for "put the milk back") is one difference, not two;
    // an article in the wrong place is two (one missing, one extra)
    for (const o of ops) if (o.op === 'ins' && !o.moved && !DET.has(bare(o.a))) {
      const d = ops.find(x => x.op === 'del' && !x.moved && bare(x.m) === bare(o.a));
      if (d) { o.moved = d.moved = true; o.kind = 'small'; d.kind = null; }
    }
    const diffs = ops.filter(o => o.op !== 'eq');
    const n = { small: 0, typo: 0, big: 0 };
    for (const o of diffs) if (o.kind) n[o.kind]++;
    const minor = n.small + n.typo, allow = M.length >= 8 ? 3 : 2;
    let verdict, reason = null;
    if (!diffs.length) verdict = 'exact';
    else if (needWord && !rep && ((n.big === 0 && minor <= allow) || (n.big === 1 && minor === 0))) verdict = 'close';
    else {
      verdict = 'wrong';
      const bagA = A.map(bare).sort().join(' '), bagM = M.map(bare).sort().join(' ');
      reason = rep ? 'repeat' : !needWord ? 'missing-word' : bagA === bagM ? 'order' : A.length * 2 < M.length ? 'short' : 'many';
    }
    const rank = { exact: 0, close: 1, wrong: 2 }[verdict];
    const sim = Math.max(0, Math.round(100 * (1 - cost / Math.max(A.length, M.length))));
    if (!best || rank < best.rank || (rank === best.rank && cost < best.cost))
      best = { rank, cost, verdict, reason, model, ops, counts: n, sim };
  }
  if (!best) return { verdict: 'wrong', reason: 'many', hasWord, ok: false };
  // immersion: the learner writes a sentence of their own; offline we can only check its shape
  if (free && best.verdict === 'wrong' && hasWord && !rep && A.length >= 4 && new Set(A).size >= 3)
    return { verdict: 'own', reason: null, hasWord, model: best.model, sim: best.sim, ops: null, counts: best.counts, ok: true, checked: false };
  const { rank, cost, ...out } = best;
  return { ...out, hasWord, ok: best.verdict !== 'wrong', checked: true };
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
