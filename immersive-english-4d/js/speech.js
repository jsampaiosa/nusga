// Speech in and out.
// TTS: the browser's own American English voices (Web Speech API, free, offline, rate control),
//      or Claude voices when the app runs inside Claude and the person picks them.
// STT: 1) Web Speech recognition (Safari/Chrome when the page is opened directly),
//      2) Claude `dictation` capability (inside Claude, Chromium/desktop only),
//      3) fallback: the phone keyboard's own dictation key typing into a text field.
import { duck } from './sound.js';

const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
let voices = [], chosen = null, claudeTts = null, useClaude = false, dictation = null;
const PREF = ['Samantha', 'Ava', 'Allison', 'Susan', 'Zoe', 'Nicky', 'Evan', 'Aaron', 'Joelle', 'Nathan', 'Google US English', 'Microsoft Aria', 'Microsoft Jenny', 'Microsoft Guy', 'Alex'];

function loadVoices() {
  if (!synth) return [];
  const all = synth.getVoices() || [];
  const us = all.filter(v => /en[-_]US/i.test(v.lang));
  const rank = v => { const i = PREF.findIndex(p => v.name.includes(p)); return (i < 0 ? 50 : i) - (/enhanced|premium|natural|neural/i.test(v.name) ? 20 : 0) + (v.localService ? 0 : 1); };
  voices = us.sort((a, b) => rank(a) - rank(b));
  return voices;
}
if (synth) { loadVoices(); try { synth.addEventListener('voiceschanged', loadVoices); } catch (e) { synth.onvoiceschanged = loadVoices; } }

export function listVoices() { loadVoices(); return voices.map(v => v.name); }
export function setVoice(name) { loadVoices(); chosen = voices.find(v => v.name === name) || null; }
export function setClaudeTts(t, on) { claudeTts = t; useClaude = !!(t && on); }
export const ttsAvailable = () => !!(synth || claudeTts);
export const hasSystemVoices = () => { loadVoices(); return voices.length > 0; };

let baseRate = 0.95;
export const setRate = r => { baseRate = r; };
let speaking = 0;
const CLAUDE_VOICES = ['airy', 'buttery', 'glassy', 'rounded'];

// ---------- recorded voice ----------
// Fixed texts (words, examples, mission steps, action buttons) were recorded beforehand with an
// open-source neural voice (Kokoro, Apache-2.0; tools/voice). audio/index.json maps each text,
// exactly as the app says it, to a clip in a pack (audio/<pack>.json = {"a": [base64 MP3, ...]}).
// Packs load when a room opens; a text with no clip, or whose pack is not ready within 1.2 s,
// is spoken by the voice below instead.
const REC = { on: true, idx: null, idxP: null, packs: {}, urls: new Map(), el: null, unlocked: false, seq: 0 };
const recKey = t => String(t).replace(/\s+/g, ' ').trim();
function recIndex() {
  return REC.idxP ||= fetch('audio/index.json').then(r => (r.ok ? r.json() : null)).then(j => (REC.idx = j)).catch(() => null);
}
function recPack(name) {
  return REC.packs[name] ||= fetch(`audio/${name}.json`).then(r => r.json()).then(j => j.a)
    .catch(() => { delete REC.packs[name]; return null; });
}
export function setRecorded(on) { REC.on = !!on; if (REC.on) recIndex(); }
export const recordedOn = () => REC.on;
// load a room's clips (and the shared ones) in the background, one pack after another so the
// first ones are ready soon; a clip needed now starts its own pack at once
let queue = Promise.resolve();
export function prefetchRoom(room) {
  if (!REC.on) return;
  recIndex().then(ix => {
    if (!ix?.rooms[room]) return; // a room with no recordings loads nothing
    for (const n of [...(ix.rooms.common || []), ...ix.rooms[room]]) queue = queue.then(() => recPack(n));
  });
}
async function clipUrl(text, speaker) {
  const ix = await recIndex(); if (!ix) return null;
  const k = recKey(text), e = (speaker && ix.b?.[k]) || ix.t[k];
  if (!e) return null;
  const id = e.join(':');
  if (REC.urls.has(id)) return REC.urls.get(id);
  const pack = await recPack(ix.packs[e[0]]); const b64 = pack?.[e[1]];
  if (!b64) return null;
  const bin = atob(b64), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([u8], { type: 'audio/mpeg' }));
  REC.urls.set(id, url);
  return url;
}
const within = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
function audioEl() { return REC.el ||= Object.assign(new Audio(), { preload: 'auto' }); }
// iPhone plays audio only after a tap has started it once: play a short silence on the first tap,
// on the same element every clip uses, so clips started later from timers also play
function silentUrl() {
  const n = 480, b = new DataView(new ArrayBuffer(44 + n * 2)), w = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, 24000, true); b.setUint32(28, 48000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); w(36, 'data'); b.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}
function unlock() {
  if (REC.unlocked || !REC.on) return;
  REC.unlocked = true;
  const a = audioEl(); if (!a.paused) return;
  a.src = silentUrl(); a.play().catch(e => { if (e?.name === 'NotAllowedError') REC.unlocked = false; });
}
if (typeof window !== 'undefined') window.addEventListener('pointerdown', unlock, { capture: true, passive: true });

function begin(onend) {
  speaking++; duck(true);
  let over = false;
  return () => { if (over) return; over = true; speaking = Math.max(0, speaking - 1); if (!speaking) duck(false); onend && onend(); };
}
// speaker: index of a different voice (listening practice with "different people")
export function speak(text, opts = {}) {
  if (!text) return Promise.resolve();
  stopSpeaking();
  const lang = opts.lang || 'en-US';
  if (!REC.on || !lang.startsWith('en')) return speakTts(text, opts);
  const my = REC.seq;
  return within(clipUrl(text, opts.speaker), 1200).catch(() => null).then(url => {
    if (my !== REC.seq) return;
    if (!url) return speakTts(text, opts);
    const done = begin(opts.onend);
    let failed = false;
    const a = audioEl();
    return new Promise(res => {
      let t = 0;
      const fin = () => { clearTimeout(t); a.onended = a.onerror = a.onpause = null; done(); res(); };
      a.onended = a.onerror = a.onpause = fin;
      a.src = url;
      const r = opts.slow ? 0.7 : Math.max(0.7, Math.min(1.25, baseRate / 0.95));
      a.defaultPlaybackRate = a.playbackRate = r; a.preservesPitch = a.webkitPreservesPitch = true;
      t = setTimeout(fin, 20000);
      a.play().catch(() => { failed = true; a.onended = a.onerror = a.onpause = null; clearTimeout(t); res(); });
    }).then(() => { if (failed) { done(); if (my === REC.seq) return speakTts(text, { ...opts, onend: null }); } });
  });
}

function speakTts(text, { slow = false, speaker = 0, lang = 'en-US', onend } = {}) {
  const rate = slow ? 0.62 : baseRate;
  const done = begin(onend);
  if ((useClaude || (!voices.length && claudeTts)) && claudeTts && lang.startsWith('en')) {
    const voice = CLAUDE_VOICES[speaker % CLAUDE_VOICES.length];
    return claudeTts.speak(text, { voice, rate: Math.max(0.7, rate), language: 'en' }).catch(() => {}).finally(done);
  }
  if (!synth) { done(); return Promise.resolve(); }
  return new Promise(res => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang; u.rate = rate; u.pitch = 1;
    if (lang.startsWith('en')) {
      loadVoices();
      const v = speaker ? voices[speaker % Math.max(1, voices.length)] : (chosen || voices[0]);
      if (v) u.voice = v;
    } else {
      const pt = (synth.getVoices() || []).find(v => /pt[-_]BR/i.test(v.lang)); if (pt) u.voice = pt;
    }
    let finished = false;
    const fin = () => { if (finished) return; finished = true; done(); res(); };
    u.onend = fin; u.onerror = fin;
    // safety: some mobile browsers never fire onend
    setTimeout(fin, 1500 + text.length * 110 / rate);
    try { synth.speak(u); } catch (e) { fin(); }
  });
}
export function stopSpeaking() {
  REC.seq++;
  try { if (REC.el && !REC.el.paused) REC.el.pause(); } catch (e) {}
  try { synth && synth.cancel(); } catch (e) {}
  try { claudeTts && claudeTts.stop(); } catch (e) {}
}

// ---------- speech to text ----------
const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
const inClaude = () => typeof window !== 'undefined' && !!window.claude?.use;
let srBlocked = false;

export function setDictation(d) { dictation = d; }
// Which engine will be used: 'web' | 'claude' | 'keyboard'
export function sttMode() {
  if (SR && !srBlocked && !inClaude()) return 'web';
  if (dictation) return 'claude';
  return 'keyboard';
}

// Listen once. Resolves {text, confidence, alternatives, durationMs, engine}
export function listen({ lang = 'en-US', maxMs = 9000, onPartial } = {}) {
  const mode = sttMode();
  if (mode === 'web') return listenWeb({ lang, maxMs, onPartial });
  if (mode === 'claude') return listenClaude({ maxMs, onPartial });
  return Promise.reject(Object.assign(new Error('no-stt'), { code: 'keyboard' }));
}
let activeRec = null;
function listenWeb({ lang, maxMs, onPartial }) {
  return new Promise((resolve, reject) => {
    const rec = new SR();
    activeRec = rec;
    rec.lang = lang; rec.interimResults = true; rec.maxAlternatives = 4; rec.continuous = false;
    let t0 = 0, tEnd = 0, final = null, alts = [], conf = null, interim = '';
    const timer = setTimeout(() => { try { rec.stop(); } catch (e) {} }, maxMs);
    rec.onspeechstart = () => { t0 = performance.now(); };
    rec.onspeechend = () => { tEnd = performance.now(); };
    rec.onaudiostart = () => { if (!t0) t0 = performance.now(); };
    rec.onresult = e => {
      let txt = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) { final = r[0].transcript; conf = r[0].confidence; alts = Array.from(r).slice(1).map(a => a.transcript); tEnd = tEnd || performance.now(); }
        else txt += r[0].transcript;
      }
      interim = txt; onPartial && onPartial(final || txt);
    };
    rec.onerror = e => {
      clearTimeout(timer);
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { srBlocked = true; reject(Object.assign(new Error(e.error), { code: 'keyboard' })); }
      else if (e.error === 'no-speech' || e.error === 'aborted') resolve({ text: '', confidence: null, alternatives: [], durationMs: null, engine: 'web' });
      else reject(Object.assign(new Error(e.error), { code: e.error }));
    };
    rec.onend = () => {
      clearTimeout(timer); activeRec = null;
      const dur = t0 && tEnd ? Math.max(0, tEnd - t0 - 250) : null;
      resolve({ text: final || interim || '', confidence: typeof conf === 'number' ? conf : null, alternatives: alts, durationMs: dur, engine: 'web' });
    };
    try { duck(true); rec.start(); } catch (e) { clearTimeout(timer); reject(e); }
  }).finally(() => duck(false));
}
function listenClaude({ maxMs, onPartial }) {
  return new Promise((resolve, reject) => {
    let text = '', t0 = performance.now(), off = [];
    const finish = () => { clearTimeout(timer); off.forEach(f => { try { f && f(); } catch (e) {} }); resolve({ text: text.trim(), confidence: null, alternatives: [], durationMs: null, engine: 'claude' }); };
    const timer = setTimeout(() => { dictation.stop().catch(() => {}).finally(finish); }, maxMs);
    try {
      off.push(dictation.onPartial(({ text: p }) => onPartial && onPartial((text + ' ' + p).trim())));
      off.push(dictation.onFinal(({ text: f }) => { text += ' ' + f; onPartial && onPartial(text.trim()); }));
      off.push(dictation.onState(({ state, reason }) => { if (state === 'idle' && performance.now() - t0 > 300) finish(); }));
    } catch (e) { /* listeners optional */ }
    dictation.start().catch(err => {
      clearTimeout(timer);
      if (err?.code === 'not_granted') dictation = null;
      reject(Object.assign(new Error('dictation'), { code: 'keyboard' }));
    });
  });
}
export function stopListening() {
  try { activeRec && activeRec.stop(); } catch (e) {}
  try { dictation && dictation.stop(); } catch (e) {}
}

// ---------- record & compare (direct browser only; blocked inside Claude's frame) ----------
export const canRecord = () => !inClaude() && !!(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== 'undefined';
export async function recordClip(ms = 4000) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const rec = new MediaRecorder(stream); const chunks = [];
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  const stopped = new Promise(r => (rec.onstop = r));
  rec.start(); setTimeout(() => rec.state !== 'inactive' && rec.stop(), ms);
  await stopped; stream.getTracks().forEach(t => t.stop());
  return URL.createObjectURL(new Blob(chunks, { type: rec.mimeType || 'audio/mp4' }));
}
