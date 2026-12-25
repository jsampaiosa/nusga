// End-to-end tests in Chromium with iPhone emulation (Playwright).
// Run: python3 -m http.server 8765 (in the project folder), then: node tests/e2e.cjs
// Covers: every view on 3 iPhone sizes (no sideways overflow), every room and place (every object
// tapped, every action run), every mission completed, typed/spoken commands, full practice
// sessions (typing, listening, speaking with a mocked recognizer), immersion mode,
// persistence after reload, and the in-Claude path (mocked sample/db/user capabilities).
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:8765/index.html';
const OUT = process.env.OUT || '/tmp';
const results = []; let failed = 0;
const ok = (name, cond, info = '') => { results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`); if (!cond) failed++; };

// Fake speech recognizer: answers with window.__say (or the sentence on screen).
const SR_MOCK = `
  window.webkitSpeechRecognition = window.SpeechRecognition = class {
    start() { setTimeout(() => {
      const text = window.__say ?? (document.querySelector('.say')?.textContent || '');
      this.onaudiostart && this.onaudiostart(); this.onspeechstart && this.onspeechstart();
      setTimeout(() => {
        const alt = { transcript: text, confidence: 0.91 }; const r = [alt]; r.isFinal = true;
        this.onresult && this.onresult({ resultIndex: 0, results: [r] });
        this.onspeechend && this.onspeechend(); this.onend && this.onend();
      }, 900);
    }, 50); }
    stop() {} abort() {}
  };`;
// Fake Claude runtime: sample (tutor), db + user (cloud save); no dictation, no tts (like the iPhone app).
const CLAUDE_MOCK = `
  window.__db = {}; window.__sampleCalls = 0;
  const sample = Object.freeze({ json: async (msgs) => { window.__sampleCalls++; window.__lastMsgs = msgs;
      const last = msgs[msgs.length - 1].content;
      return last.includes('I goed') ? { reply: 'Nice! What did you have for breakfast?', correction: { you_said: 'I goed', better: 'I went', why_en: 'Go is irregular: went.', why_pt: 'Go é irregular: went.', category: 'verb form' }, look_at: 'k_toaster' }
        : { reply: 'Good morning! What do you usually eat for breakfast?', correction: { you_said: '', better: '', why_en: '', why_pt: '', category: 'other' }, look_at: 'k_fridge' }; },
    limits: async () => ({ tools: false }) });
  const doc = p => ({ get: async () => { const v = window.__db[p]; return { exists: v !== undefined, data: () => v && JSON.parse(JSON.stringify(v)), metadata: { fromCache: false } }; },
                      set: async v => { window.__db[p] = JSON.parse(JSON.stringify(v)); } });
  const caps = { sample, db: Object.freeze({ doc }), user: Object.freeze({ id: async () => 'u1', isOwner: async () => true }), tts: null, dictation: null };
  window.claude = Object.freeze({ use: async n => (n in caps ? caps[n] : null) });`;

const THREE_DIR = process.env.THREE_DIR; // local copy of the three@0.186.1 npm package (offline test runs)
async function page(b, dev, init = '', { fresh = false } = {}) {
  const ctx = await b.newContext({ ...devices[dev] });
  if (THREE_DIR) await ctx.route('https://cdn.jsdelivr.net/npm/three@0.186.1/**', route => {
    const rel = new URL(route.request().url()).pathname.replace('/npm/three@0.186.1/', '').replace(/\.min\.js$/, '.js');
    route.fulfill({ path: require('path').join(THREE_DIR, rel), contentType: 'text/javascript' });
  });
  if (init) await ctx.addInitScript(init);
  const p = await ctx.newPage();
  p.errs = [];
  p.on('console', m => { if (m.type() === 'error' || (m.type() === 'warning' && !/GPU stall|ReadPixels|GL Driver/.test(m.text()))) p.errs.push(m.text()); });
  p.on('pageerror', e => p.errs.push('pageerror: ' + e.message));
  await p.goto(BASE);
  await p.waitForFunction(() => window.__ie4d?.store && document.querySelector('#tabs'));
  // the one-time guide and first-room help are tested on their own (fresh: true); elsewhere they would cover the screen
  if (!fresh) await p.evaluate(() => { window.__ie4d.store.change(s => { s.seen = { guide: 1, roomHelp: 1 }; }); });
  return p;
}
const overflow = p => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function driveSession(p, max = 60) {
  // answers every exercise correctly; returns counts by kind
  const seen = {};
  for (let n = 0; n < max; n++) {
    await p.waitForTimeout(250);
    const st = await p.evaluate(() => {
      const s = window.__ie4d.session; const ex = document.querySelector('.ex');
      if (!ex) return { kind: 'none' };
      if (ex.classList.contains('done')) return { kind: 'done' };
      const it = s?.items[s.i];
      const w = it?.w;
      return { kind: document.querySelector('.know') ? 'know' : document.querySelector('.intro') ? 'intro' : document.querySelector('.pics') ? 'pics' : document.querySelector('.mic') ? 'mic'
        : document.querySelector('.ex.compact') ? 'tap' : document.querySelector('textarea.answer') ? 'prod' : document.querySelector('.say') ? 'kbspeak' : document.querySelector('input.answer') ? 'type' : 'other',
        en: w?.en, id: w?.id, obj: w?.obj, ex: w?.ex?.map(e => e[0]), stage: it?.stage,
        // Produce asks for one example (shown in Portuguese): answer with that one
        prodEn: (() => { const pt = document.querySelector('.prompt-pt')?.textContent; const e = w?.ex?.find(x => x[1] === pt); return e ? e[0] : w?.ex?.[0]?.[0]; })() };
    });
    if (st.kind === 'done' || st.kind === 'none') return seen;
    seen[st.kind] = (seen[st.kind] || 0) + 1;
    if (st.kind === 'know') { await p.click('.answer-tools .btn'); continue; }
    if (st.kind === 'intro') { await p.click('.ex-actions .btn.primary'); continue; }
    if (st.kind === 'type') { await p.fill('input.answer', st.en); await p.click('.answer-row .btn.primary'); }
    else if (st.kind === 'prod') { await p.fill('textarea.answer', st.prodEn); await p.click('.answer-row .btn.primary'); }
    else if (st.kind === 'pics') { await p.waitForSelector('.pic-opt img', { timeout: 15000 }).catch(() => {}); await p.click(`.pic-opt[data-id="${st.id}"]`); }
    else if (st.kind === 'tap') { await p.evaluate(obj => window.__ie4d.session.handlePick(obj), st.obj); }
    else if (st.kind === 'mic') { await p.click('.mic'); await p.waitForSelector('.speech-result .verdict', { timeout: 8000 }); }
    else if (st.kind === 'kbspeak') { const say = await p.textContent('.say'); await p.fill('input.answer', say); await p.click('.answer-row .btn.primary'); await p.waitForSelector('.speech-result .verdict'); }
    else { results.push('INFO unknown exercise ' + JSON.stringify(st)); return seen; }
    await p.waitForTimeout(150);
    const good = await p.evaluate(() => !!document.querySelector('.verdict.ok'));
    if (!good) results.push(`INFO not-ok answer kind=${st.kind} word=${st.en} stage=${st.stage}: ` + (await p.evaluate(() => document.querySelector('.ex-fb, .speech-result')?.innerText?.slice(0, 160))));
    seen[st.kind + '_ok'] = (seen[st.kind + '_ok'] || 0) + (good ? 1 : 0);
    await p.click('.ex-actions .btn.primary');
  }
  return seen;
}

(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });

  // 1) every view on three iPhone sizes
  for (const dev of ['iPhone SE', 'iPhone 13', 'iPhone 14 Pro Max']) {
    const p = await page(b, dev, SR_MOCK);
    for (const v of ['home', 'words', 'progress', 'prefs']) {
      await p.evaluate(v => { location.hash = '#' + v; }, v); await p.waitForTimeout(500);
      ok(`${dev}: #${v} fits the screen`, (await overflow(p)) <= 0);
    }
    await p.evaluate(() => { location.hash = '#room-living'; });
    await p.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 40000 });
    await p.waitForTimeout(2800);
    ok(`${dev}: room fits the screen`, (await overflow(p)) <= 0);
    await p.screenshot({ path: `${OUT}/e2e-${dev.replace(/ /g, '')}-living.png` });
    ok(`${dev}: no console errors`, !p.errs.length, p.errs.slice(0, 3).join(' | '));
    await p.context().close();
  }

  // 1b) help: a ? on every screen explains its buttons, the guide explains stages and levels,
  //     the first room visit opens the room help once; the mission strip is compact and the panel folds away
  {
    const p = await page(b, 'iPhone 13', SR_MOCK, { fresh: true });
    // the permanent "How it works?" link on Home opens the guide tab
    await p.waitForSelector('#guide-link');
    await p.tap('#guide-link'); await p.waitForTimeout(150);
    const card = await p.evaluate(() => /Como funciona/.test(document.querySelector('.help .help-top h1')?.textContent || '') && /Os lugares, um por vez/.test(document.querySelector('.help-body').textContent));
    await p.tap('.help-top .icon-btn'); await p.waitForTimeout(100);
    const screens = {};
    for (const v of ['home', 'review', 'words', 'progress', 'prefs']) {
      await p.evaluate(v => { location.hash = '#' + v; }, v); await p.waitForTimeout(400);
      await p.tap('#help-btn'); await p.waitForTimeout(150);
      screens[v] = await p.evaluate(() => ({ n: document.querySelectorAll('.help .hitem').length, fits: document.documentElement.scrollWidth <= innerWidth }));
      await p.tap('.help-top .icon-btn'); await p.waitForTimeout(100);
    }
    await p.tap('#help-btn'); await p.tap('.help-tabs button:nth-child(2)'); await p.waitForTimeout(100);
    const guide = await p.evaluate(() => document.querySelector('.help-body').textContent);
    await p.tap('.help-top .icon-btn');
    await p.evaluate(() => { location.hash = '#home'; }); await p.waitForTimeout(300);
    const cardGone = await p.evaluate(() => !document.querySelector('.help') && !!document.querySelector('#plan-go'));
    // the room help opens a moment after the scene is up: wait for it (or long enough to be sure it stays closed)
    const enter = async r => {
      await p.evaluate(r => { location.hash = '#room-' + r; }, r);
      await p.waitForFunction(r => window.__ie4d.engine?.room && !document.getElementById('loading') && location.hash === '#room-' + r, r, { timeout: 40000 });
      await p.waitForSelector('.help .help-top h1', { timeout: 4000 }).catch(() => {});
      return p.evaluate(() => document.querySelector('.help .help-top h1')?.textContent || '');
    };
    const first = await enter('garden');
    const roomItems = await p.evaluate(() => document.querySelectorAll('.help .hitem').length);
    if (first) await p.tap('.help-top .icon-btn');
    const second = await enter('kitchen');
    await enter('garden');
    const strip = await p.evaluate(() => {
      window.__ie4d.startMission('ga-morning');
      const b = document.getElementById('mbanner').getBoundingClientRect(), sh = document.getElementById('sheet').getBoundingClientRect();
      return { h: Math.round(b.height), sheet: Math.round(sh.height), say: document.querySelector('#mbanner .say')?.textContent, btns: [...document.querySelectorAll('#mbanner button')].map(x => x.getAttribute('aria-label')) };
    });
    await p.tap('#room-help'); await p.waitForTimeout(150);
    const missionHelp = await p.evaluate(() => /Sair da missão/.test(document.querySelector('.help-body').textContent) && document.querySelector('.help .hsec h2:nth-of-type(1)') !== null);
    await p.tap('.help-top .icon-btn');
    await p.tap('#grip'); await p.waitForTimeout(250);
    const folded = await p.evaluate(() => ({ min: document.getElementById('bottom').classList.contains('min'), sheet: document.getElementById('sheet').offsetHeight, label: document.getElementById('grip').textContent }));
    await p.tap('#rtabs button:nth-child(2)'); await p.waitForTimeout(600);
    const restored = await p.evaluate(() => document.getElementById('sheet').offsetHeight > 0 && !document.getElementById('bottom').classList.contains('min'));
    ok('help: ? on every screen explains its buttons; the guide explains stages, reviews, XP and levels',
      card && cardGone && Object.values(screens).every(x => x.n >= 8 && x.fits) && /O plano de hoje: 4 passos/.test(guide) && /Quarto → Cozinha/.test(guide) && /1\. Compreender[\s\S]*2\. Lembrar/.test(guide) && /N2 = 120 XP/.test(guide) && /10 minutos/.test(guide),
      JSON.stringify({ card, cardGone, screens }));
    ok('help: the first room visit opens the room help once, with every button explained', /Ajuda · Jardim/.test(first) && roomItems >= 25 && second === '', JSON.stringify({ first, roomItems, second }));
    ok('mission strip: one compact row with named buttons; help covers it; the panel folds away and comes back',
      strip.h <= 64 && strip.sheet <= 130 && strip.say && strip.btns.join() === 'Repetir,Mostrar onde está,Sair da missão' && missionHelp && folded.min && folded.sheet === 0 && /Mostrar painel/.test(folded.label) && restored,
      JSON.stringify({ strip, missionHelp, folded, restored }));
    ok('help and mission strip: no console errors', !p.errs.length, p.errs.slice(0, 3).join(' | '));
    await p.context().close();
  }

  // 1c) today's plan: Home shows 4 numbered steps in one room; each step leads to the next
  {
    const p = await page(b, 'iPhone 13', SR_MOCK);
    const home = await p.evaluate(() => ({ h1: document.querySelector('h1')?.textContent, room: document.querySelector('.dplan-sel')?.value,
      steps: [...document.querySelectorAll('.dstep')].map(x => x.getAttribute('aria-label')), cur: document.querySelector('.dstep.cur')?.getAttribute('aria-label'),
      go: document.querySelector('#plan-go')?.textContent, goTop: Math.round(document.querySelector('#plan-go')?.getBoundingClientRect().bottom || 9999), tabsTop: Math.round(document.querySelector('#tabs').getBoundingClientRect().top) }));
    ok('plan: Home shows today\'s plan with 4 numbered steps, step 1 next, Continue above the tab bar',
      home.h1 === 'Plano de hoje' && home.room === 'bedroom' && home.steps.length === 4 && /^1\. Explorar/.test(home.steps[0]) && /^4\. Revisar/.test(home.steps[3]) && /^1\./.test(home.cur || '') && /Continuar: 1 · Explorar/.test(home.go) && home.goTop < home.tabsTop,
      JSON.stringify(home));
    await p.tap('#plan-go');
    await p.waitForFunction(() => window.__ie4d.engine?.room && !document.getElementById('loading') && location.hash === '#room-bedroom', null, { timeout: 40000 });
    await p.waitForSelector('.pline', { timeout: 8000 });
    const r1 = await p.evaluate(() => ({ line: document.querySelector('.pline')?.textContent, tabs: [...document.querySelectorAll('#rtabs button')].map(b => b.getAttribute('aria-label')) }));
    // step 1: five new things
    const r2 = await p.evaluate(async () => {
      const I = window.__ie4d; for (const o of I.engine.room.objects.slice(0, 5)) I.pick(o.id);
      await new Promise(r => setTimeout(r, 300));
      I.setSheet('explore'); await new Promise(r => setTimeout(r, 300));
      return { line: document.querySelector('.pline')?.textContent, next: document.querySelector('.pline button')?.textContent, tab1: document.querySelector('#rtabs button')?.getAttribute('aria-label') };
    });
    ok('plan: Continue opens the room on step 1; the tabs are numbered; 5 new things close step 1',
      /Passo 1 de 4/.test(r1.line) && r1.tabs.join('|') === '1. Explorar|2. Praticar|3. Missões|Conversar (extra)' && /Passo 1 feito/.test(r2.line) && /Próximo: 2 · Praticar/.test(r2.next) && r2.tab1 === '1. Explorar ✓',
      JSON.stringify({ r1, r2 }));
    // step 2: one practice round, then the summary offers step 3
    await p.tap('.pline button'); await p.waitForTimeout(500);
    const prSeen = await driveSession(p);
    const sum = await p.evaluate(() => document.querySelector('.next-step')?.textContent || '');
    await p.tap('.next-step'); await p.waitForTimeout(600);
    const onMissions = await p.evaluate(() => ({ line: document.querySelector('.pline')?.textContent, start: !!document.querySelector('.missions button'), tab2: document.querySelectorAll('#rtabs button')[1]?.getAttribute('aria-label') }));
    ok('plan: step 2 is one practice round; its summary has a button to step 3 (missions)',
      !!prSeen.intro && /Próximo: 3 · Missão/.test(sum) && /Passo 2 feito/.test(onMissions.line) && onMissions.tab2 === '2. Praticar ✓', JSON.stringify({ prSeen, sum, onMissions }));
    // step 3: one mission to the end (some words are due by now, so step 4 still has work)
    await p.evaluate(() => window.__ie4d.store.change(st => { for (const r of Object.values(st.words)) r.due = Date.now() - 1000; }));
    const mi = await p.evaluate(async () => {
      const { MISSIONS } = await import('./js/rooms.js'); const m = MISSIONS.bedroom[0], I = window.__ie4d;
      I.startMission(m.id);
      for (const st of m.steps) { await new Promise(r => setTimeout(r, 760)); I.engine.act(st.obj, st.act, st.val); }
      await new Promise(r => setTimeout(r, 600));
      return { done: !I.mission, line: document.querySelector('.pline')?.textContent, next: document.querySelector('.pline button')?.textContent, tab3: document.querySelectorAll('#rtabs button')[2]?.getAttribute('aria-label') };
    });
    ok('plan: step 3 is one mission; then the line points to step 4 (review)', mi.done && /Próximo: 4 · Revisar/.test(mi.next) && mi.tab3 === '3. Missões ✓', JSON.stringify(mi));
    // with nothing due, step 4 is shown as already done (Home said so at the start: "4. Revisar ✓")
    ok('plan: with nothing due, step 4 counts as done from the start', /4\. Revisar ✓/.test(home.steps[3]));
    // step 4: a review round, then the plan is done
    await p.tap('.pline button'); await p.waitForTimeout(700);
    const rvLine = await p.evaluate(() => ({ hash: location.hash, line: document.querySelector('.pline.page')?.textContent }));
    const rvSeen = await driveSession(p);
    const fin = await p.evaluate(() => document.querySelector('.next-step')?.textContent || '');
    await p.tap('.next-step'); await p.waitForTimeout(600);
    const after = await p.evaluate(() => ({ hash: location.hash, done: document.querySelector('.dplan-done')?.textContent, go: !!document.querySelector('#plan-go'), checks: [...document.querySelectorAll('.dstep.done')].length }));
    ok('plan: step 4 is one review round; then Home shows the plan complete with 4 ✓',
      rvLine.hash === '#review' && /Passo 4 de 4/.test(rvLine.line) && Object.keys(rvSeen).length > 0 && /Plano de hoje completo/.test(fin) && after.hash === '#home' && /completo/.test(after.done) && !after.go && after.checks === 4,
      JSON.stringify({ rvLine, rvSeen, fin, after }));
    // the room is kept until it is complete; another room can be picked on Home
    await p.selectOption('.dplan-sel', 'kitchen'); await p.waitForTimeout(400);
    const pick = await p.evaluate(() => ({ room: window.__ie4d.store.s.planRoom, cur: document.querySelector('.dstep.cur')?.getAttribute('aria-label'), go: document.querySelector('#plan-go')?.textContent }));
    ok('plan: the learner can switch today\'s room on Home', pick.room === 'kitchen' && /Cozinha/.test(pick.go || ''), JSON.stringify(pick));
    ok('plan: no console errors', !p.errs.length, p.errs.slice(0, 3).join(' | '));
    await p.context().close();
  }

  // 1d) "Já sei" was taken out: no test button, no "select several", no question before a new word.
  //     A word marked earlier keeps its "Já sabia" status and can still go back to practice.
  {
    const p = await page(b, 'iPhone 13', SR_MOCK);
    await p.evaluate(() => { location.hash = '#words'; }); await p.waitForTimeout(400);
    await p.fill('.search', 'pillow'); await p.waitForTimeout(200);
    await p.tap('.wrow .whead'); await p.waitForTimeout(200);
    const gone = await p.evaluate(() => ({ sel: !!document.querySelector('#sel-mode'), test: /Já sei · fazer o teste/.test(document.body.innerText), knowbox: !!document.querySelector('.knowbox') }));
    ok('Já sei removed: no "Selecionar várias", no "Já sei · fazer o teste" on a new word', !gone.sel && !gone.test && !gone.knowbox, JSON.stringify(gone));
    // a word marked before the change
    await p.evaluate(async () => { const srs = await import('./js/srs.js'); window.__ie4d.store.change(s => { s.words.pillow = srs.markKnown(s.words.pillow); }); location.hash = '#home'; });
    await p.waitForTimeout(300); await p.evaluate(() => { location.hash = '#words'; }); await p.waitForTimeout(400);
    await p.fill('.search', 'pillow'); await p.waitForTimeout(200);
    const tag = await p.evaluate(() => document.querySelector('.wrow .st')?.textContent);
    await p.tap('.wrow .whead'); await p.waitForTimeout(200);
    await p.tap('.knowbox .btn'); await p.waitForTimeout(300);
    const undone = await p.evaluate(() => ({ tag: document.querySelector('.wrow .st')?.textContent, pre: !!window.__ie4d.store.s.words.pillow?.pre }));
    ok('Já sei removed: a word marked earlier shows "Já sabia" and "Voltar a estudar" makes it new again', tag === 'Já sabia' && undone.tag === 'Nova' && !undone.pre, JSON.stringify({ tag, undone }));
    // Settings: the question is gone
    await p.evaluate(() => { location.hash = '#prefs'; }); await p.waitForTimeout(400);
    const prefs = await p.evaluate(() => /Perguntar se já sei/.test(document.body.innerText));
    ok('Já sei removed: Settings has no "Perguntar se já sei"', !prefs, String(prefs));
    // a new word in a round goes straight to its introduction
    await p.evaluate(() => { location.hash = '#room-kitchen'; });
    await p.waitForFunction(() => window.__ie4d.engine?.room && !document.getElementById('loading') && location.hash === '#room-kitchen', null, { timeout: 40000 });
    await p.waitForTimeout(1500);
    await p.evaluate(() => window.__ie4d.setSheet('practice')); await p.waitForTimeout(800);
    const first = await p.evaluate(() => ({ know: !!document.querySelector('.know'), intro: !!document.querySelector('.intro') }));
    ok('Já sei removed: a new word in a round is introduced straight away', !first.know && first.intro, JSON.stringify(first));
    ok('Já sei removed: no console errors', !p.errs.length, p.errs.slice(0, 3).join(' | '));
    await p.context().close();
  }

  // 2) all rooms, every object and action, every mission (iPhone 13, standalone)
  const p = await page(b, 'iPhone 13', SR_MOCK);
  const objects = await p.evaluate(() => fetch('data/objects.json').then(r => r.json()));
  for (const room of Object.keys(objects)) {
    await p.evaluate(r => { location.hash = '#room-' + r; }, room);
    await p.waitForFunction(r => window.__ie4d.engine?.room && !document.getElementById('loading') && location.hash === '#room-' + r, room, { timeout: 40000 });
    await p.waitForTimeout(2700);
    const r = await p.evaluate(async () => {
      const e = window.__ie4d.engine; const out = { n: e.room.objects.length, acts: 0, blocked: 0, cards: 0, errors: [] };
      for (const o of e.room.objects) {
        try { window.__ie4d.pick(o.id); if (document.querySelector('.card-obj')) out.cards++; } catch (err) { out.errors.push(o.id + ': ' + err.message); }
        for (const [k, a] of Object.entries(o.acts)) {
          if (a.hidden) continue;
          try { const okA = e.act(o.id, k); okA ? out.acts++ : out.blocked++; e.act(o.id, k, a.type === 'toggle' ? !o.st[k] : undefined, { instant: true }); } catch (err) { out.errors.push(`${o.id}.${k}: ${err.message}`); }
        }
      }
      await new Promise(r => setTimeout(r, 1200));
      out.stats = e.stats();
      return out;
    });
    ok(`${room}: ${r.n} objects (expected ${objects[room].length}) all open a card`, r.n === objects[room].length && r.cards === r.n, `cards ${r.cards}`);
    ok(`${room}: actions run without errors`, !r.errors.length, `${r.acts} run, ${r.blocked} blocked by a missing step (expected), ${r.errors.slice(0, 2).join(' | ')}`);
    results.push(`INFO ${room} perf: ${r.stats.calls} draw calls, ${r.stats.triangles} triangles, built in ${r.stats.buildMs} ms (quality ${r.stats.quality})`);
    const missions = await p.evaluate(r => (window.__ie4d.words(), Object.keys(window.__ie4d.store.s.missions), r), room);
    const ms = await p.evaluate(async r => {
      const { MISSIONS } = await import('./js/rooms.js');
      const out = [];
      for (const m of MISSIONS[r]) {
        window.__ie4d.startMission(m.id);
        const e = window.__ie4d.engine; let i = 0;
        for (const st of m.steps) {
          await new Promise(res => setTimeout(res, 760));
          e.act(st.obj, st.act, st.val);
          i++;
        }
        await new Promise(res => setTimeout(res, 300));
        out.push({ id: m.id, done: !window.__ie4d.mission && (window.__ie4d.store.s.missions[m.id]?.done || 0) > 0, at: window.__ie4d.mission?.i });
      }
      return out;
    }, room);
    for (const m of ms) ok(`${room}: mission ${m.id} can be completed`, m.done, m.done ? '' : `stopped at step ${m.at + 1}`);
    await p.screenshot({ path: `${OUT}/e2e-room-${room}.png` });
  }
  // commands
  await p.evaluate(() => { location.hash = '#room-kitchen'; });
  await p.waitForFunction(() => window.__ie4d.engine?.room && !document.getElementById('loading') && location.hash === '#room-kitchen', null, { timeout: 40000 });
  await p.waitForTimeout(2700);
  // Faça e diga: a whole round in the kitchen, done like a learner (what each action needs first, then the action),
  // with a present-tense answer once (refused, then right), the summary and the saved results
  await p.evaluate(() => window.__ie4d.setSheet('missions'));
  await p.waitForTimeout(200);
  const fdCard = await p.evaluate(() => !!document.querySelector('.fd-card button'));
  await p.evaluate(() => document.querySelector('.fd-card button')?.click());
  const fd = { steps: [], card: fdCard };
  const PREP = { k_milk: [['k_fridge', 'open', true]], k_eggs: [['k_fridge', 'open', true]], k_bowl: [['k_cabinet1', 'open', true]], k_plate: [['k_dishwasher', 'open', true]],
    k_glass: [['k_fridge', 'open', true], ['k_milk', 'take', true]], k_pan: [['k_stove', 'on', true]], k_burner: [['k_stove', 'on', true]],
    k_spatula: [['k_stove', 'on', true], ['k_pan', 'fry']], k_sink: [['k_faucet', 'on', true]], k_door: [['k_knob', 'lock', false]] };
  for (let k = 0; k < 6; k++) {
    const it = await p.evaluate(() => { const d = window.__ie4d.did; if (!d || d.phase !== 'do') return null; const i = d.items[d.i]; return { id: i.id, objs: i.objs, a: i.a, v: i.v, did: i.did, b: i.b, p: i.p }; });
    if (!it) break;
    await p.evaluate(({ it, PREP }) => {
      const E = window.__ie4d.engine;
      for (const [o, a, v] of PREP[it.objs[0]] || []) { const ob = E.obj(o); if (v === undefined || ob.st[a] !== v) E.act(o, a, v); }
      E.act(it.objs.find(x => E.obj(x)), it.a, it.v);
    }, { it, PREP });
    await p.waitForFunction(() => document.querySelector('#sheet input[placeholder="I …"]'), null, { timeout: 8000 }).catch(() => {});
    const answers = k === 0 && it.b !== it.p ? [it.did[0].replace(new RegExp('\\b' + it.p + '\\b'), it.b), it.did[0]] : [it.did[0]];
    const fbs = [];
    for (const a of answers) {
      await p.fill('#sheet input[placeholder="I …"]', a).catch(() => {});
      await p.evaluate(() => [...document.querySelectorAll('#sheet .btn.primary')].find(b => /Verificar|Check|Tentar|Try/.test(b.textContent))?.click());
      await p.waitForTimeout(150);
      fbs.push(await p.evaluate(() => document.querySelector('#sheet .verdict')?.className || ''));
    }
    fd.steps.push({ id: it.id, n: answers.length, fbs });
    await p.evaluate(() => [...document.querySelectorAll('#sheet .btn.primary')].pop()?.click());
    await p.waitForTimeout(300);
  }
  await p.waitForTimeout(300);
  Object.assign(fd, await p.evaluate(() => ({ sum: !!document.querySelector('.fd-sum'), left: !!window.__ie4d.did, rounds: window.__ie4d.store.s.did?.rounds?.kitchen?.done || 0, saved: Object.keys(window.__ie4d.store.s.did?.items || {}).length })));
  await p.screenshot({ path: `${OUT}/e2e-do-and-say.png` });
  ok('faça e diga: the card is in the kitchen missions', fd.card);
  ok('faça e diga: six actions done and answered in the past', fd.steps.length === 6 && fd.steps.every(x => /ok/.test(x.fbs.at(-1))), JSON.stringify(fd.steps));
  ok('faça e diga: a present-tense answer is refused, then the past is accepted', fd.steps[0] && (fd.steps[0].n === 1 || (/bad/.test(fd.steps[0].fbs[0]) && /ok/.test(fd.steps[0].fbs[1]))), JSON.stringify(fd.steps[0]));
  ok('faça e diga: summary shown and results saved', fd.sum && !fd.left && fd.rounds === 1 && fd.saved === 6, JSON.stringify({ sum: fd.sum, left: fd.left, rounds: fd.rounds, saved: fd.saved }));
  const cmd = await p.evaluate(async () => {
    const I = window.__ie4d, e = I.engine, out = {};
    e.act('k_fridge', 'open', false, { instant: true });
    I.runCommand('Open the fridge'); out.open = e.obj('k_fridge').st.open;
    I.runCommand('please close the refrigerator'); out.close = !e.obj('k_fridge').st.open;
    I.runCommand('turn on the stove'); out.stove = !!e.obj('k_stove').st.on;
    I.runCommand('switch off the stove'); out.stoveOff = !e.obj('k_stove').st.on;
    I.pick('k_kettle'); I.runCommand('what is this?'); out.what = true;
    I.runCommand('turn it on'); out.it = !!e.obj('k_kettle').st.on;
    I.runCommand('go to the bathroom'); out.go = location.hash;
    return out;
  });
  ok('commands: open/close/turn on/off/it/what is this', cmd.open && cmd.close && cmd.stove && cmd.stoveOff && cmd.it, JSON.stringify(cmd));
  ok('commands: go to another room', cmd.go === '#room-bathroom');
  await p.waitForFunction(() => window.__ie4d.engine?.room && !document.getElementById('loading'), null, { timeout: 40000 });

  // 3) practice inside a room (bathroom): introductions, typing, listening (tap in 3D), speaking (mocked mic)
  await p.waitForTimeout(2600);
  await p.evaluate(() => window.__ie4d.setSheet('practice'));
  let seen = await driveSession(p);
  ok('room practice: session runs to the end', !!seen.intro, JSON.stringify(seen));
  // 4) review across rooms, several rounds so the later stages appear
  await p.evaluate(() => { location.hash = '#home'; }); await p.waitForTimeout(500);
  const before = await p.evaluate(() => Object.keys(window.__ie4d.store.s.words).length);
  const agg = {};
  for (let round = 0; round < 4; round++) {
    await p.evaluate(() => { const s = window.__ie4d.store; s.change(st => { for (const r of Object.values(st.words)) r.due = Date.now() - 1000; }); });
    await p.evaluate(() => { location.hash = '#review'; }); await p.waitForTimeout(600);
    seen = await driveSession(p);
    for (const [k, v] of Object.entries(seen)) agg[k] = (agg[k] || 0) + v;
    await p.evaluate(() => { location.hash = '#home'; }); await p.waitForTimeout(300);
  }
  ok('review: all four stages reached (typing, pictures, writing, speaking)', agg.type && agg.pics && agg.prod && agg.mic, JSON.stringify(agg));
  const st = await p.evaluate(() => { const s = window.__ie4d.store.s; const sk = { rec: 0, comp: 0, prod: 0, speak: 0 }; for (const r of Object.values(s.words)) for (const k in sk) sk[k] += r.sk[k] > 0 ? 1 : 0; return { words: Object.keys(s.words).length, xp: s.profile.xp, day: Object.values(s.days)[0], sk }; });
  ok('progress recorded (words, XP, day counters, skills per stage)', st.words > before && st.xp > 0 && st.day.ex > 0 && st.sk.speak > 0 && st.sk.prod > 0, JSON.stringify(st));
  // wrong answer + confusion + automatic error review
  await p.evaluate(() => { location.hash = '#review'; }); await p.waitForTimeout(600);
  const wrong = await p.evaluate(async () => {
    const I = window.__ie4d; const s = I.session;
    s.run([{ w: I.words().find(w => w.id === 'pillow'), stage: 'rec' }]);
    await new Promise(r => setTimeout(r, 300));
    document.querySelector('input.answer').value = 'blanket';
    document.querySelector('.answer-row .btn.primary').click();
    await new Promise(r => setTimeout(r, 200));
    return { confused: !!document.querySelector('.confusion'), requeued: s.items.length === 2, conf: I.store.s.words.pillow?.conf };
  });
  ok('wrong answer: confusion detected, recorded and the word comes back in the session', wrong.confused && wrong.requeued && wrong.conf?.blanket === 1, JSON.stringify(wrong));
  // Check with an empty field: a message above the field (the phone keyboard covers what is below it);
  // Check sits beside the field and Hint / I don't know above it
  const empty = await p.evaluate(async () => {
    const I = window.__ie4d; const s = I.session;
    s.run([{ w: I.words().find(w => w.id === 'pillow'), stage: 'rec' }]);
    await new Promise(r => setTimeout(r, 200));
    const row = document.querySelector('.answer-row'), field = row.querySelector('.answer'), go = row.querySelector('.btn.primary');
    go.click();
    await new Promise(r => setTimeout(r, 100));
    const nudge = document.querySelector('.nudge'), tools = document.querySelector('.answer-tools');
    const fr = field.getBoundingClientRect(), gr = go.getBoundingClientRect();
    return { nudge: nudge?.textContent || '', nudgeAbove: !!nudge && nudge.getBoundingClientRect().bottom <= fr.top + 1, besides: Math.abs(gr.top - fr.top) < 8 && gr.left >= fr.right,
      toolsAbove: !!tools && tools.getBoundingClientRect().bottom <= fr.top + 1, recorded: !!document.querySelector('.ex-fb .verdict') };
  });
  ok('empty answer: a message above the field, nothing recorded; Check beside the field, other buttons above it', empty.nudge && empty.nudgeAbove && empty.besides && empty.toolsAbove && !empty.recorded, JSON.stringify(empty));
  // pictures for review: the first picture of a call used to be framed on the wrong spot (blank)
  const pics = await p.evaluate(async () => {
    const { Engine } = await import('./js/engine.js');
    const drawn = async src => { if (!src) return 0; const img = new Image(); img.src = src; await img.decode(); const c = document.createElement('canvas'); c.width = c.height = 48; const g = c.getContext('2d'); g.drawImage(img, 0, 0, 48, 48); const d = g.getImageData(0, 0, 48, 48).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 160) n++; return Math.round(n / 23.04); };
    const a = await Engine.thumbs('bathroom', ['ba_toilet'], 128), b = await Engine.thumbs('garage', ['g_engine', 'g_headlights'], 128), c = await Engine.thumbs('kitchen', ['k_magnet'], 128);
    return { toilet: await drawn(a.ba_toilet), engine: await drawn(b.g_engine), magnet: c.k_magnet === null ? 'none' : await drawn(c.k_magnet) };
  });
  ok('review pictures: first picture drawn, hidden parts shown, unreadable ones left out', pics.toilet >= 15 && pics.engine >= 15 && pics.magnet === 'none', JSON.stringify(pics));
  // a picture opens in 3D: drawn at the screen's own resolution, zooms toward the fingers, closes cleanly
  await p.evaluate(() => { const I = window.__ie4d; I.session.run([{ w: I.words().find(w => w.id === 'toilet'), stage: 'rec' }]); });
  await p.waitForSelector('.pic.zoomable img', { timeout: 30000 });
  await p.locator('.pic.zoomable').tap();
  await p.waitForFunction(() => window.__ie4d.viewer?.ctl, null, { timeout: 30000 });
  await p.waitForTimeout(400);
  const vbox = await p.locator('.viewer-gl').boundingBox();
  const v0 = await p.evaluate(() => { const c = document.querySelector('.viewer-gl'), s = window.__ie4d.viewer.ctl.state(); return { w: c.width, want: Math.round(c.clientWidth * Math.min(devicePixelRatio, 3)), d: s.dist / s.fitD }; });
  const shown = await p.evaluate(() => Math.round(window.__ie4d.viewer.ctl.coverage() * 100));
  // pinch outward with two fingers left of the centre: closer, and the spot between the fingers moves into view
  const cdp = await p.context().newCDPSession(p);
  const tx = vbox.x + vbox.width * 0.3, ty = vbox.y + vbox.height * 0.4;
  const touch = (type, ps) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: ps.map(([x, y], i) => ({ x, y, id: i + 1 })) });
  await touch('touchStart', [[tx - 20, ty], [tx + 20, ty]]);
  for (let k = 1; k <= 8; k++) { await touch('touchMove', [[tx - 20 - k * 10, ty], [tx + 20 + k * 10, ty]]); await p.waitForTimeout(16); }
  await touch('touchEnd', []);
  await p.waitForTimeout(300);
  const v1 = await p.evaluate(() => { const c = window.__ie4d.viewer.ctl, s = c.state(); return { d: s.dist / s.fitD, cover: Math.round(c.coverage() * 100) }; });
  await p.locator('.viewer-top .icon-btn').tap(); await p.waitForTimeout(300);
  const gone = await p.evaluate(() => !document.querySelector('.viewer') && !window.__ie4d.viewer && !!document.querySelector('.ex .answer'));
  ok('3D picture: opens full screen at the screen\'s resolution, pinch zooms in, closes back to the exercise',
    v0.w === v0.want && Math.abs(v0.d - 1) < 0.01 && shown >= 8 && v1.d < 0.6 && v1.cover > shown && gone, JSON.stringify({ v0, shown, d1: +v1.d.toFixed(2), cover1: v1.cover, gone }));
  // "I don't know" in the state of IMG_0259 (hint used, Check tapped with nothing typed): the answer shows,
  // the keyboard is closed and the answer and Next are brought into view above the tab bar
  await p.evaluate(() => { const I = window.__ie4d; I.session.run([{ w: I.words().find(w => w.id === 'toilet'), stage: 'rec' }]); });
  await p.waitForSelector('#view .answer-tools .btn', { timeout: 30000 });
  await p.locator('#view .answer-tools .btn').first().tap();
  const hint1 = await p.evaluate(() => document.querySelector('#view .hintbox')?.textContent);
  await p.locator('#view .answer-row .btn.primary').tap();
  await p.locator('#view .answer-tools .btn').nth(1).tap();
  await p.waitForTimeout(900);
  const gaveUp = await p.evaluate(() => {
    const seen = e => { if (!e) return false; const r = e.getBoundingClientRect(), tabs = document.querySelector('#tabs').getBoundingClientRect().top; const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.top >= 0 && r.bottom <= tabs + 1 && (t === e || e.contains(t)); };
    return { verdict: document.querySelector('#view .ex-fb .verdict')?.textContent || '', word: document.querySelector('#view .ex-fb .wordline b')?.textContent, nextSeen: seen(document.querySelector('#view .ex-actions .btn.primary')), typing: /input|textarea/i.test(document.activeElement?.tagName) };
  });
  ok('"I don\'t know": first hint says what the thing is; the answer and Next show above the tab bar, keyboard closed',
    hint1 === 'vaso sanitário' && gaveUp.word === 'toilet' && gaveUp.nextSeen && !gaveUp.typing, JSON.stringify({ hint1, ...gaveUp }));
  // 5) persistence after reload
  await p.waitForTimeout(1200);
  const saved = await p.evaluate(() => Object.keys(window.__ie4d.store.s.words).length);
  await p.reload(); await p.waitForFunction(() => window.__ie4d?.store);
  const after = await p.evaluate(() => Object.keys(window.__ie4d.store.s.words).length);
  ok('progress survives a reload', after === saved && after > 0, `${saved} → ${after}`);
  // 6) immersion mode: English-only interface
  await p.evaluate(() => { location.hash = '#home'; }); await p.waitForTimeout(300);
  await p.click('.mode button:last-child'); await p.waitForTimeout(400);
  const imm = await p.evaluate(() => ({ lang: document.documentElement.lang, tabs: [...document.querySelectorAll('#tabs span')].map(s => s.textContent), h1: document.querySelector('h1').textContent }));
  ok('immersion mode switches the interface to English', imm.lang === 'en' && imm.tabs.includes('Words') && /Today's plan/.test(imm.h1), JSON.stringify(imm));
  await p.evaluate(() => { location.hash = '#words'; }); await p.waitForTimeout(400);
  const ptVisible = await p.evaluate(() => /travesseiro/.test(document.querySelector('.wordlist').innerText));
  ok('immersion mode hides Portuguese translations', !ptVisible);
  const sdk = await p.evaluate(async () => { const { Anthropic } = await import('./vendor/anthropic.min.js'); const c = new Anthropic({ apiKey: 'test', dangerouslyAllowBrowser: true }); return typeof c.beta.messages.create === 'function' && typeof Anthropic.AuthenticationError === 'function'; });
  ok('standalone tutor: the Anthropic SDK loads in the browser', sdk);
  ok('standalone run: no console errors', !p.errs.length, p.errs.slice(0, 4).join(' | '));
  await p.context().close();

  // 7) inside Claude (mocked runtime): tutor via `sample`, cloud save via `db`, keyboard dictation fallback
  const c = await page(b, 'iPhone 13', CLAUDE_MOCK);
  await c.waitForTimeout(800);
  await c.evaluate(() => { location.hash = '#room-kitchen'; });
  await c.waitForFunction(() => window.__ie4d.engine?.room && !document.getElementById('loading'), null, { timeout: 40000 });
  await c.waitForTimeout(2600);
  await c.evaluate(() => window.__ie4d.setSheet('talk'));
  await c.click('.talk .btn.primary');
  await c.waitForSelector('.msg.bot:not(.typing)');
  await c.fill('.talk textarea', 'Yesterday I goed to the kitchen and made toast');
  await c.click('.talk .cmdbar button[type=submit]');
  await c.waitForSelector('.msg.fix');
  const tut = await c.evaluate(() => ({ calls: window.__sampleCalls, errors: window.__ie4d.store.s.errors.length, firstHasRules: window.__lastMsgs[0].content.includes('American English tutor'), scene: window.__lastMsgs[0].content.includes('k_fridge'), hint: !!document.querySelector('.msg.bot .chip-btn') }));
  ok('tutor (inside Claude): conversation, correction shown and logged, room context sent', tut.calls === 2 && tut.errors === 1 && tut.firstHasRules && tut.scene && tut.hint, JSON.stringify(tut));
  await c.screenshot({ path: `${OUT}/e2e-tutor.png` });
  await c.evaluate(() => window.__ie4d.setSheet('practice'));
  const kb = await driveSession(c, 40);
  ok('inside Claude on iPhone: a practice session runs', kb.intro > 0, JSON.stringify(kb));
  // Speak inside Claude on iPhone = keyboard dictation: the app says it checks only the words, grades it
  // 2 at most and keeps it out of the Speaking score (it never heard the voice)
  await c.evaluate(() => { location.hash = '#review'; });
  await c.waitForFunction(() => window.__ie4d.session && document.querySelector('.ex'), null, { timeout: 20000 });
  await c.evaluate(() => { const s = window.__ie4d.session; const W = s.ctx.wordsById; s.items = [{ w: W.faucet, stage: 'speak' }, { w: W.bathtub, stage: 'speak' }]; s.i = 0; s.show(); });
  await c.waitForSelector('.kb-note');
  const kbNote = await c.$eval('.kb-note', e => e.textContent);
  const kbs = await driveSession(c, 6);
  const kbRec = await c.evaluate(() => { const w = window.__ie4d.store.s.words; const r = [w.faucet, w.bathtub];
    return { su: r.map(x => x?.su || 0), sv: r.map(x => x?.sv || 0), grade: r.map(x => x?.hist?.slice(-1)[0]), speak: r.map(x => x?.sk?.speak || 0) }; });
  await c.evaluate(() => { location.hash = '#progress'; }); await c.waitForTimeout(500);
  const kbProg = await c.evaluate(() => /2 frases pelo ditado do teclado/.test(document.querySelector('#view, main, body').innerText));
  ok('keyboard dictation: says it does not hear the voice, grade 2 at most, outside the Speaking score',
    /não ouve sua pronúncia/.test(kbNote) && kbs.kbspeak === 2 && kbs.kbspeak_ok === 2 && kbRec.su.every(n => n === 1) && kbRec.sv.every(n => n === 0)
      && kbRec.grade.every(g => g === 2) && kbRec.speak.every(n => n > 0) && kbProg, JSON.stringify({ kbs, kbRec, kbProg }));
  await c.waitForTimeout(1500);
  const cloud = await c.evaluate(() => ({ state: window.__ie4d.store.cloud, docs: Object.keys(window.__db), key: JSON.stringify(window.__db['data/users/u1/profile'] || {}).includes('sk-ant') }));
  ok('cloud save writes the private per-user documents', cloud.state === 'on' && cloud.docs.includes('data/users/u1/profile') && cloud.docs.some(d => d.includes('words-kitchen')) && !cloud.key, JSON.stringify(cloud));
  ok('Claude run: no console errors', !c.errs.length, c.errs.slice(0, 4).join(' | '));
  await c.context().close();

  await b.close();
  console.log(results.join('\n'));
  console.log(`\n${failed ? failed + ' FAILED' : 'ALL PASSED'}`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); console.log(results.join('\n')); process.exit(2); });
