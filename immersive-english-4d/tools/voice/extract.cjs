// Lists every fixed English text the app sends to speak(), per room, exactly as the app builds it.
// Run from the app folder with a local server on PORT:  ROOMS=kitchen OUT=texts.json node tools/voice/extract.cjs
// THREE_DIR: a local copy of three (node_modules/three), served in place of the CDN.
// Output: { common: [...], rooms: { room: [...] }, b: { room: [...] } }; b = texts said by the second
// voice (example sentences in the Write-what-you-hear exercise, speak(en, { speaker: 1 })).
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
const THREE_DIR = process.env.THREE_DIR, PORT = process.env.PORT || 8767, ROOMS = (process.env.ROOMS || '').split(',').filter(Boolean);
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.route('https://cdn.jsdelivr.net/npm/three@0.186.1/**', route => { const rel = new URL(route.request().url()).pathname.replace('/npm/three@0.186.1/', '').replace(/\.min\.js$/, '.js'); route.fulfill({ path: path.join(THREE_DIR, rel), contentType: 'text/javascript' }); });
  await ctx.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
  const p = await ctx.newPage();
  await p.goto(`http://localhost:${PORT}/`);
  await p.waitForFunction(() => window.__ie4d?.store && document.querySelector('#tabs'));
  const all = await p.evaluate(async () => {
    const vocab = await (await fetch('data/vocab.json')).json();
    const { ROOMS, MISSIONS } = await import('./js/rooms.js');
    const { DID } = await import('./js/didsay.js');
    const objW = Object.fromEntries(Object.values(await (await fetch('data/objects.json')).json()).flat());
    return { rooms: ROOMS.map(r => r.id), vocab, MISSIONS, DID, objW };
  });
  const rooms = ROOMS.length ? ROOMS : all.rooms;
  const out = {}, outB = {};
  const add = (room, t) => { if (!t) return; t = String(t).trim(); if (!t) return; (out[room] = out[room] || new Set()).add(t); };
  const describe = d => { d = d.replace(/\.$/, ''); if (/^(a|an|the)\b/i.test(d)) return [`Show me ${d}.`, `Find ${d}.`]; if (/^(you|it)\b/i.test(d)) return [`Find this: ${d}.`]; if (/^one of\b/i.test(d)) return [`Find ${d}.`]; return [`Find the ${d}.`]; };
  for (const room of rooms) {
    for (const w of all.vocab.filter(w => w.room === room)) {
      add(room, w.en); (w.ex || []).forEach(e => { add(room, e[0]); (outB[room] = outB[room] || new Set()).add(e[0].trim()); }); (w.col || []).forEach(c => add(room, c));
      // the find-it sentences exist only for words that name an object (Practice.nameable)
      if (w.obj && all.objW[w.obj] === w.id) describe(w.def).forEach(x => add(room, x));
    }
    for (const m of all.MISSIONS[room] || []) for (const s of m.steps || []) add(room, s.say);
    for (const it of all.DID[room] || []) { add(room, it.say); add(room, it.did[0]); }
    await p.evaluate(r => { location.hash = '#room-' + r; }, room);
    await p.waitForFunction(r => window.__ie4d.engine?.room && !document.getElementById('loading') && location.hash === '#room-' + r, room, { timeout: 60000 });
    const acts = await p.evaluate(async () => {
      const E = window.__ie4d.engine, vocab = await (await fetch('data/vocab.json')).json(), W = Object.fromEntries(vocab.map(w => [w.id, w])), res = [];
      for (const o of E.room.objects) for (const [k, a] of Object.entries(o.acts || {})) {
        if (a.hidden || !a.labels) continue;
        const w = W[o.w];
        for (const lab of a.labels) res.push(a.full ? lab : `${lab} ${o.say || 'the ' + (w ? w.en : o.w)}`);
      }
      for (const o of E.room.objects) { const w = W[o.w]; if (w) res.push(`This is ${o.say || 'the ' + w.en}.`, `That's the ${w.en}.`); }
      return res;
    });
    acts.forEach(x => add(room, x));
  }
  const common = ['Mission complete! Great job.', 'What did you just do?', 'This is my American English voice.', 'How fast should I talk?', 'Tap something first, then ask me.'];
  const arr = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [...v]]));
  const res = { common, rooms: arr(out), b: arr(outB) };
  fs.writeFileSync(process.env.OUT, JSON.stringify(res, null, 1));
  for (const [k, v] of Object.entries(res.rooms)) console.log(k, v.length, v.reduce((a, b) => a + b.length, 0));
  await b.close();
})();
