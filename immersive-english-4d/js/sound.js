// Procedural ambient sound with the Web Audio API: no audio files to download.
// Loops (water, rain, fridge hum, fan, washer…) and one-shots (door, click, flush…).
// Everything goes through a master gain that ducks while English is being spoken.

let ctx = null, master = null, bus = null, noiseBuf = null;
let enabled = true, volume = 0.6, ducked = false;
const loops = new Map();

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return ctx; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try { ctx = new AC(); } catch (e) { return null; }
  master = ctx.createGain(); master.gain.value = enabled ? volume : 0; master.connect(ctx.destination);
  bus = ctx.createDynamicsCompressor(); bus.connect(master);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return ctx;
}
export const audioReady = () => !!ctx;
const level = () => (enabled ? volume * (ducked ? 0.25 : 1) : 0);
export function setSound(on, vol) {
  enabled = on; if (vol != null) volume = vol;
  if (master) master.gain.setTargetAtTime(level(), ctx.currentTime, 0.1);
}
export function duck(on) { ducked = on; if (master) master.gain.setTargetAtTime(level(), ctx.currentTime, on ? 0.05 : 0.4); }

function noise(loop = true) { const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = loop; return s; }
function filt(type, freq, q = 1) { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f; }
function gain(v) { const g = ctx.createGain(); g.gain.value = v; return g; }
function osc(type, freq) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; return o; }
function lfo(target, rate, depth, type = 'sine') { const o = osc(type, rate), g = gain(depth); o.connect(g); g.connect(target); o.start(); return o; }

// ---------- loops ----------
const LOOP_DEFS = {
  water(out) { const n = noise(), f = filt('bandpass', 1400, 0.6), g = gain(0.22); n.connect(f); f.connect(g); g.connect(out); lfo(f.frequency, 7, 500, 'triangle'); n.start(); return [n]; },
  shower(out) { const n = noise(), f = filt('highpass', 900, 0.4), g = gain(0.2); n.connect(f); f.connect(g); g.connect(out); lfo(g.gain, 0.7, 0.04); n.start(); return [n]; },
  rain(out) {
    const n = noise(), f = filt('lowpass', 2600, 0.3), g = gain(0.16); n.connect(f); f.connect(g); g.connect(out); n.start();
    const n2 = noise(), f2 = filt('bandpass', 5200, 3), g2 = gain(0.03); n2.connect(f2); f2.connect(g2); g2.connect(out); lfo(g2.gain, 13, 0.03, 'square'); n2.start();
    return [n, n2];
  },
  fridge(out) { const o = osc('sawtooth', 58), f = filt('lowpass', 180, 1), g = gain(0.025); o.connect(f); f.connect(g); g.connect(out); o.start(); const n = noise(), nf = filt('lowpass', 400), ng = gain(0.012); n.connect(nf); nf.connect(ng); ng.connect(out); n.start(); return [o, n]; },
  hum(out) { const o = osc('sine', 120), g = gain(0.02); o.connect(g); g.connect(out); o.start(); return [o]; },
  aircon(out) { const n = noise(), f = filt('lowpass', 420, 0.4), g = gain(0.07); n.connect(f); f.connect(g); g.connect(out); n.start(); const o = osc('sine', 98), og = gain(0.01); o.connect(og); og.connect(out); o.start(); return [n, o]; },
  coffee(out) { const n = noise(), f = filt('bandpass', 650, 2.5), g = gain(0); n.connect(f); f.connect(g); g.connect(out); lfo(g.gain, 5.5, 0.07, 'square'); n.start(); const n2 = noise(), f2 = filt('lowpass', 300), g2 = gain(0.03); n2.connect(f2); f2.connect(g2); g2.connect(out); n2.start(); return [n, n2]; },
  fan(out) { const n = noise(), f = filt('lowpass', 700, 0.5), g = gain(0.09); n.connect(f); f.connect(g); g.connect(out); lfo(g.gain, 4.5, 0.03); n.start(); return [n]; },
  fire(out) {
    const n = noise(), f = filt('lowpass', 500), g = gain(0.08); n.connect(f); f.connect(g); g.connect(out); n.start();
    const c = noise(), cf = filt('highpass', 2500), cg = gain(0); c.connect(cf); cf.connect(cg); cg.connect(out); c.start();
    const pop = () => { if (!loops.has('fire')) return; const t = ctx.currentTime; cg.gain.setValueAtTime(0.25 * Math.random(), t); cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.05); setTimeout(pop, 80 + Math.random() * 500); };
    pop(); return [n, c];
  },
  washer(out) { const o = osc('triangle', 45), g = gain(0.05); o.connect(g); g.connect(out); o.start(); const n = noise(), f = filt('bandpass', 600, 1.5), ng = gain(0.06); n.connect(f); f.connect(ng); ng.connect(out); lfo(ng.gain, 0.8, 0.05); n.start(); return [o, n]; },
  spin(out) { const o = osc('sawtooth', 90), f = filt('lowpass', 500), g = gain(0.05); o.connect(f); f.connect(g); g.connect(out); o.start(); return [o]; },
  dryer(out) { const n = noise(), f = filt('lowpass', 350), g = gain(0.08); n.connect(f); f.connect(g); g.connect(out); lfo(g.gain, 1.1, 0.05, 'square'); n.start(); return [n]; },
  blender(out) { const o = osc('sawtooth', 160), f = filt('bandpass', 1100, 1.5), g = gain(0.05); o.connect(f); f.connect(g); g.connect(out); lfo(o.frequency, 9, 12); const n = noise(), nf = filt('bandpass', 2500, 1), ng = gain(0.05); n.connect(nf); nf.connect(ng); ng.connect(out); o.start(); n.start(); return [o, n]; },
  vacuum(out) { const n = noise(), f = filt('bandpass', 1300, 0.8), g = gain(0.1); n.connect(f); f.connect(g); g.connect(out); const o = osc('sine', 820), og = gain(0.015); o.connect(og); og.connect(out); n.start(); o.start(); return [n, o]; },
  drill(out) { const o = osc('sawtooth', 210), f = filt('bandpass', 900, 2), g = gain(0.06); o.connect(f); f.connect(g); g.connect(out); lfo(o.frequency, 30, 8); o.start(); return [o]; },
  mower(out) { const o = osc('sawtooth', 62), f = filt('lowpass', 900), g = gain(0.08); o.connect(f); f.connect(g); g.connect(out); lfo(o.frequency, 11, 4); o.start(); const n = noise(), nf = filt('bandpass', 1200), ng = gain(0.03); n.connect(nf); nf.connect(ng); ng.connect(out); n.start(); return [o, n]; },
  sprinkler(out) { const n = noise(), f = filt('highpass', 3000), g = gain(0); n.connect(f); f.connect(g); g.connect(out); lfo(g.gain, 9, 0.05, 'square'); n.start(); return [n]; },
  hairdryer(out) { const n = noise(), f = filt('bandpass', 1800, 0.7), g = gain(0.12); n.connect(f); f.connect(g); g.connect(out); const o = osc('sawtooth', 300), og = gain(0.01); o.connect(og); og.connect(out); o.start(); n.start(); return [n, o]; },
  microwave(out) { const o = osc('sine', 100), g = gain(0.04); o.connect(g); g.connect(out); o.start(); return [o]; },
  kettle(out) { const o = osc('sine', 1800), g = gain(0.0); o.connect(g); g.connect(out); g.gain.setTargetAtTime(0.03, ctx.currentTime, 3); lfo(o.frequency, 6, 40); o.start(); return [o]; },
  tv(out) { const n = noise(), f = filt('bandpass', 900, 3), g = gain(0.03); n.connect(f); f.connect(g); g.connect(out); lfo(f.frequency, 3, 400); n.start(); return [n]; },
  music(out) {
    const g = gain(0.05); g.connect(out); const notes = [261.6, 329.6, 392, 440, 392, 329.6, 293.7, 349.2]; let i = 0; const nodes = [];
    const tick = () => { if (!loops.has('music')) return; const t = ctx.currentTime, o = osc('triangle', notes[i++ % notes.length]), e = gain(0); o.connect(e); e.connect(g); e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(0.5, t + 0.03); e.gain.exponentialRampToValueAtTime(0.001, t + 0.9); o.start(t); o.stop(t + 1); setTimeout(tick, 450); };
    tick(); return nodes;
  },
  birds(out) {
    const chirp = () => {
      if (!loops.has('birds')) return;
      const t = ctx.currentTime, o = osc('sine', 2500 + Math.random() * 1500), g = gain(0); o.connect(g); g.connect(out);
      const n = 2 + Math.floor(Math.random() * 4);
      for (let k = 0; k < n; k++) { const s = t + k * 0.11; o.frequency.setValueAtTime(3200 + Math.random() * 1200, s); o.frequency.exponentialRampToValueAtTime(2000 + Math.random() * 800, s + 0.08); g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(0.05, s + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.09); }
      o.start(t); o.stop(t + n * 0.11 + 0.1);
      setTimeout(chirp, 600 + Math.random() * 2600);
    };
    chirp(); return [];
  },
  wind(out) { const n = noise(), f = filt('lowpass', 400), g = gain(0.04); n.connect(f); f.connect(g); g.connect(out); lfo(g.gain, 0.15, 0.03); lfo(f.frequency, 0.1, 200); n.start(); return [n]; },
  city(out) { const n = noise(), f = filt('lowpass', 250), g = gain(0.025); n.connect(f); f.connect(g); g.connect(out); n.start(); return [n]; },
  clock(out) {
    const tick = () => { if (!loops.has('clock')) return; one('tick'); setTimeout(tick, 1000); };
    tick(); return [];
  },
  drip(out) {
    const d = () => { if (!loops.has('drip')) return; const t = ctx.currentTime, o = osc('sine', 1200), g = gain(0); o.connect(g); g.connect(out); o.frequency.setValueAtTime(1400, t); o.frequency.exponentialRampToValueAtTime(500, t + 0.06); g.gain.setValueAtTime(0.06, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08); o.start(t); o.stop(t + 0.1); setTimeout(d, 2500 + Math.random() * 4000); };
    d(); return [];
  },
};

export function loop(name, on) {
  if (!ctx || !LOOP_DEFS[name]) return;
  const has = loops.get(name);
  if (on && !has) {
    const out = gain(0); out.connect(bus);
    out.gain.setTargetAtTime(1, ctx.currentTime, 0.3);
    loops.set(name, { out, nodes: [] });
    try { loops.get(name).nodes = LOOP_DEFS[name](out) || []; } catch (e) { console.warn(e); }
  } else if (!on && has) {
    loops.delete(name);
    has.out.gain.setTargetAtTime(0, ctx.currentTime, 0.15);
    setTimeout(() => { for (const n of has.nodes) try { n.stop(); } catch (e) {} has.out.disconnect(); }, 800);
  }
}
export function stopAll() { for (const k of [...loops.keys()]) loop(k, false); }
export function setAmbience(names) {
  for (const k of [...loops.keys()]) if (!names.includes(k) && AMBIENT.has(k)) loop(k, false);
  for (const n of names) loop(n, true);
}
const AMBIENT = new Set(['rain', 'fridge', 'hum', 'birds', 'wind', 'city', 'clock', 'drip']);

// ---------- one-shots ----------
function env(node, a, peak, d) { const t = ctx.currentTime; node.gain.setValueAtTime(0.0001, t); node.gain.exponentialRampToValueAtTime(peak, t + a); node.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
function burst(fType, freq, q, peak, dur, delay = 0) {
  setTimeout(() => { if (!ctx) return; const n = noise(false), f = filt(fType, freq, q), g = gain(0); n.connect(f); f.connect(g); g.connect(bus); env(g, 0.005, peak, dur); n.start(); n.stop(ctx.currentTime + dur + 0.1); }, delay);
}
function tone(type, f1, f2, peak, dur, delay = 0) {
  setTimeout(() => { if (!ctx) return; const t = ctx.currentTime, o = osc(type, f1), g = gain(0); o.connect(g); g.connect(bus); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur); env(g, 0.01, peak, dur); o.start(t); o.stop(t + dur + 0.05); }, delay);
}
const ONE = {
  click: () => { burst('highpass', 3000, 1, 0.25, 0.03); tone('square', 1800, 0, 0.03, 0.02); },
  tick: () => burst('highpass', 5000, 2, 0.08, 0.015),
  door: () => { tone('sawtooth', 180, 110, 0.03, 0.5); burst('bandpass', 400, 2, 0.12, 0.4); burst('lowpass', 150, 1, 0.35, 0.12, 380); },
  doorClose: () => { burst('lowpass', 160, 1, 0.45, 0.15); burst('bandpass', 1200, 3, 0.08, 0.05, 20); },
  drawer: () => { burst('bandpass', 700, 1.5, 0.12, 0.35); burst('lowpass', 200, 1, 0.2, 0.08, 330); },
  step: () => burst('lowpass', 300 + Math.random() * 120, 1, 0.25, 0.09),
  flush: () => { const n = noise(false), f = filt('bandpass', 700, 0.5), g = gain(0); n.connect(f); f.connect(g); g.connect(bus); const t = ctx.currentTime; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.4, t + 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.6); f.frequency.exponentialRampToValueAtTime(250, t + 2.6); n.start(); n.stop(t + 2.7); },
  beep: () => { tone('square', 1600, 0, 0.05, 0.08); tone('square', 1600, 0, 0.05, 0.08, 160); tone('square', 1600, 0, 0.05, 0.08, 320); },
  alarm: () => { for (let i = 0; i < 6; i++) tone('square', 2000, 0, 0.05, 0.07, i * 140); },
  ding: () => { tone('sine', 1320, 0, 0.12, 1.2); tone('sine', 2640, 0, 0.03, 0.8); },
  pop: () => { burst('bandpass', 900, 2, 0.3, 0.06); tone('sine', 300, 120, 0.15, 0.12); },
  print: () => { for (let i = 0; i < 8; i++) burst('bandpass', 1500 + i * 50, 4, 0.08, 0.08, i * 140); },
  staple: () => { burst('highpass', 2500, 1, 0.35, 0.04); tone('square', 700, 300, 0.05, 0.05); },
  whoosh: () => { const n = noise(false), f = filt('bandpass', 400, 1), g = gain(0); n.connect(f); f.connect(g); g.connect(bus); const t = ctx.currentTime; f.frequency.exponentialRampToValueAtTime(2500, t + 0.4); env(g, 0.15, 0.15, 0.3); n.start(); n.stop(t + 0.6); },
  success: () => { tone('sine', 660, 0, 0.12, 0.18); tone('sine', 880, 0, 0.12, 0.25, 120); },
  error: () => { tone('triangle', 220, 180, 0.12, 0.25); },
  fanfare: () => { [523, 659, 784, 1047].forEach((f, i) => tone('triangle', f, 0, 0.12, 0.3, i * 120)); },
  pour: () => burst('bandpass', 900, 0.8, 0.15, 0.9),
  swing: () => { tone('sawtooth', 300, 420, 0.015, 0.4); tone('sawtooth', 420, 300, 0.015, 0.4, 900); },
  pump: () => { burst('bandpass', 1200, 1, 0.2, 0.25); burst('bandpass', 1200, 1, 0.2, 0.25, 450); },
  honk: () => { tone('square', 400, 0, 0.06, 0.35); tone('square', 500, 0, 0.05, 0.35); },
  sweep: () => { burst('highpass', 1800, 0.5, 0.1, 0.25); burst('highpass', 1800, 0.5, 0.1, 0.25, 350); },
  key: () => { for (let i = 0; i < 6; i++) burst('highpass', 3500, 2, 0.12, 0.02, i * 90 + Math.random() * 40); },
  ring: () => { for (let i = 0; i < 2; i++) { tone('sine', 880, 0, 0.06, 0.4, i * 600); tone('sine', 1100, 0, 0.05, 0.4, i * 600); } },
  splash: () => burst('bandpass', 1100, 0.6, 0.25, 0.5),
  squeak: () => { tone('sine', 1100, 1700, 0.12, 0.12); tone('sine', 1300, 1900, 0.1, 0.1, 160); },
  spray: () => { burst('highpass', 4000, 0.7, 0.18, 0.18); burst('highpass', 4000, 0.7, 0.12, 0.12, 220); },
  coin: () => { tone('square', 988, 0, 0.05, 0.08); tone('square', 1319, 0, 0.05, 0.3, 80); },
  zip: () => { tone('sawtooth', 300, 1200, 0.03, 0.25); burst('highpass', 3000, 2, 0.06, 0.25); },
  chime: () => { [784, 988, 1175].forEach((f, i) => tone('sine', f, 0, 0.07, 0.6, i * 150)); },
  sizzle: () => { burst('highpass', 3500, 0.5, 0.12, 1.4); },
  meow: () => { tone('triangle', 560, 820, 0.07, 0.22); tone('triangle', 820, 470, 0.07, 0.38, 210); },
  buzz: () => { tone('sawtooth', 205, 232, 0.025, 0.8); tone('sawtooth', 210, 222, 0.02, 0.8, 60); },
  bark: () => { tone('sawtooth', 420, 260, 0.12, 0.12); tone('sawtooth', 440, 250, 0.12, 0.12, 220); },
  strum: () => { [196, 247, 294, 392, 494].forEach((f, i) => tone('triangle', f, 0, 0.06, 1.2, i * 35)); },
  kick: () => { tone('sine', 140, 60, 0.3, 0.15); burst('lowpass', 400, 1, 0.2, 0.08); },
  boing: () => { tone('sine', 180, 520, 0.14, 0.18); tone('sine', 520, 260, 0.1, 0.35, 170); },
  rattle: () => { for (let i = 0; i < 7; i++) burst('highpass', 4200, 3, 0.12, 0.03, i * 70 + Math.random() * 25); },
  whistle: () => { const t = ctx.currentTime, o = osc('sine', 2600), g = gain(0); o.connect(g); g.connect(bus); lfo(o.frequency, 28, 140); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.08, t + 0.03); g.gain.setValueAtTime(0.08, t + 0.5); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6); o.start(t); o.stop(t + 0.65); },
  roar: () => { tone('sawtooth', 120, 70, 0.1, 0.9); burst('lowpass', 500, 0.7, 0.2, 0.8); },
  sing: () => { [523, 587, 659, 587, 523].forEach((f, i) => tone('triangle', f, 0, 0.07, 0.3, i * 220)); },
  drum: () => { tone('sine', 120, 55, 0.3, 0.25); burst('lowpass', 600, 1, 0.18, 0.1); tone('sine', 120, 55, 0.25, 0.2, 260); burst('lowpass', 600, 1, 0.15, 0.08, 260); },
  piano: () => { [262, 330, 392, 523].forEach((f, i) => { tone('triangle', f, 0, 0.09, 0.9, i * 180); tone('sine', f * 2, 0, 0.02, 0.5, i * 180); }); },
  xylo: () => { [784, 880, 988, 1175, 1319].forEach((f, i) => tone('sine', f, 0, 0.1, 0.35, i * 130)); },
  toot: () => { tone('square', 466, 0, 0.05, 0.25); tone('square', 622, 0, 0.05, 0.45, 260); },
  flute: () => { [784, 880, 988].forEach((f, i) => { tone('sine', f, 0, 0.07, 0.4, i * 300); burst('bandpass', f * 2, 6, 0.02, 0.35, i * 300); }); },
  violin: () => { [440, 494, 554].forEach((f, i) => tone('sawtooth', f, 0, 0.025, 0.55, i * 420)); },
  choo: () => { for (let i = 0; i < 4; i++) burst('bandpass', 1500, 1, 0.16, 0.12, i * 200); tone('triangle', 587, 0, 0.05, 0.45, 850); tone('triangle', 740, 0, 0.05, 0.45, 850); },
  siren: () => { for (let i = 0; i < 3; i++) { tone('square', 700, 1000, 0.035, 0.32, i * 650); tone('square', 1000, 700, 0.035, 0.32, i * 650 + 330); } },
  tumble: () => { for (let i = 0; i < 6; i++) { burst('bandpass', 900 + Math.random() * 900, 2, 0.16, 0.06, i * 85 + Math.random() * 30); } burst('lowpass', 250, 1, 0.25, 0.12, 520); },
};
export function one(name) { if (!ctx || !ONE[name]) return; try { ONE[name](); } catch (e) { /* ignore */ } }
