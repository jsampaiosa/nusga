// Immersive English 4D — app shell: routing, home, rooms (3D), practice, missions, tutor,
// words, progress and settings. Everything runs in the browser; see README for what needs
// permissions or outside services.
import { ROOMS, roomById, MISSIONS, allMissions } from './rooms.js';
import { Store, today } from './store.js';
import { t, setLang, getLang } from './i18n.js';
import * as srs from './srs.js';
import * as game from './game.js';
import * as speech from './speech.js';
import * as sound from './sound.js';
import { normalize } from './scoring.js';
import { Tutor, MODELS, tutorError, CATEGORIES } from './tutor.js';
import { Practice, diffView } from './practice.js';
import { DID, checkDid, pickRound, pastRule } from './didsay.js';
import { openHelp, helpOpen } from './help.js';
import * as plan from './plan.js';
import { thisIs } from './phrases.js';
import { h, clear, fill, icon, toast, pct } from './ui.js';

const $ = s => document.querySelector(s);
let W = [], byId = {}, objW = {}, OBJ = {};
let store, tutor, claudeTts = null, dictationOn = false;
const S = () => store.s;
const imm = () => S().settings.mode === 'immersion';
const L = (pt, en) => (imm() ? en : pt);

// ---------------- boot ----------------
async function boot() {
  try {
    const [v, o] = await Promise.all([fetch('data/vocab.json').then(r => r.json()), fetch('data/objects.json').then(r => r.json())]);
    W = v; OBJ = o;
  } catch (e) {
    $('#view').textContent = 'Could not load the word list. Reload the page.'; return;
  }
  byId = Object.fromEntries(W.map(w => [w.id, w]));
  for (const list of Object.values(OBJ)) for (const [id, w] of list) objW[id] = w;
  store = new Store(ROOMS.map(r => r.id), byId);
  store.loadLocal();
  tutor = new Tutor({ getKey: () => S().settings.apiKey, getModel: () => S().settings.tutorModel || MODELS[0].id });
  applySettings();
  store.on(() => {
    // A newer profile from the cloud can switch the mode: re-apply it so the whole UI uses one language.
    if ((imm() ? 'en' : 'pt') !== getLang()) { applySettings(); relayout(); return; }
    renderTop(); if (current === 'home' && !homeDirty) { homeDirty = true; requestAnimationFrame(() => { homeDirty = false; if (current === 'home') render(); }); } });
  document.addEventListener('pointerdown', () => { sound.initAudio(); sound.setSound(S().settings.sound, S().settings.volume); }, { once: true });
  // iPhone: closing the keyboard can leave the page scrolled. Nothing scrolls in the room, and a scrolled page
  // makes taps land beside the buttons, so put it back once no field has focus.
  const unscroll = () => setTimeout(() => {
    if (!document.body.classList.contains('in-room') || /input|textarea/i.test(document.activeElement?.tagName || '')) return;
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
  }, 150);
  document.addEventListener('focusout', unscroll);
  window.visualViewport?.addEventListener('resize', unscroll);
  buildShell();
  window.addEventListener('hashchange', route);
  route();
  connectClaude();
  if (!window.claude?.use) window.addEventListener('load', () => setTimeout(connectClaude, 1200), { once: true });
}
let homeDirty = false;

async function connectClaude() {
  const c = window.claude;
  if (!c?.use || connectClaude.done) return;
  connectClaude.done = true;
  tutor.inClaude = true;
  tutor.attachClaude(c).then(() => { if (talkOpen) renderTalk(); if (current === 'prefs') render(); });
  c.use('tts').then(x => { claudeTts = x; speech.setClaudeTts(x, S().settings.claudeVoice); if (current === 'prefs') render(); }).catch(() => {});
  c.use('dictation').then(d => { if (d) { speech.setDictation(d); dictationOn = true; } }).catch(() => {});
  store.connectCloud(c);
}

function applySettings() {
  const st = S().settings;
  setLang(st.mode === 'immersion' ? 'en' : 'pt');
  document.documentElement.lang = st.mode === 'immersion' ? 'en' : 'pt-BR';
  speech.setVoice(st.voice); speech.setRate(st.rate); speech.setRecorded(st.recVoice !== false);
  speech.setClaudeTts(claudeTts, st.claudeVoice);
  sound.setSound(st.sound, st.volume);
}
// applySettings runs before the change is announced, so listeners already see the new language.
function setting(k, v) { store.change(s => { s.settings[k] = v; applySettings(); }); }

// ---------------- notifications ----------------
const queue = [];
function notify(msg, kind = '') { queue.push([msg, kind]); if (queue.length === 1) pump(); }
function pump() { if (!queue.length) return; const [m, k] = queue[0]; toast(m, k); setTimeout(() => { queue.shift(); pump(); }, 2200); }

// ---------------- progress bookkeeping ----------------
function commit({ word, stage, grade, ms, hints, confusedWith, ctxIndex, unverified }) {
  const lv0 = game.levelFromXp(S().profile.xp).level;
  store.change(s => {
    const prev = s.words[word.id];
    const first = !prev || (!prev.ok && !prev.bad);
    const rec = srs.review(prev, { grade, stage, ms, hints, confusedWith, unverified });
    if (ctxIndex != null) rec.ctx = ctxIndex;
    s.words[word.id] = rec;
    const d = store.day();
    d.ex++; if (grade > 1) d.ok++;
    if (first && grade > 1) { d.newW++; s.profile.xp += game.XP.newWord; }
    if (stage === 'comp' && grade > 1) d.listen++;
    if (stage === 'speak') d.speak++;
    if (stage === 'prod') d.prod++;
    s.profile.xp += grade >= 3 ? game.XP.correct : grade === 2 ? game.XP.hint : 0;
    if (stage === 'speak' && grade > 1 && !unverified) s.profile.xp += game.XP.speak - game.XP.correct;
  });
  afterProgress(lv0);
}
function afterProgress(lv0 = game.levelFromXp(S().profile.xp).level) {
  const msgs = [];
  store.change(s => {
    if (game.updateStreak(s)) { s.profile.xp += game.XP.goal; msgs.push([L('Meta do dia batida! +40 XP', "Daily goal reached! +40 XP"), 'gold']); }
    const ch = challenges(s);
    const d = store.day();
    for (const c of ch.list) if (!ch.done.includes(c.id) && (d[c.metric] || 0) >= c.n) {
      ch.done.push(c.id); s.profile.xp += game.XP.challenge;
      msgs.push([`${L('Desafio concluído', 'Challenge done')}: ${game.challengeText(c, getLang())} +${game.XP.challenge} XP`, 'gold']);
    }
    const sum = srs.summarize(W, s.words);
    const roomMastered = ROOMS.some(r => W.filter(w => w.room === r.id).every(w => ['known', 'pre'].includes(srs.status(s.words[w.id]))));
    const expertOk = W.filter(w => w.lv === 4 && s.words[w.id]?.ok).length;
    for (const id of game.checkBadges(s, { missionCount: allMissions().length, known: sum.known, roomMastered, expertOk })) {
      const b = game.BADGES.find(x => x.id === id); msgs.push([`${t('badgeNew')}: ${imm() ? b.en : b.pt}`, 'gold']);
    }
  });
  const lv1 = game.levelFromXp(S().profile.xp).level;
  if (lv1 > lv0) msgs.unshift([`${t('levelUp')} ${t('level')} ${lv1}`, 'gold']);
  msgs.forEach(([m, k]) => notify(m, k));
  if (msgs.length) sound.one('fanfare');
}
function challenges(s = S()) {
  const d = today();
  if (s.challenges.day !== d || !Array.isArray(s.challenges.list) || typeof s.challenges.list[0] !== 'object') {
    s.challenges = { day: d, list: game.dailyChallenges(d, { tutor: !!tutor?.provider() }), done: [] };
  }
  s.challenges.done ||= [];
  return s.challenges;
}
function logError(c) {
  store.change(s => { s.errors.push({ t: Date.now(), you: c.you_said, better: c.better, why: imm() ? c.why_en : c.why_pt, why_en: c.why_en, why_pt: c.why_pt, cat: c.category }); s.errors = s.errors.slice(-60); });
}

// ---------------- thumbnails (pictures of objects for reviews outside the rooms) ----------------
const thumbCache = {}; let thumbChain = Promise.resolve(); let EngineMod = null;
async function engineModule() { return (EngineMod ||= await import('./engine.js')); }
function thumbs(room, ids) {
  const need = ids.filter(id => id && !(id in thumbCache));
  if (!need.length) return Promise.resolve(Object.fromEntries(ids.map(id => [id, thumbCache[id]])));
  thumbChain = thumbChain.then(async () => {
    const still = need.filter(id => !(id in thumbCache));
    if (!still.length) return;
    try { const { Engine } = await engineModule(); Object.assign(thumbCache, await Engine.thumbs(room, still, 320)); }
    catch (e) { console.warn('thumbnails unavailable', e); for (const id of still) thumbCache[id] = null; }
  });
  return thumbChain.then(() => Object.fromEntries(ids.map(id => [id, thumbCache[id]])));
}

// A review picture opened in 3D, full screen: the thing is drawn live, so it can be turned and zoomed
// at the screen's own resolution instead of enlarging a small image.
let viewer = null;
// named: false while the word's name is the answer (exercises, the "Já sei" test): the top bar then hides it.
function openViewer(w, { named = true } = {}) {
  if (viewer || !w?.obj) return;
  const back = document.activeElement;
  const stage = h('div', { class: 'viewer-stage' }, h('p', { class: 'viewer-msg' }, t('viewerLoading')));
  let ctl = null;
  const btn = (label, txt, fn, cls = '') => h('button', { class: 'btn ' + cls, 'aria-label': label, disabled: true, onclick: () => ctl && fn(ctl) }, txt);
  const tools = [btn(t('zoomOut'), '−', c => c.zoom(1.35), 'zoom-step'), btn(t('recenter'), t('recenter'), c => c.reset()), btn(t('zoomIn'), '+', c => c.zoom(1 / 1.35), 'zoom-step')];
  const closeBtn = h('button', { class: 'icon-btn', 'aria-label': t('close'), onclick: () => close() }, icon('close'));
  const el = h('div', { class: 'viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': named ? w.en : t('zoomPic') },
    h('div', { class: 'viewer-top' }, named ? h('div', { class: 'wordline' }, h('b', { lang: 'en' }, w.en), h('span', { class: 'ipa' }, `/${w.ipa}/`))
      : h('p', { class: 'viewer-q' }, L('Que objeto é este?', 'What is this?')), closeBtn),
    stage,
    h('div', { class: 'viewer-bar' }, tools),
    h('p', { class: 'viewer-tip' }, t('viewerTip')));
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  const close = () => {
    if (!viewer) return;
    viewer = null; ctl?.close(); ctl = null; el.remove();
    document.removeEventListener('keydown', onKey, true); window.removeEventListener('hashchange', close);
    if (back?.isConnected && !/input|textarea/i.test(back.tagName)) back.focus?.({ preventScroll: true });
  };
  viewer = { close, get ctl() { return ctl; } };
  document.addEventListener('keydown', onKey, true); window.addEventListener('hashchange', close);
  document.body.append(el);
  closeBtn.focus({ preventScroll: true });
  (async () => {
    try {
      const { Engine } = await engineModule();
      if (viewer?.close !== close) return;
      const c = await Engine.viewer(stage, w.room, w.obj);
      if (viewer?.close !== close) { c?.close(); return; }
      if (!c) throw new Error('nothing to show');
      ctl = c; stage.querySelector('.viewer-msg')?.remove();
      for (const b of tools) b.disabled = false;
    } catch (e) {
      console.warn('3D viewer unavailable', e);
      fill(stage, h('p', { class: 'viewer-msg' }, t('viewerFail')));
    }
  })();
}

// ---------------- shell ----------------
let current = '';
function buildShell() {
  const app = $('#app');
  fill(app, 
    h('header', { id: 'top' }),
    h('main', { id: 'view', tabindex: '-1' }),
    h('nav', { id: 'tabs', 'aria-label': 'Main' }));
  renderTop(); renderTabs();
}
function renderTop() {
  const top = $('#top'); if (!top) return;
  const lv = game.levelFromXp(S().profile.xp);
  const streak = game.currentStreak(S());
  fill(top, 
    h('a', { class: 'brand', href: '#home', 'aria-label': 'Immersive English 4D' }, h('b', { class: 'full' }, 'Immersive English'), h('b', { class: 'short' }, 'IE'), h('span', null, '4D')),
    h('div', { class: 'mode', role: 'group', 'aria-label': 'Mode' },
      h('button', { class: !imm() ? 'on' : '', 'aria-pressed': String(!imm()), onclick: () => switchMode('assisted') }, t('mAssist')),
      h('button', { class: imm() ? 'on' : '', 'aria-pressed': String(imm()), onclick: () => switchMode('immersion') }, t('mImm'))),
    h('div', { class: 'stats' },
      h('span', { class: 'streak', title: t('streak') }, icon('flame'), String(streak)),
      h('span', { class: 'lvl', title: `${t('level')} ${lv.level}` }, `${t('level')[0]}${lv.level}`, h('i', { class: 'meter' }, h('i', { style: { width: lv.pct + '%' } })))),
    h('button', { class: 'icon-btn help-btn', id: 'help-btn', 'aria-label': t('help'), title: t('help'), onclick: () => showHelp() }, icon('help')));
}
// Help for the screen in view; the "How it works" tab is the same everywhere.
function showHelp(tab) {
  const s = S();
  store.change(x => { (x.seen ||= {}).guide = x.seen.guide || Date.now(); });
  const r = inRoom && roomById(inRoom);
  return openHelp(inRoom ? 'room' : current, { tab, place: r ? (imm() ? r.en : r.pt) : null, goal: s.settings.dailyGoal, newPer: s.settings.newPerSession, inMission: !!mission,
    onClose: () => { if (!inRoom && current === 'home') render(); } });
}
function switchMode(m) {
  if (S().settings.mode === m) return;
  setting('mode', m);
  relayout();
  notify(m === 'immersion' ? 'Full immersion: English only.' : 'Modo assistido: português como apoio.');
}
// Redraw everything that shows UI text (after a language change).
function relayout() {
  if (helpOpen()) helpOpen().close();
  renderTop(); renderTabs();
  if (inRoom) {
    renderRoomChrome();
    if (session) session.show();
    else if (sheetMode === 'card' && selected && engine?.obj(selected)) showCard(engine.obj(selected), wordOf(engine.obj(selected)));
    else setSheet(sheetMode === 'card' ? 'explore' : sheetMode);
    if (mission) showStep();
  } else if (current === 'review' && reviewSession) reviewSession.show();
  else render();
}
const TABS = [['home', 'home', 'home'], ['review', 'review', 'review'], ['words', 'book', 'words'], ['progress', 'chart', 'progress'], ['prefs', 'gear', 'prefs']];
function renderTabs() {
  const nav = $('#tabs'); if (!nav) return;
  fill(nav, ...TABS.map(([id, ic, k]) => h('a', { href: '#' + id, class: current === id ? 'on' : '', 'aria-current': current === id ? 'page' : null }, icon(ic), h('span', null, t(k)))));
}

function route() {
  const hsh = (location.hash || '#home').slice(1);
  if (hsh.startsWith('room-') && roomById(hsh.slice(5))) { openRoom(hsh.slice(5)); return; }
  if (inRoom) closeRoom();
  current = ['home', 'review', 'words', 'progress', 'prefs'].includes(hsh) ? hsh : 'home';
  renderTabs(); render();
  $('#view').scrollTop = 0; window.scrollTo(0, 0);
}
let reviewSession = null;
function render() {
  const v = $('#view'); if (!v) return;
  if (current !== 'review' && reviewSession) { reviewSession.destroy(); reviewSession = null; }
  ({ home: viewHome, review: viewReview, words: viewWords, progress: viewProgress, prefs: viewPrefs }[current] || viewHome)(v);
}

// ---------------- home ----------------
function viewHome(v) {
  const s = S(), d = s.days[today()] || {};
  const goal = s.settings.dailyGoal, done = d.ex || 0;
  const ch = challenges(s);
  const P = planNow();
  const r = roomById(P.room), rp = plan.roomProgress(s, P.room, planInfo());
  const idx = ROOMS.findIndex(x => x.id === P.room);
  const next = P.steps.current;
  const roomSel = h('select', { class: 'dplan-sel', 'aria-label': L('Lugar de hoje', "Today's place"), onchange: e => setPlanRoom(e.target.value) },
    ROOMS.map((x, i) => h('option', { value: x.id, selected: x.id === P.room }, `${i + 1}. ${imm() ? x.en : `${x.pt} · ${x.en}`}${plan.roomProgress(s, x.id, planInfo()).complete ? ' ✓' : ''}`)));
  fill(v, 
    h('section', { class: 'hero' },
      h('div', { class: 'dplan' },
        h('div', { class: 'dplan-head' },
          h('div', null, h('h1', null, L('Plano de hoje', "Today's plan")), h('p', { class: 'muted' }, L('4 passos, nesta ordem · uns 15 min · ', '4 steps, in this order · about 15 min · '),
            h('button', { class: 'linkbtn', id: 'guide-link', onclick: () => showHelp('guide') }, L('Como funciona?', 'How it works?')))),
          h('div', { class: 'dgoal', title: t('todayGoal') }, goalRing(done, goal), h('small', null, `${done}/${goal}`))),
        h('div', { class: 'dplan-room' }, h('span', null, L('Lugar de hoje', "Today's place")), roomSel),
        h('p', { class: 'dplan-prog' }, rp.complete
          ? L(`Lugar ${idx + 1} de ${ROOMS.length} concluído ✓ Amanhã o plano passa para o próximo.`, `Place ${idx + 1} of ${ROOMS.length} complete ✓ Tomorrow the plan moves to the next one.`)
          : L(`Lugar ${idx + 1} de ${ROOMS.length} · ${rp.started}/${rp.words} palavras já praticadas · ${rp.missionsDone}/${rp.missions} missões`, `Place ${idx + 1} of ${ROOMS.length} · ${rp.started}/${rp.words} words practiced · ${rp.missionsDone}/${rp.missions} missions`)),
        h('ol', { class: 'dsteps' }, P.steps.list.map(st => h('li', null, stepButton(st, P, r)))),
        h('p', { class: 'dextra' }, icon('chat'), L('Extra, quando quiser: Conversar com o tutor dentro do lugar.', 'Extra, whenever you like: Talk with the tutor inside the place.')),
        next ? h('button', { class: 'btn primary big', id: 'plan-go', onclick: () => goStep(next.id, P.room) }, `${L('Continuar', 'Continue')}: ${next.n0} · ${stepTitle(next.id, r)}`, icon('back', 'fwd'))
          : h('p', { class: 'dplan-done' }, L('🎉 Plano de hoje completo! Se quiser mais: explore outro lugar, converse com o tutor ou faça mais uma revisão.', "🎉 Today's plan is done! If you want more: explore another room, talk with the tutor or review again."))),
      h('div', { class: 'plan-wrap' }, h('h2', { class: 'house-h' }, L('Sua casa', 'Your house')), floorPlan(P.room), h('p', { class: 'muted center small' }, L('Toque num cômodo para explorar livremente. O contorno marca o lugar de hoje.', 'Tap a room to explore freely. The outline marks today’s place.')),
        h('h2', { class: 'house-h' }, L('Fora de casa', 'Out and about')), floorPlan(P.room, 'out'))),
    h('section', { class: 'cards2' },
      h('div', { class: 'card' }, h('h2', null, t('daily')),
        h('ul', { class: 'goals' }, ch.list.map(c => {
          const val = Math.min(c.n, d[c.metric] || 0);
          return h('li', { class: ch.done.includes(c.id) ? 'done' : '' }, h('span', null, game.challengeText(c, getLang())), h('i', { class: 'meter' }, h('i', { style: { width: pct(val, c.n) + '%' } })), h('small', null, `${val}/${c.n}`));
        }))),
      h('div', { class: 'card' }, h('h2', null, t('weekly')),
        h('ul', { class: 'goals' }, game.weeklyGoals(s).map(g => h('li', { class: g.v >= g.n ? 'done' : '' }, h('span', null, imm() ? g.en : g.pt), h('i', { class: 'meter' }, h('i', { style: { width: pct(Math.min(g.v, g.n), g.n) + '%' } })), h('small', null, `${Math.min(g.v, g.n)}/${g.n}`)))))));
}
// ---------- today's plan (rules in plan.js) ----------
const ROOM_IDS = ROOMS.map(r => r.id);
const planInfo = () => ({ words: W, missions: MISSIONS });
function planLive(room) {
  const s = S(), seen = new Set(s.explored[room] || []);
  return {
    unexplored: (OBJ[room] || []).filter(([id]) => !seen.has(id)).length,
    canPractise: srs.buildQueue(W.filter(w => w.room === room), s.words, { room, size: 12, newLimit: s.settings.newPerSession }).length > 0,
    due: W.filter(w => srs.status(s.words[w.id]) === 'due').length,
  };
}
// Today's room and its steps (for `room`, or today's room). Sets today's room once a day.
function planNow(room) {
  if (!store.day().plan?.room || !roomById(store.day().plan.room)) store.change(s => { plan.todayRoom(s, store.day(), ROOM_IDS, planInfo()); });
  const today = store.day().plan.room, live = planLive(room || today);
  return { room: room || today, today, live, steps: plan.steps(store.day(), room || today, live) };
}
function setPlanRoom(id) {
  store.change(s => { plan.dayPlan(store.day()).room = id; s.planRoom = id; });
  if (inRoom) { renderRoomChrome(); if (sheetMode === 'explore') renderExplore($('#sheet')); } else render();
}
function bumpPlan(key, room) {
  store.change(() => { const p = plan.dayPlan(store.day()); if (key === 'review') p.review++; else p[key][room] = (p[key][room] || 0) + 1; });
}
const roomName = r => (imm() ? r.en : r.pt);
function stepTitle(id, r) {
  return { explore: L(`Explorar ${r ? '· ' + roomName(r) : ''}`, `Explore ${r ? '· ' + roomName(r) : ''}`), practice: L('Praticar', 'Practice'), mission: L('Missão', 'Mission'), review: L('Revisar', 'Review') }[id].trim();
}
function stepDesc(st, P) {
  const due = P.live.due;
  if (st.id === 'explore') return st.n === 0 ? L('Todos já descobertos ✓', 'All already discovered ✓') : L(`Toque em ${st.n} objetos novos.`, `Tap ${st.n} new things.`);
  if (st.id === 'practice') return st.empty ? L('Nada para praticar agora ✓', 'Nothing to practice now ✓') : L('Termine 1 rodada de exercícios.', 'Finish 1 round of exercises.');
  if (st.id === 'mission') { const m = (MISSIONS[P.room] || []).find(x => !S().missions[x.id]?.done) || (MISSIONS[P.room] || [])[0]; return L(`Faça 1 missão até o fim${m ? ` ("${m.en}")` : ''}.`, `Do 1 mission to the end${m ? ` ("${m.en}")` : ''}.`); }
  return st.empty ? L('Nada para revisar hoje ✓', 'Nothing to review today ✓') : L(`Termine 1 rodada (${due} ${due === 1 ? 'palavra esperando' : 'palavras esperando'}).`, `Finish 1 round (${due} ${due === 1 ? 'word' : 'words'} waiting).`);
}
function stepButton(st, P, r) {
  const cls = 'dstep' + (st.done ? ' done' : P.steps.current === st ? ' cur' : '');
  return h('button', { class: cls, onclick: () => goStep(st.id, P.room), 'aria-label': `${st.n0}. ${stepTitle(st.id, r)}${st.done ? ' ✓' : ''}` },
    h('i', { class: 'dn' }, st.done ? '✓' : String(st.n0)),
    h('span', { class: 'dtxt' }, h('b', null, stepTitle(st.id, r)), h('small', null, stepDesc(st, P))),
    st.id === 'explore' && st.n > 0 && !st.done ? h('span', { class: 'dv' }, `${st.v}/${st.n}`) : null);
}
// Go to where a step is done: the room's tab, or the review page.
let pendingSheet = null;
function goStep(id, room) {
  if (id === 'review') { location.hash = '#review'; return; }
  const tab = { explore: 'explore', practice: 'practice', mission: 'missions' }[id];
  if (inRoom === room && engine) { setSheet(tab); return; }
  pendingSheet = tab; location.hash = '#room-' + room;
}
// What to show after a step is finished: a button to the next one.
function nextStepAction(room) {
  const P = planNow(room), c = P.steps.current;
  if (!c) return { label: L('🎉 Plano de hoje completo · Início', "🎉 Today's plan done · Home"), go: () => { location.hash = '#home'; } };
  if (P.room !== P.today && c.id !== 'review') return null;
  return { label: `${L('Próximo', 'Next')}: ${c.n0} · ${stepTitle(c.id)}`, go: () => goStep(c.id, P.room) };
}
// One line at the top of the room panel: the step you are on here, or a button to the next one.
function planLine() {
  const P = planNow(inRoom), r = roomById(inRoom), c = P.steps.current;
  if (P.room !== P.today) {
    const tr = roomById(P.today);
    return h('div', { class: 'pline other' }, h('span', null, L(`O plano de hoje é em: ${roomName(tr)}.`, `Today's plan is in: ${roomName(tr)}.`)),
      h('button', { class: 'chip-btn', onclick: () => setPlanRoom(inRoom) }, L('Fazer o plano aqui', 'Do the plan here')));
  }
  if (!c) return h('div', { class: 'pline ok' }, h('span', null, L('🎉 Plano de hoje completo!', "🎉 Today's plan is done!")));
  const ex = P.steps.list[0];
  if (c.id === 'explore') return h('div', { class: 'pline' }, h('i', { class: 'dn cur' }, '1'),
    h('span', null, L(`Passo 1 de 4 · toque em ${c.n} objetos novos`, `Step 1 of 4 · tap ${c.n} new things`)), h('b', { class: 'dv' }, `${ex.v}/${ex.n}`));
  return h('div', { class: 'pline' }, h('i', { class: 'dn done' }, '✓'),
    h('span', null, c.id === 'review' ? L(`${roomName(r)} feito hoje.`, `${roomName(r)} done today.`) : L(`Passo ${c.n0 - 1} feito.`, `Step ${c.n0 - 1} done.`)),
    h('button', { class: 'btn primary small', onclick: () => goStep(c.id, inRoom) }, `${L('Próximo', 'Next')}: ${c.n0} · ${stepTitle(c.id)}`));
}
function goalRing(v, n) {
  const p = Math.min(1, v / Math.max(1, n)), r = 26, c = 2 * Math.PI * r;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 64 64'); svg.setAttribute('class', 'ring'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `${v}/${n}`);
  svg.innerHTML = `<circle cx="32" cy="32" r="${r}" class="track"/><circle cx="32" cy="32" r="${r}" class="fill" stroke-dasharray="${c * p} ${c}" transform="rotate(-90 32 32)"/><text x="32" y="37" text-anchor="middle">${Math.round(p * 100)}%</text>`;
  return svg;
}
// House floor plan: each room is a button. Positions in a 360×380 grid.
// Places outside the house (zone 'out') sit in a second grid, two per row.
const PLAN = { bedroom: [0, 0, 130, 100], bathroom: [130, 0, 90, 100], office: [220, 0, 140, 100], living: [0, 100, 170, 110], kitchen: [170, 100, 190, 110], laundry: [0, 210, 120, 80], garage: [120, 210, 240, 80], garden: [0, 290, 360, 90] };
const OUT_ROOMS = ROOMS.filter(r => r.zone === 'out');
OUT_ROOMS.forEach((r, i) => { const last = i === OUT_ROOMS.length - 1 && i % 2 === 0; PLAN[r.id] = [(i % 2) * 180, Math.floor(i / 2) * 100, last ? 360 : 180, 100]; });
function floorPlan(todayId, zone = 'house') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const list = zone === 'out' ? OUT_ROOMS : ROOMS.filter(r => r.zone !== 'out');
  const H = zone === 'out' ? Math.ceil(list.length / 2) * 100 : 380;
  svg.setAttribute('viewBox', `-4 -4 368 ${H + 8}`); svg.setAttribute('class', 'plan' + (zone === 'out' ? ' plan-out' : '')); svg.setAttribute('role', 'group'); svg.setAttribute('aria-label', zone === 'out' ? 'Places outside the house' : 'House plan');
  for (const r of list) {
    const [x, y, w, hh] = PLAN[r.id];
    const words = W.filter(x => x.room === r.id);
    const m = Math.round(words.reduce((a, x) => a + srs.mastery(S().words[x.id]), 0) / Math.max(1, words.length));
    const a = document.createElementNS(ns, 'a');
    a.setAttribute('href', '#room-' + r.id); a.setAttribute('class', 'room-tile'); a.setAttribute('aria-label', `${r.en} — ${m}%`);
    const g = (tag, at) => { const e = document.createElementNS(ns, tag); for (const k in at) e.setAttribute(k, at[k]); a.append(e); return e; };
    g('rect', { x: x + 3, y: y + 3, width: w - 6, height: hh - 6, rx: 10, fill: r.color, class: 'rt' + (r.id === todayId ? ' rt-today' : '') });
    if (r.id === 'garden') for (let i = 0; i < 7; i++) g('circle', { cx: x + 210 + i * 21, cy: y + 30 + (i % 2) * 22, r: 9, class: 'tree' });
    const t1 = g('text', { x: x + 13, y: y + 28, class: 'rn' }); t1.textContent = r.en;
    if (!imm()) { const t2 = g('text', { x: x + 13, y: y + 45, class: 'rp' }); t2.textContent = r.pt; }
    g('rect', { x: x + 13, y: y + hh - 20, width: w - 26, height: 6, rx: 3, class: 'mtrack' });
    g('rect', { x: x + 13, y: y + hh - 20, width: Math.max(0.01, (w - 26) * m / 100), height: 6, rx: 3, class: 'mfill' });
    const t3 = g('text', { x: x + w - 13, y: y + hh - 27, class: 'rpct', 'text-anchor': 'end' }); t3.textContent = m + '%';
    svg.append(a);
  }
  return svg;
}

// ---------------- review (all rooms) ----------------
function practiceCtx(extra) {
  return {
    store, words: W, wordsById: byId, objW, imm, thumbs, view3d: openViewer, tutor, commit, logError, markKnown,
    pretest: () => false,
    tutorError: e => tutorError(e, getLang()), engine: null, roomId: null, ...extra,
  };
}
function viewReview(v) {
  const s = S();
  const q = srs.buildQueue(W, s.words, { size: 15, newLimit: s.settings.newPerSession });
  clear(v);
  if (!q.length) { v.append(h('section', { class: 'empty' }, h('h1', null, t('review')), h('p', null, t('noDue')), h('a', { class: 'btn primary', href: '#home' }, t('home')))); return; }
  const P = planNow();
  const rv = P.steps.list[3];
  const host = h('section', { class: 'practice-page' });
  if (!rv.done) v.append(h('p', { class: 'pline page' }, h('i', { class: 'dn cur' }, '4'), h('span', null, L('Passo 4 de 4 do plano de hoje: termine esta rodada.', "Step 4 of 4 of today's plan: finish this round."))));
  v.append(host);
  new Set(q.map(w => w.room)).forEach(r => speech.prefetchRoom(r));
  reviewSession = new Practice(host, practiceCtx({
    onDone: () => { bumpPlan('review'); return nextStepAction(); },
    onExit: () => { reviewSession = null; location.hash = '#home'; },
    onAgain: () => { reviewSession?.destroy(); reviewSession = null; render(); },
  }));
  reviewSession.start(q);
}

// ---------------- words ----------------
// wf.sel: words picked in "select" mode, to be tested together ("Já sei").
const wf = { q: '', room: '', lv: [], st: '', sel: null };
let wordsRedraw = null;
function viewWords(v) {
  const list = h('ul', { class: 'wordlist' });
  const count = h('p', { class: 'muted small' });
  let rows = [];
  const draw = () => {
    const q = normalize(wf.q);
    rows = W.filter(w => (!wf.room || w.room === wf.room) && (!wf.lv.length || wf.lv.includes(w.lv))
      && (!wf.st || srs.status(S().words[w.id]) === wf.st)
      && (!q || normalize(w.en).includes(q) || normalize(w.pt).includes(q) || [...(w.alt || []), ...(w.rel || []).map(r => r[0])].some(a => normalize(a).includes(q))));
    count.textContent = `${rows.length} ${t('ofTotal')} ${W.length}`;
    fill(list, ...rows.map(w => wordRow(w, draw)));
  };
  wordsRedraw = draw;
  const search = h('input', { type: 'search', class: 'search', placeholder: t('search'), 'aria-label': t('search'), value: wf.q, autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', oninput: e => { wf.q = e.target.value; draw(); } });
  const roomSel = h('select', { 'aria-label': 'Room', onchange: e => { wf.room = e.target.value; draw(); } },
    h('option', { value: '' }, t('all')), ...ROOMS.map(r => h('option', { value: r.id, selected: wf.room === r.id }, imm() ? r.en : `${r.pt} · ${r.en}`)));
  const stSel = h('select', { 'aria-label': 'Status', onchange: e => { wf.st = e.target.value; draw(); } },
    h('option', { value: '' }, t('all')), ...['new', 'learning', 'due', 'known', 'pre'].map(k => h('option', { value: k, selected: wf.st === k }, t('st_' + k))));
  const lvChips = h('div', { class: 'chips' }, [1, 2, 3, 4].map(n => h('button', { class: 'chip-btn' + (wf.lv.includes(n) ? ' on' : ''), 'aria-pressed': String(wf.lv.includes(n)), onclick: e => {
    wf.lv = wf.lv.includes(n) ? wf.lv.filter(x => x !== n) : [...wf.lv, n]; e.currentTarget.classList.toggle('on'); e.currentTarget.setAttribute('aria-pressed', String(wf.lv.includes(n))); draw();
  } }, t('lv' + n))));
  fill(v, h('section', { class: 'page words' },
    h('div', { class: 'words-head' }, h('h1', null, t('words'))),
    search, h('div', { class: 'filters' }, roomSel, stSel), lvChips, count, list));
  draw();
}
function wordRow(w, redraw) {
  const rec = S().words[w.id], st = srs.status(rec), m = srs.mastery(rec);
  const li = h('li', { class: 'wrow' });
  const picking = !!wf.sel, pickable = st !== 'pre', picked = picking && wf.sel.has(w.id);
  const head = h('button', { class: 'whead' + (picking ? ' picking' : '') + (picked ? ' picked' : ''), 'aria-expanded': picking ? null : 'false', 'aria-pressed': picking ? String(picked) : null,
    disabled: picking && !pickable, onclick: () => {
      if (picking) { picked ? wf.sel.delete(w.id) : wf.sel.add(w.id); redraw?.(); return; }
      const open = li.classList.toggle('open'); head.setAttribute('aria-expanded', String(open));
      if (open && !li.querySelector('.wdetail')) li.append(wordDetail(w, { redraw }));
    } },
    picking ? h('i', { class: 'pickbox', 'aria-hidden': 'true' }, picked ? '✓' : '') : null,
    h('span', { class: 'wen', lang: 'en' }, w.en),
    h('span', { class: 'wsub' }, `/${w.ipa}/`, imm() ? '' : ` · ${w.pt}`),
    h('span', { class: `st st-${st}` }, t('st_' + st)),
    h('span', { class: 'lvtag' }, t('lv' + w.lv)),
    h('i', { class: 'meter' }, h('i', { style: { width: m + '%' } })));
  li.append(head);
  return li;
}
// "Já sei" for one word or several: a short test (Portuguese + picture -> type the English). Only the words
// typed right are marked; the rest stay as they were.
let knowOverlay = null;
function knowTest(words) {
  const ws = words.filter(w => srs.status(S().words[w.id]) !== 'pre');
  if (!ws.length) return;
  knowOverlay?.close();
  const back = document.activeElement;
  const host = h('section', { class: 'practice-page' });
  const el = h('div', { class: 'ktest', role: 'dialog', 'aria-modal': 'true', 'aria-label': L('Teste: já sei', 'Test: I know it') }, host);
  let p = null;
  const close = () => {
    if (knowOverlay?.close !== close) return;
    knowOverlay = null; p?.destroy(); el.remove();
    window.removeEventListener('hashchange', close); document.removeEventListener('keydown', onKey, true);
    wordsRedraw?.();
    if (back?.isConnected) back.focus?.({ preventScroll: true });
  };
  const onKey = e => { if (e.key === 'Escape' && !viewer) { e.preventDefault(); close(); } };
  knowOverlay = { close };
  window.addEventListener('hashchange', close); document.addEventListener('keydown', onKey, true);
  document.body.append(el);
  p = new Practice(host, practiceCtx({ knowOnly: true, onExit: close }));
  p.run(ws.map(w => ({ w, kind: 'know' })));
}
function markKnown(w) {
  store.change(s => { s.words[w.id] = srs.markKnown(s.words[w.id]); });
  afterProgress();
}
function unmarkKnown(w) {
  store.change(s => { s.words[w.id] = srs.unmarkKnown(s.words[w.id]); });
}
function audioPair(text) {
  return h('span', { class: 'audio' },
    h('button', { class: 'icon-btn', 'aria-label': t('listen'), onclick: () => speech.speak(text) }, icon('speaker')),
    h('button', { class: 'icon-btn', 'aria-label': t('slow'), onclick: () => speech.speak(text, { slow: true }) }, icon('slow')));
}
function wordDetail(w, { inRoomView = false, redraw = null } = {}) {
  const showPt = !imm();
  const related = W.filter(x => x.obj && x.obj === w.obj && x.id !== w.id);
  const rec = S().words[w.id], pre = srs.status(rec) === 'pre';
  const knowBox = inRoomView ? null : pre
    ? h('div', { class: 'knowbox' }, h('p', { class: 'small' }, '✓ ', L(`Você já sabia esta palavra (teste feito em ${new Date(rec.pre).toLocaleDateString('pt-BR')}). Ela volta uma vez para você falar.`, `You already knew this word (tested on ${new Date(rec.pre).toLocaleDateString('en-US')}). It comes back once for you to say it.`)),
      h('button', { class: 'btn', onclick: () => { unmarkKnown(w); redraw?.(); } }, L('Voltar a estudar', 'Study it again')))
    : null;
  return h('div', { class: 'wdetail' },
    h('div', { class: 'wordline big' }, h('b', { lang: 'en' }, w.en), h('span', { class: 'ipa' }, `/${w.ipa}/`), audioPair(w.en)),
    h('p', { class: 'muted small' }, w.pos),
    h('p', { class: 'def', lang: 'en' }, w.def),
    showPt ? h('p', { class: 'pt' }, w.pt) : null,
    (w.alt || []).length ? h('p', { class: 'small' }, imm() ? 'Also: ' : 'Também: ', h('span', { lang: 'en' }, w.alt.join(', '))) : null,
    knowBox,
    h('h3', null, t('examples')),
    h('ul', { class: 'sents' }, w.ex.map(([en, pt]) => h('li', null, h('span', { lang: 'en' }, en), ' ', audioPair(en), showPt ? h('small', { class: 'pt' }, pt) : null))),
    w.col?.length ? [h('h3', null, t('collocations')), h('div', { class: 'chips' }, w.col.map(c => h('button', { class: 'chip-btn', lang: 'en', onclick: () => speech.speak(c) }, c)))] : null,
    w.note ? [h('h3', null, t('usage')), h('p', { class: 'note' }, imm() ? w.note[1] : w.note[0])] : null,
    related.length ? [h('h3', null, t('related')), h('div', { class: 'chips' }, related.map(x => h('button', { class: 'chip-btn', lang: 'en', onclick: () => speech.speak(x.en) }, x.en)))] : null,
    !inRoomView && w.obj ? h('a', { class: 'btn', href: '#room-' + w.room, onclick: () => { pendingFocus = w.obj; } }, icon('compass'), t('seeInRoom')) : null);
}

// ---------------- progress ----------------
function viewProgress(v) {
  const s = S(), sum = srs.summarize(W, s.words), T = game.totals(s), lv = game.levelFromXp(s.profile.xp);
  const tiles = [['known', sum.known], ['learning', sum.learning], ['due', sum.due], ['newW', sum.new]];
  // confusions across words
  const conf = [];
  for (const [id, r] of Object.entries(s.words)) for (const [o, n] of Object.entries(r.conf || {})) if (byId[id] && byId[o]) conf.push([byId[id], byId[o], n]);
  conf.sort((a, b) => b[2] - a[2]);
  const cats = {};
  for (const e of s.errors) cats[e.cat || 'other'] = (cats[e.cat || 'other'] || 0) + 1;
  const catRows = Object.entries(cats).sort((a, b) => b[1] - a[1]);
  const maxCat = Math.max(1, ...catRows.map(c => c[1]));
  fill(v, h('section', { class: 'page' },
    h('h1', null, t('progress')),
    h('p', { class: 'lead' }, `${t('level')} ${lv.level} · ${s.profile.xp} XP · ${t('streak')}: ${game.currentStreak(s)} (${L('recorde', 'best')} ${s.profile.bestStreak || 0}) · ${T.ex} ${t('exercises')}, ${pct(T.ok, T.ex)}% ${L('de acerto', 'right')}`),
    h('div', { class: 'tiles' }, tiles.map(([k, n]) => h('div', { class: 'tile t-' + k }, h('b', null, String(n)), h('span', null, t(k))))),
    sum.pre ? h('p', { class: 'muted small pre-line' }, L(`+ ${sum.pre} palavra${sum.pre > 1 ? 's' : ''} que você já sabia (confirmadas no teste "Já sei"; ficam fora das habilidades abaixo).`, `+ ${sum.pre} word${sum.pre > 1 ? 's' : ''} you already knew (confirmed in the "I know it" test; left out of the skills below).`)) : null,
    h('h2', null, t('skills')),
    h('div', { class: 'skills' },
      skillBar(t('listeningSkill'), sum.skills.comp, 'big'), skillBar(t('speakingSkill'), sum.skills.speak, 'big'),
      skillBar(t('stage_comp'), sum.skills.comp), skillBar(t('stage_rec'), sum.skills.rec), skillBar(t('stage_prod'), sum.skills.prod), skillBar(t('stage_speak'), sum.skills.speak)),
    h('p', { class: 'muted small' }, sum.unverified
      ? L(sum.unverified > 1 ? `Falar conta só o que o app ouviu pelo microfone. Mais ${sum.unverified} frases pelo ditado do teclado ou pela sua avaliação: não verificadas, ficam de fora.`
          : 'Falar conta só o que o app ouviu pelo microfone. Mais 1 frase pelo ditado do teclado ou pela sua avaliação: não verificada, fica de fora.',
          `Speaking counts only what the app heard through the microphone. ${sum.unverified} more sentence${sum.unverified > 1 ? 's' : ''} by keyboard dictation or your own rating: not checked, left out.`)
      : L('Falar conta só o que o app ouviu pelo microfone.', 'Speaking counts only what the app heard through the microphone.')),
    h('h2', null, t('byRoom')), roomLevelTable(),
    h('h2', null, t('last14')), daysChart(),
    h('h2', null, t('badges')),
    h('ul', { class: 'badges' }, game.BADGES.map(b => h('li', { class: s.badges[b.id] ? 'got' : '' }, icon('star'), h('b', null, imm() ? b.en : b.pt), h('small', null, imm() ? b.d[1] : b.d[0])))),
    h('h2', null, t('recurring')),
    catRows.length ? h('div', { class: 'bars' }, catRows.map(([c, n]) => h('div', { class: 'brow' }, h('span', null, c), h('i', { class: 'meter' }, h('i', { style: { width: (n / maxCat) * 100 + '%' } })), h('small', null, String(n)))))
      : h('p', { class: 'muted' }, L('As correções do tutor aparecem aqui, agrupadas por tipo de erro.', "The tutor's corrections show up here, grouped by type of mistake.")),
    s.errors.length ? h('ul', { class: 'corr' }, s.errors.slice(-6).reverse().map(e => h('li', null, h('s', { lang: 'en' }, e.you), ' → ', h('b', { lang: 'en' }, e.better), ' ', audioPair(e.better), h('small', null, imm() ? (e.why_en || e.why) : (e.why_pt || e.why))))) : null,
    (s.claims || []).length ? claimsBlock(s.claims) : null,
    h('h2', null, t('confusions')),
    conf.length ? h('ul', { class: 'corr' }, conf.slice(0, 8).map(([a, b, n]) => h('li', null, h('b', { lang: 'en' }, a.en), imm() ? '' : ` (${a.pt})`, ' ≠ ', h('b', { lang: 'en' }, b.en), imm() ? '' : ` (${b.pt})`, h('small', null, ` ×${n}`))))
      : h('p', { class: 'muted' }, L('Nenhuma confusão registrada ainda.', 'No mix-ups recorded yet.'))));
}
// Sentences marked "right too" in Produce: listed so they can be sent for review and become accepted answers.
function claimsBlock(list) {
  const text = list.map(c => `${byId[c.id]?.en || c.id} | ${L('modelo', 'model')}: ${c.model} | ${L('minha frase', 'mine')}: ${c.you}`).join('\n');
  const box = h('div');
  const copy = h('button', { class: 'btn ghost', onclick: async () => {
    try { await navigator.clipboard.writeText(text); notify(t('copied')); }
    catch { const ta = h('textarea', { class: 'answer', rows: 6, readonly: true }); ta.value = text; fill(box, ta); ta.select(); }
  } }, t('copyList'));
  return h('div', null,
    h('h2', null, t('claimsTitle')),
    h('p', { class: 'muted small' }, t('claimsHint')),
    h('ul', { class: 'corr claims' }, list.slice(-8).reverse().map(c => h('li', null, h('b', { lang: 'en' }, c.you), h('small', null, `${byId[c.id]?.en || ''} · ${t('model')}: `, h('span', { lang: 'en' }, c.model))))),
    copy, box);
}
function skillBar(label, v, cls = '') {
  return h('div', { class: 'brow ' + cls }, h('span', null, label), h('i', { class: 'meter' }, h('i', { style: { width: v + '%' } })), h('small', null, v + '%'));
}
function roomLevelTable() {
  const s = S();
  return h('div', { class: 'scroll' }, h('table', { class: 'grid' },
    h('thead', null, h('tr', null, h('th', null, ''), [1, 2, 3, 4].map(n => h('th', null, t('lv' + n))))),
    h('tbody', null, ROOMS.map(r => h('tr', null, h('th', null, imm() ? r.en : r.pt), [1, 2, 3, 4].map(n => {
      const ws = W.filter(w => w.room === r.id && w.lv === n);
      if (!ws.length) return h('td', null, '–');
      const known = ws.filter(w => ['known', 'pre'].includes(srs.status(s.words[w.id]))).length;
      const m = Math.round(ws.reduce((a, w) => a + srs.mastery(s.words[w.id]), 0) / ws.length);
      return h('td', { style: { '--m': m / 100 }, title: `${m}%` }, `${known}/${ws.length}`);
    }))))));
}
function daysChart() {
  const s = S(), goal = s.settings.dailyGoal;
  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - 13 + i); return today(d); });
  const vals = days.map(d => s.days[d]?.ex || 0);
  const max = Math.max(goal, ...vals, 1);
  return h('div', { class: 'days', role: 'img', 'aria-label': vals.join(', ') },
    days.map((d, i) => h('div', { class: 'day' + (vals[i] >= goal ? ' hit' : '') },
      h('small', null, vals[i] ? String(vals[i]) : ''),
      h('i', { style: { height: (vals[i] / max) * 100 + '%' } }),
      h('span', null, d.slice(8)))),
    h('div', { class: 'goal-line', style: { bottom: `calc(${(goal / max) * 100}% * 0.78 + 22px)` } }, h('small', null, `${L('meta', 'goal')} ${goal}`)));
}

// ---------------- settings ----------------
function viewPrefs(v) {
  const st = S().settings;
  const row = (label, ctrl, note) => h('label', { class: 'prow' }, h('span', null, label, note ? h('small', null, note) : null), ctrl);
  const toggle = (k, onChange) => h('input', { type: 'checkbox', role: 'switch', checked: !!st[k], onchange: e => { setting(k, e.target.checked); onChange && onChange(e.target.checked); } });
  const voices = speech.listVoices();
  const keyIn = h('input', { type: 'password', value: st.apiKey || '', placeholder: 'sk-ant-…', autocomplete: 'off', spellcheck: 'false', onchange: e => setting('apiKey', e.target.value.trim()) });
  const caps = capabilities();
  const backupBox = h('textarea', { class: 'backup', rows: 3, placeholder: L('Cole aqui um backup para restaurar', 'Paste a backup here to restore'), 'aria-label': t('import') });
  let resetArm = false;
  fill(v, h('section', { class: 'page prefs' },
    h('h1', null, t('prefs')),
    h('h2', null, L('Aprendizagem', 'Learning')),
    row(t('immersion'), h('input', { type: 'checkbox', role: 'switch', checked: imm(), onchange: e => switchMode(e.target.checked ? 'immersion' : 'assisted') }), L('Tudo em inglês, sem tradução', 'Everything in English')),
    row(t('showPtDefault'), toggle('showPt')),
    row(t('dailyGoal'), h('input', { type: 'number', min: 5, max: 200, step: 5, value: st.dailyGoal, inputmode: 'numeric', onchange: e => setting('dailyGoal', Math.max(5, Math.min(200, +e.target.value || 20))) })),
    row(t('newPerDay'), h('input', { type: 'number', min: 0, max: 20, value: st.newPerSession, inputmode: 'numeric', onchange: e => setting('newPerSession', Math.max(0, Math.min(20, +e.target.value || 0))) })),
    h('h2', null, L('Voz e som', 'Voice and sound')),
    row(L('Voz gravada (natural)', 'Recorded voice (natural)'), toggle('recVoice', on => { speech.setRecorded(on); speech.speak('This is my American English voice.'); }), L('Voz neural americana gravada para palavras, exemplos e missões. O que não foi gravado usa a voz abaixo.', 'A recorded American neural voice for words, examples and missions. Anything not recorded uses the voice below.')),
    voices.length ? row(t('voice'), h('select', { onchange: e => { setting('voice', e.target.value); speech.speak('This is my American English voice.'); } },
      h('option', { value: '' }, L('Automática (melhor disponível)', 'Automatic (best available)')), voices.map(n => h('option', { value: n, selected: st.voice === n }, n)))) : h('p', { class: 'muted small' }, L('Nenhuma voz em inglês americano instalada neste aparelho.', 'No American English voice installed on this device.')),
    claudeTts ? row(L('Usar vozes do Claude', 'Use Claude voices'), toggle('claudeVoice'), L('Vozes naturais fornecidas pelo Claude', 'Natural voices provided by Claude')) : null,
    row(`${t('speed')}: ${st.rate.toFixed(2)}×`, h('input', { type: 'range', min: 0.7, max: 1.15, step: 0.05, value: st.rate, onchange: e => { setting('rate', +e.target.value); speech.speak('How fast should I talk?'); render(); } })),
    row(t('sounds'), toggle('sound')),
    row(L('Volume dos sons', 'Sound volume'), h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: st.volume, onchange: e => setting('volume', +e.target.value) })),
    row(L('Tutor fala as respostas', 'Tutor reads replies aloud'), toggle('tutorVoice')),
    h('h2', null, L('Ambientes 3D', '3D rooms')),
    row(t('quality'), h('select', { onchange: e => { setting('quality', e.target.value); dropEngine(); } },
      ['auto', 'low', 'med', 'high', 'cinema'].map(q => h('option', { value: q, selected: st.quality === q }, q === 'auto' ? L('Automática', 'Automatic') : t('q_' + q))))),
    row(t('labels'), toggle('labels'), L('Nomes em inglês sobre os objetos', 'English names over things')),
    lastStats ? h('p', { class: 'muted small' }, `${L('Último ambiente', 'Last room')}: ${lastStats.fps} fps · ${lastStats.calls} draw calls · ${lastStats.triangles} ${L('triângulos', 'triangles')} · ${L('montado em', 'built in')} ${lastStats.buildMs} ms · ${lastStats.quality}`) : null,
    h('h2', null, t('tutorTitle')),
    row(L('Modelo (com chave própria)', 'Model (with your own key)'), h('select', { onchange: e => setting('tutorModel', e.target.value) }, MODELS.map(m => h('option', { value: m.id, selected: (st.tutorModel || MODELS[0].id) === m.id }, imm() ? m.en : m.pt)))),
    tutor.inClaude ? h('p', { class: 'muted small' }, L('Dentro do Claude o tutor usa a sua conta do Claude; não precisa de chave.', 'Inside Claude the tutor uses your Claude account; no key needed.'))
      : row(t('apiKey'), keyIn, L('Fica só neste aparelho. Uso cobrado na sua conta da Anthropic.', 'Stays on this device only. Usage is billed to your Anthropic account.')),
    h('h2', null, t('capabilities')),
    h('ul', { class: 'caps' }, caps.map(([ok, label, note]) => h('li', { class: ok === true ? 'ok' : ok === false ? 'no' : 'part' }, h('b', null, label), h('small', null, note)))),
    h('h2', null, t('data')),
    h('p', { class: 'muted small' }, store.cloud === 'on' ? t('savedCloud') : t('savedLocal')),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn', onclick: async () => { try { await navigator.clipboard.writeText(store.exportJSON()); notify(t('copied')); } catch (e) { backupBox.value = store.exportJSON(); backupBox.select(); } } }, t('export')),
      h('button', { class: 'btn', onclick: () => { try { store.importJSON(backupBox.value); applySettings(); notify(t('restored')); render(); } catch (e) { notify(L('Backup inválido.', 'Invalid backup.'), 'bad'); } } }, t('import')),
      h('button', { class: 'btn danger', onclick: e => { if (!resetArm) { resetArm = true; e.currentTarget.textContent = t('confirmReset'); return; } store.reset(); notify(L('Progresso apagado.', 'Progress reset.')); render(); } }, t('reset'))),
    backupBox));
}
function capabilities() {
  const st = speech.sttMode(), inC = !!window.claude?.use;
  const gl = (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; } })();
  const pv = tutor.provider();
  return [
    [gl, L('Ambientes 3D', '3D rooms'), gl ? 'WebGL OK' : L('WebGL indisponível: os exercícios funcionam sem 3D.', 'No WebGL: exercises still work without 3D.')],
    [speech.hasSystemVoices() || !!claudeTts, L('Pronúncia americana (voz)', 'American pronunciation (voice)'), speech.hasSystemVoices() ? `${speech.listVoices().length} ${L('vozes en-US no aparelho', 'en-US voices on this device')}` : claudeTts ? L('Vozes do Claude', 'Claude voices') : L('Sem voz en-US instalada', 'No en-US voice installed')],
    [st === 'keyboard' ? null : true, L('Reconhecimento de fala', 'Speech recognition'),
      st === 'web' ? L('Microfone do navegador: compreensibilidade, clareza e ritmo.', 'Browser microphone: intelligibility, clarity and pace.')
        : st === 'claude' ? L('Ditado do Claude (só compreensibilidade).', 'Claude dictation (intelligibility only).')
          : L('Indisponível aqui. Use o microfone do teclado do celular para ditar.', 'Not available here. Use your keyboard’s dictation key.')],
    [speech.canRecord(), L('Gravar e comparar a própria voz', 'Record and compare your voice'), speech.canRecord() ? 'OK' : L('Só quando o app é aberto direto no navegador.', 'Only when the app is opened directly in a browser.')],
    [false, t('intonation'), L('Não é avaliada automaticamente. Compare de ouvido com o modelo.', 'Not scored automatically. Compare by ear with the model.')],
    [pv ? true : false, t('tutorTitle'), pv === 'claude' ? L('Ativo via Claude.', 'On, through Claude.') : pv === 'key' ? L('Ativo com sua chave da API.', 'On, with your API key.') : inC ? L('Sem permissão do Claude nesta página.', 'Claude did not allow it on this page.') : L('Precisa de chave da API (Ajustes) ou abrir no Claude.', 'Needs an API key (Settings) or opening in Claude.')],
    [store.cloud === 'on' ? true : null, L('Salvamento', 'Saving'), store.cloud === 'on' ? t('savedCloud') : t('savedLocal')],
  ];
}

// ================= ROOM (3D) =================
let engine = null, inRoom = null, roomEl = null, sheetMode = 'explore', session = null, mission = null, pendingFocus = null, lastStats = null;
let cardRefresh = null, talkOpen = false, convo = [], actLog = [], tutorBusy = null, labelEls = {}, labelTick = 0, selected = null;

function dropEngine() { if (engine) { engine.destroy(); engine = null; } }

async function openRoom(id) {
  if (inRoom === id) return;
  if (inRoom) closeRoom(true);
  if (reviewSession) { reviewSession.destroy(); reviewSession = null; }
  inRoom = id; current = 'room';
  const r = roomById(id);
  document.body.classList.add('in-room');
  roomEl = $('#room'); roomEl.hidden = false;
  fill(roomEl, 
    h('div', { class: 'stage', id: 'stage' }, h('div', { class: 'labels', id: 'labels', 'aria-hidden': 'true' }), h('div', { class: 'loading', id: 'loading' }, h('span', { class: 'spinner' }), t('loading3d'))),
    h('div', { class: 'hud', id: 'hud' }),
    h('div', { class: 'mission-banner', id: 'mbanner', hidden: true }),
    h('div', { class: 'bottom', id: 'bottom' }, h('button', { class: 'grip', id: 'grip', type: 'button', onclick: () => panelMin(!$('#bottom').classList.contains('min')) }), h('div', { class: 'sheet', id: 'sheet' }), h('nav', { class: 'room-tabs', id: 'rtabs' })));
  panelMin(false);
  renderRoomChrome();
  setSheet('explore');
  sound.setAmbience(r.ambient);
  speech.prefetchRoom(id);
  store.change(s => { (s.explored[id] ||= []); });
  afterProgress();
  try {
    const { Engine } = await engineModule();
    if (inRoom !== id) return;
    if (!engine) engine = new Engine($('#stage'), { quality: S().settings.quality });
    else engine.attach($('#stage'));
    bindEngine();
    watchPanels();
    const room = await engine.load(id);
    if (inRoom !== id) return;
    $('#loading')?.remove();
    buildLabels(room);
    renderRoomChrome();
    if (pendingSheet) { const tab = pendingSheet; pendingSheet = null; if (!pendingFocus) setSheet(tab); }
    if (pendingFocus && engine.obj(pendingFocus)) { const f = pendingFocus; pendingFocus = null; setTimeout(() => { engine.focusOn(f); pick(f); }, 300); }
    else engine.enter();
    if (!S().seen?.roomHelp) { store.change(x => { (x.seen ||= {}).roomHelp = Date.now(); }); setTimeout(() => { if (inRoom === id && !helpOpen()) showHelp(); }, 600); }
    setTimeout(() => { if (engine && inRoom === id) lastStats = engine.stats(); }, 4000);
  } catch (e) {
    console.error(e);
    const l = $('#loading'); if (l) { fill(l, h('p', null, L('Não foi possível abrir o 3D neste aparelho. Você ainda pode praticar as palavras deste ambiente.', 'Could not start 3D on this device. You can still practice this room’s words.'))); l.classList.add('err'); }
    engine = null;
  }
}
function closeRoom(switching = false) {
  panelRO?.disconnect(); panelRO = null;
  session?.destroy(); session = null; mission = null; did = null; talkOpen = false; convo = []; actLog = [];
  tutorBusy?.abort(); tutorBusy = null;
  speech.stopSpeaking(); speech.stopListening();
  sound.setAmbience([]); sound.stopAll();
  if (engine) { lastStats = engine.stats(); engine.stop(); engine.unload(); engine.handlers = {}; engine.canvas.remove(); }
  inRoom = null; selected = null; labelEls = {};
  if (!switching) { document.body.classList.remove('in-room'); if (roomEl) { roomEl.hidden = true; clear(roomEl); } }
}
// Which strips of the screen the room's panels cover, so the 3D view is centred in the rest
// and the object being taught is never hidden behind the answer box.
let panelRO = null;
function panelInset() {
  if (!roomEl || roomEl.hidden) return null;
  const R = roomEl.getBoundingClientRect(); if (!R.height) return null;
  let top = 0;
  const hud = $('#hud'), mb = $('#mbanner'), sh = $('#sheet'), tabs = $('#rtabs');
  if (hud) top = hud.getBoundingClientRect().bottom - R.top + 4;
  if (mb && !mb.hidden) top = Math.max(top, mb.getBoundingClientRect().bottom - R.top + 4);
  const edge = sh && sh.offsetHeight ? sh : tabs;
  const bottom = edge ? R.bottom - edge.getBoundingClientRect().top + 4 : 0;
  return { top, bottom };
}
function watchPanels() {
  panelRO?.disconnect();
  engine.setInsetSource(panelInset);
  panelRO = new ResizeObserver(() => engine?.readInset());
  for (const sel of ['#bottom', '#mbanner', '#hud']) { const el = $(sel); if (el) panelRO.observe(el); }
}
let engineBound = null;
function bindEngine() {
  if (engineBound === engine && engine.handlers.pick) return;
  engineBound = engine;
  engine.on('pick', ({ id }) => {
    if (session && session.handlePick(id)) return;
    if (did && did.phase !== 'do') return;
    if (!id) { selected = null; engine.select(null); if (sheetMode === 'card') setSheet('explore'); return; }
    pick(id);
  });
  engine.on('act', ev => onAct(ev));
  engine.on('blocked', ({ reason }) => {
    const m = { closed: L('Está fechado. Abra primeiro.', "It's closed. Open it first."), off: L('Ligue primeiro.', 'Turn it on first.'), 'not-ringing': L('O alarme não está tocando.', "The alarm isn't ringing."), locked: L('Está trancada. Destranque primeiro.', "It's locked. Unlock it first."), 'open-door': L('Feche a porta primeiro.', 'Close the door first.'), fitting: L('Leve o vestido para o provador e abra a cortina primeiro.', 'Take the dress to the fitting room and open the curtain first.'), 'no-water': L('Não tem água. Abra a torneira primeiro.', 'There is no water. Turn on the faucet first.'), walk: L('Aperte o botão e espere o sinal de pedestres abrir.', 'Push the button and wait for the walk signal.'), vest: L('Vista o colete salva-vidas primeiro.', 'Put on a life jacket first.'), dollhouse: L('Abra a casinha de boneca primeiro.', 'Open the dollhouse first.'), wheel: L('Coloque a roda de volta no caminhão primeiro.', 'Put the wheel back on the truck first.'), 'stove-off': L('Ligue o fogão primeiro.', 'Turn on the stove first.'), 'no-egg': L('Frite um ovo primeiro.', 'Fry an egg first.'), 'no-milk': L('Tire o leite da geladeira primeiro.', 'Take the milk out of the fridge first.') }[reason] || L('Ainda não dá.', "You can't do that yet.");
    notify(m, 'bad'); sound.one('error');
  });
  engine.on('interact', () => $('#hint')?.classList.add('gone'));
  engine.on('frame', () => { if (S().settings.labels && ++labelTick % 3 === 0) placeLabels(); });
}

function renderRoomChrome() {
  if (!inRoom) return;
  const r = roomById(inRoom);
  fill($('#hud'), 
    h('a', { class: 'icon-btn dark', href: '#home', 'aria-label': t('back') }, icon('back')),
    h('div', { class: 'rtitle' }, h('b', null, r.en), imm() ? null : h('span', null, r.pt)),
    h('button', { class: 'icon-btn dark' + (S().settings.labels ? ' on' : ''), 'aria-label': t('labels'), 'aria-pressed': String(!!S().settings.labels), onclick: () => { setting('labels', !S().settings.labels); renderRoomChrome(); placeLabels(); if (S().settings.labels && labelsPaused()) notify(t('labelsPaused')); } }, icon('eye')),
    h('button', { class: 'icon-btn dark', 'aria-label': t('sound'), 'aria-pressed': String(!!S().settings.sound), onclick: () => { sound.initAudio(); setting('sound', !S().settings.sound); renderRoomChrome(); } }, icon(S().settings.sound ? 'sound' : 'mute')),
    h('button', { class: 'chip-btn dark', 'aria-label': imm() ? 'English only (tap for Portuguese support)' : 'Português como apoio (toque para só inglês)', onclick: () => switchMode(imm() ? 'assisted' : 'immersion') }, imm() ? 'EN' : 'PT'),
    h('button', { class: 'icon-btn dark', id: 'room-help', 'aria-label': t('help'), title: t('help'), onclick: () => showHelp() }, icon('help')));
  // tabs 1-3 are the plan's steps here; a check shows the step is done today in this room
  const P = engine ? planNow(inRoom) : null;
  const tabs = [['explore', 'hand', 0], ['practice', 'review', 1], ['missions', 'target', 2], ['talk', 'chat', -1]];
  fill($('#rtabs'), ...tabs.map(([k, ic, si]) => {
    const st = P && si >= 0 ? P.steps.list[si] : null;
    const badge = si < 0 ? h('i', { class: 'tab-n extra' }, L('extra', 'extra')) : h('i', { class: 'tab-n' + (st?.done ? ' done' : P && P.steps.current === st ? ' cur' : '') }, st?.done ? '✓' : String(si + 1));
    return h('button', { class: (sheetMode === k || (k === 'explore' && sheetMode === 'card')) ? 'on' : '', 'aria-pressed': String(sheetMode === k), 'aria-label': si < 0 ? `${t(k)} (extra)` : `${si + 1}. ${t(k)}${st?.done ? ' ✓' : ''}` }, icon(ic), h('span', null, t(k)), badge);
  }));
  for (const [i, b] of [...$('#rtabs').children].entries()) b.onclick = () => setSheet(tabs[i][0]);
}
// The panel over the bottom of the room can be folded away to see the whole scene; the tabs stay.
function panelMin(min) {
  const bt = $('#bottom'), g = $('#grip'); if (!bt || !g) return;
  bt.classList.toggle('min', min);
  g.setAttribute('aria-expanded', String(!min));
  g.setAttribute('aria-label', min ? t('panelShow') : t('panelHide'));
  fill(g, icon('chev', min ? 'up' : ''), min ? h('span', null, t('panelShow')) : null);
}
function setSheet(mode) {
  panelMin(false);
  if (session) { session.destroy(); session = null; }
  cardRefresh = null;
  if (mode !== 'talk') talkOpen = false;
  sheetMode = mode;
  const sh = $('#sheet'); if (!sh) return;
  sh.className = 'sheet sheet-' + mode;
  renderRoomChrome();
  if (mode === 'explore') return renderExplore(sh);
  if (mode === 'practice') return startRoomPractice(sh);
  if (mode === 'missions') return renderMissions(sh);
  if (mode === 'talk') { talkOpen = true; return renderTalk(); }
}

// ---------- explore ----------
function renderExplore(sh) {
  const r = roomById(inRoom);
  const seen = (S().explored[inRoom] || []).length, total = (OBJ[inRoom] || []).length;
  if (did) { renderDid(sh); return; }
  if (mission) { fill(sh, h('div', { class: 'explore' }, h('p', { class: 'muted howto' }, t('missionHow')), commandBar(t('commandShort')))); return; }
  fill(sh, h('div', { class: 'explore' },
    planLine(),
    h('p', { class: 'blurb', title: imm() ? r.blurb[1] : r.blurb[0] }, `${seen}/${total} ${r.zone === 'out' ? L('objetos descobertos neste lugar', 'things found in this place') : L('objetos descobertos neste cômodo', 'things found in this room')}`),
    seen < 3 ? h('p', { class: 'muted howto', id: 'hint' }, t('exploreHint')) : null,
    commandBar()));
}
function commandBar(ph = t('commandPh')) {
  const input = h('input', { type: 'text', class: 'cmd', placeholder: ph, 'aria-label': t('commandShort'), lang: 'en', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go',
    onkeydown: e => { if (e.key === 'Enter' && input.value.trim()) { runCommand(input.value); input.value = ''; } } });
  const mic = h('button', { class: 'icon-btn', 'aria-label': t('tapMic'), onclick: () => {
    if (speech.sttMode() === 'keyboard') { input.focus(); notify(t('kbDictation')); return; }
    mic.classList.add('on');
    speech.listen({ maxMs: 6000, onPartial: x => { input.value = x; } })
      .then(res => { if (res.text) runCommand(res.text); input.value = ''; })
      .catch(e => { if (e?.code === 'keyboard') { input.focus(); notify(t('kbDictation')); } })
      .finally(() => mic.classList.remove('on'));
  } }, icon('mic'));
  return h('form', { class: 'cmdbar', onsubmit: e => { e.preventDefault(); if (input.value.trim()) { runCommand(input.value); input.value = ''; } } },
    input, mic, h('button', { class: 'icon-btn', type: 'submit', 'aria-label': t('send') }, icon('send')));
}

function wordOf(o) { return byId[o?.w] || null; }
function actionText(o, key, a, v) {
  const lab = a.type === 'toggle' ? a.labels[o.st[key] ? 1 : 0] : a.labels[0];
  const w = wordOf(o);
  return a.full ? lab : `${lab} ${o.say || 'the ' + (w ? w.en : o.w)}`;
}
function pick(id) {
  if (!engine) return;
  const o = engine.obj(id); if (!o) return;
  selected = id; engine.select(id);
  const w = wordOf(o);
  if (!(S().explored[inRoom] || []).includes(id)) {
    const before = planNow(inRoom).steps.list[0].done;
    store.change(s => { (s.explored[inRoom] ||= []).push(id); s.profile.xp += game.XP.explore; const p = plan.dayPlan(store.day()); p.ex[inRoom] = (p.ex[inRoom] || 0) + 1; });
    afterProgress();
    if (!before && planNow(inRoom).steps.list[0].done) { notify(L('Passo 1 feito: objetos descobertos ✓', 'Step 1 done: things discovered ✓'), 'gold'); renderRoomChrome(); }
  }
  if (w) speech.speak(w.en);
  if (talkOpen) { actLog.push(`tapped the ${w ? w.en : o.w}`); return; }
  showCard(o, w);
  engine.ensureVisible(id);
}
function showCard(o, w) {
  if (session) { session.destroy(); session = null; }
  sheetMode = 'card'; panelMin(false);
  const sh = $('#sheet'); sh.className = 'sheet sheet-card';
  renderRoomChrome();
  const acts = Object.entries(o.acts || {}).filter(([, a]) => !a.hidden);
  let ptOpen = S().settings.showPt && !imm();
  const ptLine = h('p', { class: 'pt', hidden: !ptOpen }, w ? w.pt : '');
  const actBtns = h('div', { class: 'acts' });
  const drawActs = () => fill(actBtns, ...acts.map(([k, a]) => h('button', { class: 'btn act', lang: 'en', onclick: () => {
    const phrase = actionText(o, k, a);
    if (engine?.act(o.id, k)) speech.speak(phrase);
    drawActs();
  } }, actionText(o, k, a))));
  drawActs();
  cardRefresh = drawActs;
  const more = h('div', { class: 'more', hidden: true });
  const body = h('div', { class: 'card-obj' },
    h('div', { class: 'card-head' },
      h('div', null,
        h('div', { class: 'wordline big' }, h('b', { lang: 'en' }, w ? w.en : o.w), w ? h('span', { class: 'ipa' }, `/${w.ipa}/`) : null, w ? audioPair(w.en) : null),
        w && imm() ? h('p', { class: 'def', lang: 'en' }, w.def) : null, ptLine),
      h('button', { class: 'icon-btn', 'aria-label': t('close'), onclick: () => { engine?.select(null); selected = null; setSheet('explore'); } }, icon('close'))),
    acts.length ? actBtns : null,
    w ? h('div', { class: 'row wrap' },
      !imm() ? h('button', { class: 'btn ghost', onclick: e => { ptOpen = !ptOpen; ptLine.hidden = !ptOpen; e.currentTarget.textContent = ptOpen ? t('hidePt') : t('showPt'); } }, ptOpen ? t('hidePt') : t('showPt')) : null,
      h('button', { class: 'btn ghost', onclick: e => { more.hidden = !more.hidden; if (!more.firstChild) more.append(wordDetail(w, { inRoomView: true })); e.currentTarget.classList.toggle('on'); } }, t('examples')),
      h('button', { class: 'btn', onclick: () => repeatWord(w) }, icon('mic'), t('repeat'))) : null,
    more);
  fill(sh, body);
}
function repeatWord(w) {
  const sh = $('#sheet');
  sheetMode = 'card-practice'; sh.className = 'sheet sheet-practice';
  session = new Practice(sh, practiceCtx({ engine, roomId: inRoom, onCompact: c => sh.classList.toggle('compact', c),
    onExit: () => { session = null; const o = engine?.obj(selected); o ? showCard(o, wordOf(o)) : setSheet('explore'); }, onAgain: () => repeatWord(w) }));
  session.run([{ w, stage: 'speak' }]);
}

// ---------- commands (typed or spoken, in English) ----------
const ROOM_NAMES = ROOMS.flatMap(r => [[r.id, r.en.toLowerCase()], [r.id, r.pt.toLowerCase()], [r.id, r.id]]).concat([['living', 'living room'], ['garden', 'yard'], ['garden', 'garden'], ['office', 'office'], ['supermarket', 'grocery store'], ['supermarket', 'mercado'], ['supermarket', 'market'], ['restaurant', 'diner'], ['clothing', 'clothing store'], ['clothing', 'clothes store'], ['clothing', 'store'], ['clothing', 'loja'], ['park', 'playground'], ['park', 'parquinho'], ['park', 'praça'], ['playroom', 'toy room'], ['playroom', 'play room'], ['playroom', 'sala de brinquedos'], ['playroom', 'brinquedos']]);
function runCommand(raw) {
  const s = ' ' + normalize(raw).replace(/\bswitch\b/g, 'turn').replace(/\bshut\b/g, 'close').replace(/-/g, ' ') + ' ';
  const say = (en, pt) => { const m = imm() ? en : `${en} — ${pt}`; notify(m); speech.speak(en); };
  if (/ (go|take me|walk) (to|into) /.test(s)) {
    const hit = ROOM_NAMES.filter(([, n]) => s.includes(' ' + normalize(n) + ' ')).sort((a, b) => b[1].length - a[1].length)[0];
    if (hit) { location.hash = '#room-' + hit[0]; return; }
  }
  if (/ what( is|s| s) (this|that|it) /.test(s)) {
    const o = selected && engine?.obj(selected);
    if (o) { const w = wordOf(o); say(thisIs(o.say || 'the ' + w.en), `Isto é: ${w.pt}`); showCard(o, w); }
    else say('Tap something first, then ask me.', 'Toque em algo primeiro.');
    return;
  }
  if (!engine?.room) return;
  // find the object named in the command (longest match); "it" = the selected object
  let best = null;
  for (const o of engine.room.objects) {
    const w = wordOf(o); if (!w) continue;
    const forms = [w.en, ...(w.alt || []), ...(w.rel || []).map(r => r[0]), (o.say || '').replace(/^(the|your|a) /, '')].filter(Boolean).map(f => normalize(f.replace(/-/g, ' ')));
    for (const f of forms) if (f && s.includes(' ' + f + ' ') && (!best || f.length > best.len)) best = { o, len: f.length };
  }
  const o = best?.o || (/ (it|this|that|them) /.test(s) && selected ? engine.obj(selected) : null);
  if (!o) { say("Sorry, I didn't get that. Try: open the fridge.", 'Não entendi. Tente: open the fridge.'); return; }
  if (/ (where|find|show|look at|what) /.test(s)) { engine.focusOn(o.id); pick(o.id); return; }
  const tok = new Set(s.trim().split(' '));
  const STOP = new Set(['the', 'a', 'an', 'your', 'my', 'it', 'them', 'this', 'that', 'please']);
  let act = null;
  for (const [k, a] of Object.entries(o.acts || {})) {
    if (a.hidden) continue;
    a.labels.forEach((lab, i) => {
      const w = wordOf(o);
      const objWords = new Set(normalize([w?.en || '', o.say || ''].join(' ').replace(/-/g, ' ')).split(' '));
      const need = normalize(lab).split(' ').filter(x => x && !STOP.has(x) && !objWords.has(x));
      if (!need.length) return;
      const hit = need.filter(x => tok.has(x)).length;
      if (hit === need.length && (!act || need.length > act.n)) act = { k, a, v: a.type === 'toggle' ? i === 0 : undefined, n: need.length };
    });
  }
  if (!act) {
    // everyday verbs that work on any object with that kind of action ("turn it on", "grab the remote")
    const GEN = [[/ (turn|put) (on|.+ on) | start /, 'on', true], [/ (turn|put) (off|.+ off) | stop /, 'on', false], [/ open /, 'open', true], [/ close /, 'open', false],
      [/ (take|grab|get|pick up) /, 'take', true], [/ put (.+ )?(back|away|down) /, 'take', false]];
    for (const [re, k, v] of GEN) if (re.test(s) && o.acts?.[k] && !o.acts[k].hidden) { act = { k, v }; break; }
  }
  if (!act) { engine.focusOn(o.id); pick(o.id); return; }
  engine.focusOn(o.id, { walk: false });
  if (engine.act(o.id, act.k, act.v)) sound.one('click');
}

// ---------- missions ----------
function renderMissions(sh) {
  const list = MISSIONS[inRoom] || [];
  fill(sh, h('div', { class: 'missions' },
    planLine(),
    h('p', { class: 'muted small' }, L('Toque em "Começar" e siga as instruções em inglês: toque nos objetos ou dê comandos.', 'Tap "Start" and follow the English instructions: tap things or type/say commands.')),
    DID[inRoom] ? didCard() : null,
    h('ul', { class: 'mlist' }, list.map(m => {
      const rec = S().missions[m.id];
      return h('li', null, h('div', null, h('b', { lang: 'en' }, m.en), imm() ? null : h('small', null, ` · ${m.pt}`), h('small', { class: 'muted' }, ` · ${m.steps.length} ${L('passos', 'steps')}${rec?.done ? ` · ✓ ×${rec.done}` : ''}`)),
        h('button', { class: 'btn primary', onclick: () => startMission(m) }, t('missionStart')));
    })),
    commandBar()));
}
function didCard() {
  const rr = S().did?.rounds?.[inRoom];
  return h('div', { class: 'fd-card' },
    h('div', null,
      h('b', null, L('Faça e diga', 'Do and say')), imm() ? null : h('small', { lang: 'en' }, ' · Do and say'),
      rr?.done ? h('small', { class: 'muted' }, ` · ✓ ×${rr.done}`) : null,
      h('p', { class: 'small' }, L('Faça 6 ações neste cômodo. Depois de cada uma, diga em inglês o que você fez, no passado: "I opened the fridge."', 'Do 6 things in this room. After each one, say what you did, in the past: "I opened the fridge."'))),
    h('button', { class: 'btn primary', onclick: startDid }, t('missionStart')));
}
function startMission(m) {
  if (!engine) return;
  if (did) endDid(false);
  engine.setStates(m.setup);
  mission = { m, i: 0, hints: 0, t0: Date.now() };
  showStep();
  setSheet('explore');
}
function showStep() {
  const b = $('#mbanner'); if (!b || !mission) return;
  const { m, i } = mission;
  const st = m.steps[i];
  // if the target is already in the asked state, flip it back so the step can be done
  const o = engine?.obj(st.obj);
  if (o && st.val !== undefined && o.st[st.act] === st.val) engine.act(st.obj, st.act, !st.val, { quiet: true, instant: true, force: true });
  b.hidden = false;
  // one compact strip: the instruction, its translation, and icon buttons (names in the help and on long-press)
  fill(b,
    h('div', { class: 'mrow' },
      h('span', { class: 'chip st-mission', title: `${t('step')} ${i + 1}/${m.steps.length}`, 'aria-label': `${t('step')} ${i + 1}/${m.steps.length}` }, `${i + 1}/${m.steps.length}`),
      h('div', { class: 'mtext' },
        h('p', { class: 'say', lang: 'en' }, st.say),
        h('p', { class: 'msub' }, imm() ? null : h('span', null, st.pt), h('span', { lang: 'en' }, m.en))),
      h('button', { class: 'icon-btn', 'aria-label': t('replay'), title: t('replay'), onclick: () => speech.speak(st.say) }, icon('speaker')),
      h('button', { class: 'icon-btn', 'aria-label': t('hintShow'), title: t('hintShow'), onclick: () => { mission.hints++; engine.focusOn(st.obj); engine.select(st.obj); } }, icon('hint')),
      h('button', { class: 'icon-btn', 'aria-label': t('missionQuit'), title: t('missionQuit'), onclick: () => endMission(false) }, icon('close'))));
  speech.speak(st.say);
}
function onAct(ev) {
  const o = engine?.obj(ev.id);
  if (o && (talkOpen || convo.length)) { const a = o.acts[ev.key]; if (a) actLog.push(a.type === 'toggle' ? a.labels[ev.val ? 0 : 1] + (a.full ? '' : ' ' + (o.say || o.w)) : a.labels[0]); }
  if (sheetMode === 'card' && selected === ev.id && cardRefresh) cardRefresh();
  if (did) { didActed(ev); return; }
  if (!mission) return;
  const st = mission.m.steps[mission.i];
  if (ev.id === st.obj && ev.key === st.act && (st.val === undefined || ev.val === st.val)) {
    sound.one('success');
    mission.i++;
    if (mission.i >= mission.m.steps.length) return endMission(true);
    setTimeout(showStep, 700);
  }
}
function endMission(done) {
  const b = $('#mbanner'); if (b) { b.hidden = true; clear(b); }
  if (done && mission) {
    const id = mission.m.id;
    const lv0 = game.levelFromXp(S().profile.xp).level;
    const mroom = inRoom;
    store.change(s => { const r = (s.missions[id] ||= { done: 0, best: 0 }); r.done++; const pl = plan.dayPlan(store.day()); pl.mi[mroom] = (pl.mi[mroom] || 0) + 1; const ms = Date.now() - mission.t0; r.best = r.best ? Math.min(r.best, ms) : ms; store.day().missions++; s.profile.xp += game.XP.mission; });
    notify(`${t('missionDone')} +${game.XP.mission} XP`, 'gold'); speech.speak('Mission complete! Great job.');
    sound.one('fanfare');
    afterProgress(lv0);
  }
  mission = null;
  engine?.select(null);
  renderRoomChrome();
  if (sheetMode === 'missions') renderMissions($('#sheet'));
  else if (sheetMode === 'explore') renderExplore($('#sheet'));
}

// ---------- Faça e diga (Do and say) ----------
// The app asks for an action ("Open the fridge."), the learner does it in 3D (tap, or a typed/spoken command),
// then answers "What did you just do?" in the simple past. Kept apart from the word reviews (SRS): it practices
// verbs, and its results are saved per sentence in s.did, for choosing what to ask next time.
let did = null;   // { items, i, phase: 'do' | 'say', tries, res: [], t0, room }
const DID_Q = 'What did you just do?';
function didState(id, key) {
  const o = engine?.obj(id); if (!o || !o.acts?.[key]) return undefined;
  return o.acts[key].type === 'toggle' ? !!o.st[key] : null;
}
function startDid() {
  if (!engine || !DID[inRoom]) return;
  if (mission) endMission(false);
  const items = pickRound(DID[inRoom], S().did?.items || {}, didState, 6);
  if (!items.length) { notify(L('Nada para fazer agora.', 'Nothing to do right now.')); return; }
  did = { items, i: 0, phase: 'do', tries: 0, res: [], t0: Date.now(), room: inRoom };
  placeLabels();
  setSheet('explore');
  didBanner(true);
}
function didItem() { return did?.items[did.i]; }
function didBanner(talk) {
  const b = $('#mbanner'); if (!b || !did) return;
  const it = didItem(), n = did.items.length, ask = did.phase === 'do';
  const say = ask ? it.say : DID_Q;
  b.hidden = false;
  fill(b,
    h('div', { class: 'mrow' },
      h('span', { class: 'chip st-mission', 'aria-label': `${t('step')} ${did.i + 1}/${n}` }, `${did.i + 1}/${n}`),
      h('div', { class: 'mtext' },
        h('p', { class: 'say', lang: 'en' }, say),
        h('p', { class: 'msub' }, imm() ? null : h('span', null, ask ? it.pt : L('Responda em inglês, no passado.', '')), h('span', { lang: 'en' }, 'Do and say'))),
      h('button', { class: 'icon-btn', 'aria-label': t('replay'), title: t('replay'), onclick: () => speech.speak(say) }, icon('speaker')),
      ask ? h('button', { class: 'icon-btn', 'aria-label': t('hintShow'), title: t('hintShow'), onclick: () => { const o = it.objs.find(x => engine?.obj(x)); if (o) { engine.focusOn(o); engine.select(o); } } }, icon('hint')) : null,
      h('button', { class: 'icon-btn', 'aria-label': t('missionQuit'), title: t('missionQuit'), onclick: () => endDid(false) }, icon('close'))));
  if (talk) speech.speak(say);
}
// the action asked for was done: now say it
function didActed(ev) {
  const it = didItem();
  if (!it || did.phase !== 'do' || !it.objs.includes(ev.id) || ev.key !== it.a || (it.v !== undefined && ev.val !== it.v)) return false;
  sound.one('success');
  did.phase = 'say'; did.tries = 0;
  engine?.select(null); selected = null;
  setTimeout(() => { if (!did || did.phase !== 'say') return; didBanner(false); setSheet('explore'); setTimeout(() => did?.phase === 'say' && speech.speak(DID_Q), 900); }, 700);
  return true;
}
const ruleTip = r => ({
  ed: L('Regular: + ed.', 'Regular: + ed.'), d: L('Regular: termina em e, só + d.', 'Regular: ends in e, just add d.'),
  ied: L('Regular: y vira ied.', 'Regular: y becomes ied.'), double: L('Regular: dobra a última consoante + ed.', 'Regular: double the last consonant + ed.'),
  same: L('Irregular: no passado fica igual.', 'Irregular: the past is the same word.'), irregular: L('Irregular: decore esta forma.', 'Irregular: learn this form by heart.'),
})[r];
function renderDid(sh) {
  const it = didItem();
  if (did.phase === 'do') {
    fill(sh, h('div', { class: 'explore' },
      h('p', { class: 'muted howto' }, L('Faça o que a frase pede: toque no objeto e escolha a ação, ou digite o comando abaixo.', 'Do what the sentence says: tap the thing and choose the action, or type the command below.')),
      commandBar(t('commandShort'))));
    return;
  }
  const w = byId[objW[it.objs[0]]] || { en: '', alt: [] };
  const input = h('input', { type: 'text', class: 'cmd', placeholder: 'I …', 'aria-label': DID_Q, lang: 'en', autocapitalize: 'sentences', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done' });
  const fb = h('div', { class: 'fd-fb', 'aria-live': 'polite' });
  const hintBox = h('p', { class: 'hintbox', lang: 'en', hidden: true });
  const acts = h('div', { class: 'row wrap' });
  let hints = 0;
  const showAnswer = (lead) => {
    input.disabled = true;
    fill(fb, lead || null,
      h('p', { class: 'model' }, h('span', { class: 'lbl' }, t('model')), h('span', { lang: 'en' }, it.did[0]), ' ', audioPair(it.did[0])),
      imm() ? null : h('p', { class: 'pt' }, it.dpt),
      h('p', { class: 'muted small' }, h('span', { lang: 'en' }, `${it.b} → ${it.p}`), ' · ', ruleTip(pastRule(it.b, it.p))));
    speech.speak(it.did[0]);
    fill(acts, h('button', { class: 'btn primary', onclick: didNext }, did.i + 1 < did.items.length ? t('next') : L('Ver resultado', 'See results')));
  };
  const check = () => {
    const val = input.value.trim();
    if (!val) { input.focus(); notify(L('Escreva ou fale o que você fez.', 'Type or say what you did.')); return; }
    const r = checkDid(val, it, w);
    const first = did.tries === 0; did.tries++;
    // right the first time without a hint counts as known; with a hint, or on the second try, it comes back sooner
    if (first) did.res.push({ it, ok: r.ok ? (hints ? 'hint' : true) : false });
    if (r.ok) {
      sound.one('success');
      const note = r.reason === 'perfect' ? L('Para "What did you…?", o inglês americano usa o passado simples:', 'In American English, "What did you…?" takes the simple past:')
        : r.reason === 'spelling' ? L(`Quase: o passado de "${it.b}" se escreve "${it.p}".`, `Almost: the past of "${it.b}" is spelled "${it.p}".`) : null;
      const showDiff = r.verdict === 'close' && r.ops && r.ops.some(o => o.op !== 'eq');
      showAnswer(h('div', null,
        h('p', { class: 'verdict ok' }, r.verdict === 'exact' ? L('Certo!', 'Right!') : L('Quase!', 'Almost!')),
        note ? h('p', { class: 'muted small' }, note) : null,
        showDiff ? h('p', { class: 'model diff' }, h('span', { class: 'lbl' }, t('yourSentence')), h('span', { lang: 'en' }, diffView(r.ops))) : null));
      return;
    }
    sound.one('error');
    const why = {
      tense: L(`Use o passado: ${it.b} → ${it.p}.`, `Use the past: ${it.b} → ${it.p}.`),
      irregular: L(`"${it.b}" é irregular: o passado é "${it.p}".`, `"${it.b}" is irregular: the past is "${it.p}".`),
      verb: L(`Use o verbo da instrução: ${it.b} → ${it.p}.`, `Use the verb from the instruction: ${it.b} → ${it.p}.`),
      particle: L(`Cuidado: "${r.form}" é o contrário de "${r.want}".`, `Careful: "${r.form}" is the opposite of "${r.want}".`),
      'missing-word': L(`Diga também o objeto: ${w.en}.`, `Say the thing too: ${w.en}.`),
    }[r.reason] || L('Ainda não. Confira a frase.', 'Not yet. Check your sentence.');
    if (first) {
      fill(fb, h('p', { class: 'verdict bad' }, why));
      fill(acts,
        h('button', { class: 'btn ghost', onclick: () => showAnswer(h('p', { class: 'verdict bad' }, why)) }, L('Ver resposta', 'Show answer')),
        h('button', { class: 'btn primary', onclick: check }, L('Tentar de novo', 'Try again')));
      input.select();
    } else showAnswer(h('p', { class: 'verdict bad' }, why));
  };
  const mic = h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('tapMic'), onclick: () => {
    if (speech.sttMode() === 'keyboard') { input.focus(); notify(t('kbDictation')); return; }
    mic.classList.add('on');
    speech.listen({ maxMs: 7000, onPartial: x => { input.value = x; } })
      .then(res => { if (res.text) { input.value = res.text; check(); } })
      .catch(e => { if (e?.code === 'keyboard') { input.focus(); notify(t('kbDictation')); } })
      .finally(() => mic.classList.remove('on'));
  } }, icon('mic'));
  fill(acts,
    h('button', { class: 'btn ghost', onclick: () => { hints++; hintBox.hidden = false; hintBox.textContent = hints === 1 ? `${it.b} → ${it.p}` : it.did[0].split(' ').slice(0, 2).join(' ') + ' …'; } }, icon('hint'), t('hint')),
    h('button', { class: 'btn primary', onclick: check }, t('check')));
  fill(sh, h('div', { class: 'explore fd' },
    h('form', { class: 'cmdbar', onsubmit: e => { e.preventDefault(); if (!input.disabled) check(); } }, input, mic),
    hintBox, fb, acts));
  setTimeout(() => input.focus({ preventScroll: true }), 50);
}
function didNext() {
  if (!did) return;
  did.i++; did.phase = 'do'; did.tries = 0;
  if (did.i >= did.items.length) return endDid(true);
  didBanner(true);
  setSheet('explore');
}
function endDid(done) {
  const b = $('#mbanner'); if (b) { b.hidden = true; clear(b); }
  if (!did) return;
  const round = did; did = null;
  const now = Date.now();
  // results: each sentence's count, right first time (without a hint), and whether the last try missed
  store.change(s => {
    const D = (s.did ||= { items: {}, rounds: {} });
    for (const r of round.res) {
      const rec = (D.items[r.it.id] ||= { n: 0, ok: 0, last: 0 });
      rec.n++; if (r.ok === true) rec.ok++; rec.miss = r.ok !== true; rec.last = now;
    }
    if (done) {
      const rr = (D.rounds[round.room] ||= { done: 0, best: 0 }); rr.done++; rr.last = now;
      const okN = round.res.filter(r => r.ok === true).length; rr.best = Math.max(rr.best || 0, okN);
      const pl = plan.dayPlan(store.day()); pl.mi[round.room] = (pl.mi[round.room] || 0) + 1;
      store.day().missions++; s.profile.xp += game.XP.mission;
    }
  });
  placeLabels();
  if (!done) { renderRoomChrome(); setSheet(sheetMode === 'missions' ? 'missions' : 'explore'); return; }
  const lv0 = game.levelFromXp(S().profile.xp - game.XP.mission).level;
  notify(`${L('Faça e diga concluído', 'Do and say done')} +${game.XP.mission} XP`, 'gold');
  sound.one('fanfare');
  afterProgress(lv0);
  const okN = round.res.filter(r => r.ok === true).length;
  const review = round.res.filter(r => r.ok !== true);
  const sh = $('#sheet'); if (!sh) return;
  sheetMode = 'missions'; sh.className = 'sheet sheet-missions';
  renderRoomChrome();
  fill(sh, h('div', { class: 'missions fd-sum' },
    h('p', null, h('b', null, L(`${okN} de ${round.res.length} certas de primeira`, `${okN} of ${round.res.length} right the first time`))),
    h('ul', { class: 'fd-list' }, round.res.map(r => h('li', { class: r.ok === true ? 'ok' : 'bad' }, h('span', { 'aria-hidden': 'true' }, r.ok === true ? '✓ ' : '↻ '), h('span', { lang: 'en' }, r.it.did[0]), imm() ? null : h('small', { class: 'muted' }, ` · ${r.it.dpt}`)))),
    review.length ? h('p', { class: 'small' }, L('Para treinar: ', 'To practice: '), h('span', { lang: 'en' }, [...new Set(review.map(r => `${r.it.b} → ${r.it.p}`))].join(', '))) : null,
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn', onclick: () => setSheet('missions') }, t('close')),
      h('button', { class: 'btn primary', onclick: startDid }, L('Mais 6 ações', '6 more actions')))));
}

// ---------- practice in the room ----------
function startRoomPractice(sh) {
  const explored = new Set((S().explored[inRoom] || []).map(id => objW[id]));
  const words = W.filter(w => w.room === inRoom).sort((a, b) => (explored.has(b.id) ? 1 : 0) - (explored.has(a.id) ? 1 : 0));
  const q = srs.buildQueue(words, S().words, { room: inRoom, size: 12, newLimit: S().settings.newPerSession });
  if (!q.length) { fill(sh, h('div', { class: 'explore' }, planLine(), h('p', null, t('practiceEmpty')))); return; }
  const room = inRoom;
  session = new Practice(sh, practiceCtx({ engine, roomId: inRoom,
    onCompact: c => sh.classList.toggle('compact', c),
    onDone: () => { bumpPlan('pr', room); renderRoomChrome(); return nextStepAction(room); },
    onExit: () => { session = null; setSheet('explore'); },
    onAgain: () => { session?.destroy(); session = null; setSheet('practice'); } }));
  session.start(q);
}

// ---------- tutor ----------
function sceneText() {
  const r = roomById(inRoom);
  const objs = (engine?.room?.objects || []).map(o => {
    const w = wordOf(o); const st = Object.entries(o.st || {}).filter(([k]) => o.acts?.[k] && !o.acts[k].hidden).map(([k, v]) => `${k}: ${v ? 'yes' : 'no'}`);
    return `${o.id} = ${w ? w.en : o.w}${st.length ? ' (' + st.join(', ') + ')' : ''}`;
  });
  const words = W.filter(w => w.room === inRoom);
  const learning = words.filter(w => ['learning', 'due'].includes(srs.status(S().words[w.id]))).slice(0, 8);
  const fresh = words.filter(w => srs.status(S().words[w.id]) === 'new').slice(0, 6);
  const cats = {}; for (const e of S().errors) cats[e.cat] = (cats[e.cat] || 0) + 1;
  const top = Object.entries(cats).sort((a, b) => b[1] - a[1]).slice(0, 3).map(c => c[0]);
  return [
    `Room: ${r.en} (${r.blurb[1]}) Time of day: ${r.time}.`,
    `Objects (id = name, state): ${objs.join('; ')}.`,
    `Target words the learner is practicing: ${learning.map(w => w.en).join(', ') || 'none yet'}. New words to bring in: ${fresh.map(w => w.en).join(', ') || 'none'}.`,
    top.length ? `Recurring mistakes to watch: ${top.join(', ')}.` : '',
    imm() ? 'Mode: full immersion. Use English only, never Portuguese.' : 'Mode: assisted. Still reply in English; if the learner is stuck you may add a very short Portuguese hint in brackets.',
  ].filter(Boolean).join('\n');
}
function renderTalk() {
  const sh = $('#sheet'); if (!sh || !inRoom) return;
  const pv = tutor.provider();
  if (!pv) {
    fill(sh, h('div', { class: 'talk off' }, h('h3', null, t('tutorTitle')), h('p', null, t('tutorOff')),
      h('p', { class: 'muted small' }, tutor.inClaude ? t('tutorHowArtifact') : t('tutorHowKey')),
      !tutor.inClaude ? h('a', { class: 'btn', href: '#prefs' }, icon('gear'), t('prefs')) : null));
    return;
  }
  const log = h('div', { class: 'chat', id: 'chat', 'aria-live': 'polite' });
  const input = h('textarea', { class: 'answer', rows: 1, lang: 'en', placeholder: t('tutorPlaceholder'), 'aria-label': t('tutorPlaceholder'), autocapitalize: 'sentences', spellcheck: 'true', enterkeyhint: 'send',
    onkeydown: e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } } });
  const mic = h('button', { class: 'icon-btn', 'aria-label': t('tapMic'), onclick: () => {
    if (speech.sttMode() === 'keyboard') { input.focus(); notify(t('kbDictation')); return; }
    mic.classList.add('on');
    speech.listen({ maxMs: 12000, onPartial: x => { input.value = x; } })
      .then(res => { if (res.text) input.value = res.text; })
      .catch(e => { if (e?.code === 'keyboard') { input.focus(); notify(t('kbDictation')); } })
      .finally(() => mic.classList.remove('on'));
  } }, icon('mic'));
  const send = () => { const v = input.value.trim(); if (!v || tutorBusy) return; input.value = ''; talk(v); };
  const startBtn = h('button', { class: 'btn primary', onclick: () => talk(null) }, icon('chat'), t('tutorStart'));
  fill(sh, h('div', { class: 'talk' }, log,
    convo.length ? h('form', { class: 'cmdbar', onsubmit: e => { e.preventDefault(); send(); } }, input, mic, h('button', { class: 'icon-btn', type: 'submit', 'aria-label': t('send') }, icon('send')))
      : h('div', { class: 'center' }, h('p', { class: 'muted small' }, pv === 'claude' ? L('Usa o Claude da sua conta. Pode pedir permissão na primeira vez.', 'Uses Claude from your account. It may ask for permission the first time.') : L('Usa sua chave da API (cobrança na sua conta).', 'Uses your API key (billed to your account).')), startBtn)));
  drawChat();
}
function drawChat() {
  const log = $('#chat'); if (!log) return;
  clear(log);
  convo.forEach((m, i) => {
    if (m.role === 'user') {
      if (m.hiddenText) return;
      log.append(h('div', { class: 'msg me', lang: 'en' }, m.shown || m.text));
    } else {
      const d = m.data;
      const prevUser = convo[i - 1];
      if (d.correction && prevUser && !prevUser.hiddenText) log.append(h('div', { class: 'msg fix' },
        h('span', { class: 'lbl' }, t('correction')), h('s', { lang: 'en' }, d.correction.you_said), ' → ', h('b', { lang: 'en' }, d.correction.better), ' ', audioPair(d.correction.better),
        h('small', null, imm() ? d.correction.why_en : d.correction.why_pt)));
      log.append(h('div', { class: 'msg bot', lang: 'en' }, d.reply, ' ', audioPair(d.reply),
        d.look_at && engine?.obj(d.look_at) ? h('button', { class: 'chip-btn', onclick: () => { engine.focusOn(d.look_at); engine.select(d.look_at); } }, icon('eye'), L('Dica visual', 'Visual hint')) : null));
    }
  });
  if (tutorBusy) log.append(h('div', { class: 'msg bot typing' }, h('span', null), h('span', null), h('span', null)));
  log.scrollTop = log.scrollHeight;
}
async function talk(text) {
  const first = !convo.length;
  const ctxNote = actLog.length ? `\n\n[What I did in the room since my last message: ${actLog.slice(-6).join('; ')}.]` : '';
  actLog = [];
  if (first) convo.push({ role: 'user', text: `(I just walked into the room. Please start our conversation.)${ctxNote}`, hiddenText: true });
  else { convo.push({ role: 'user', text: text + ctxNote, shown: text }); store.change(s => { store.day().talk++; s.profile.xp += game.XP.talk; }); afterProgress(); }
  tutorBusy = new AbortController();
  if (first) renderTalk(); else drawChat();
  try {
    const { data, raw } = await tutor.turn(convo, sceneText(), { signal: tutorBusy.signal });
    convo.push({ role: 'assistant', data, raw });
    if (data.correction && !first) logError(data.correction);
    if (S().settings.tutorVoice) speech.speak(data.reply, { speaker: 2 });
  } catch (e) {
    convo.pop();
    if (first) convo = [];
    const msg = tutorError(e, getLang()); if (msg) notify(msg, 'bad');
  }
  tutorBusy = null;
  if (talkOpen) { if (first || !$('#chat')) renderTalk(); else drawChat(); }
}

// ---------- labels over objects ----------
const SVGNS = 'http://www.w3.org/2000/svg';
function buildLabels(room) {
  const box = $('#labels'); if (!box) return;
  clear(box); labelEls = {};
  const svg = document.createElementNS(SVGNS, 'svg'); svg.setAttribute('class', 'lbl-lines'); box.append(svg);
  for (const o of room.objects) {
    const w = wordOf(o); if (!w) continue;
    const el = h('span', { class: 'lbl3d', lang: 'en' }, w.en); el.hidden = true; box.append(el); labelEls[o.id] = el;
    // a thin line with a dot on the thing, drawn when the label had to move away from it
    const g = document.createElementNS(SVGNS, 'g'); g.style.display = 'none';
    for (const c of ['halo', 'ln']) { const l = document.createElementNS(SVGNS, 'line'); l.setAttribute('class', c); g.append(l); }
    const dot = document.createElementNS(SVGNS, 'circle'); dot.setAttribute('r', '2.5'); g.append(dot);
    svg.append(g); el._ln = g;
  }
  placeLabels();
}
function setLeader(el, a) {
  const g = el._ln; if (!g) return;
  if (!a) { if (g.style.display !== 'none') g.style.display = 'none'; return; }
  g.style.display = ''; g.classList.toggle('sel', el.classList.contains('sel'));
  const [x1, y1, x2, y2] = a.map(Math.round);
  for (const l of g.querySelectorAll('line')) { l.setAttribute('x1', x1); l.setAttribute('y1', y1); l.setAttribute('x2', x2); l.setAttribute('y2', y2); }
  g.lastChild.setAttribute('cx', x2); g.lastChild.setAttribute('cy', y2);
}
// Labels: each sits just above its object as seen on screen. Nearest (and the selected one) first;
// a label that would cover another tries a few nearby spots, else it waits until there is room.
// Labels under the panels (top bar, bottom sheet) are hidden, and so are labels of things that barely
// show (past the screen edge, under the sheet): a name beside the wrong thing teaches the wrong word.
// (sy 'b': just below the object, for flat things such as a pan, whose top edge is crowded)
const LABEL_SPOTS = [[0, 0], [-1, 0], [1, 0], [0, 'b'], [0, -1], [-1, -1], [1, -1], [0, 1]];
const BIG_SPOTS = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [-2, 0], [2, 0], [0, -2], [0, 2]];
// on the object's own front, from its top down (for things under a worktop: never above, on the worktop)
const LID_SPOTS = [[0, 0], [0, 1], [-1, 0], [1, 0], [-1, 1], [1, 1], [0, 2]];
// While an exercise or a mission is open the names stay hidden: they would give the answer away.
// The eye setting is kept; the names come back when the exercise or mission ends.
const labelsPaused = () => !!(session || mission || did);
function placeLabels() {
  const on = S().settings.labels && !labelsPaused();
  const box = $('#labels'); if (!box || !engine?.room) return;
  box.hidden = !on; if (!on) return;
  const W0 = engine.vw || box.clientWidth, H0 = engine.vh || box.clientHeight;
  const ins = engine.insetT || { top: 0, bottom: 0 };
  const lo = ins.top, hi = H0 - ins.bottom;
  const max = W0 < 500 ? 12 : 16;
  const cand = [];
  for (const id in labelEls) {
    const p = engine.project(id), el = labelEls[id];
    // (a thing with a box is judged below by how much of it shows: a whiteboard whose top is past the
    // screen edge still gets its label on it)
    if (!(p && p.visible && p.dist < (engine.room?.labelDist || 7) && (p.box || (p.y > lo + 8 && p.y < hi + 4)))) { el.hidden = true; continue; }
    if (el.hidden) el.hidden = false;
    if (!el._w) { el._w = el.offsetWidth; el._h = el.offsetHeight; }
    const bx = p.box;
    if (bx) {
      // how much of it shows between the screen edges and the panels
      const visW = Math.min(bx.x1, W0) - Math.max(bx.x0, 0), visH = Math.min(bx.y1, hi) - Math.max(bx.y0, lo);
      if (visW < Math.min(el._w * 0.6, (bx.x1 - bx.x0) * 0.5) || visH < Math.min(14, (bx.y1 - bx.y0) * 0.3)) { el.hidden = true; continue; }
    }
    // furniture and appliances seen from across the room (dishwasher, oven, cabinet, counter) carry their
    // label on themselves; so do things under a worktop; anything else gets it just above its top edge
    // (or anything that fills a large part of the view, even up close: a counter, a fridge)
    const big = !!bx && bx.y1 - bx.y0 > el._h * 2.6 && bx.x1 - bx.x0 > el._w * 0.9 &&
      (p.dist > 1.7 || Math.min(bx.x1, W0) - Math.max(bx.x0, 0) > W0 * 0.45 || Math.min(bx.y1, hi) - Math.max(bx.y0, lo) > (hi - lo) * 0.45);
    const lid = !big && !!bx && p.lid && Math.min(bx.y1, hi) - Math.max(bx.y0, lo) > el._h * 2.2;
    cand.push({ id, p, el, big, lid, inside: big || lid, area: bx ? (bx.x1 - bx.x0) * (bx.y1 - bx.y0) : 0 });
  }
  // which words get a label: the selected one, then the nearest; then they are laid out small things
  // first (nearest first) and big ones last (smallest first), so big labels can avoid the small things
  cand.sort((a, b) => (b.id === selected) - (a.id === selected) || a.p.dist - b.p.dist);
  for (const c of cand.splice(max)) c.el.hidden = true;
  cand.sort((a, b) => (b.id === selected) - (a.id === selected) || a.inside - b.inside || (a.inside ? a.area - b.area : a.p.dist - b.p.dist));
  const placed = [], objs = [];
  const hits = (r, q, px = 3, py = 2) => r.x0 < q.x1 + px && r.x1 > q.x0 - px && r.y0 < q.y1 + py && r.y1 > q.y0 - py;
  // the other small labelled things on screen: a label must not hide much of one (it would seem to name it)
  const things = cand.filter(c => !c.inside && c.p.box).map(c => { const q = c.p.box; return { id: c.id, x0: q.x0, x1: q.x1, y0: Math.max(q.y0, lo), y1: Math.min(q.y1, hi) }; });
  const covers = (r, q) => {
    const ow = Math.min(r.x1, q.x1) - Math.max(r.x0, q.x0), oh = Math.min(r.y1, q.y1) - Math.max(r.y0, q.y0);
    return ow > 0 && oh > 0 && ow * oh > 0.15 * Math.max(1, (q.x1 - q.x0) * (q.y1 - q.y0));
  };
  for (const { id, p, el, big, lid, inside } of cand) {
    const w = el._w, hh = el._h, bx = p.box;
    // keep a label on screen when its object reaches past the edge, but still over the part that shows
    const cx = Math.min(Math.max(p.x, w / 2 + 4), W0 - w / 2 - 4);
    if (bx) {
      const vx0 = Math.max(bx.x0, 0), vx1 = Math.min(bx.x1, W0), m = Math.min(10, (vx1 - vx0) / 2);
      if (cx < vx0 + m || cx > vx1 - m) { el.hidden = true; el._spot = null; continue; }
    }
    const objH = bx ? bx.y1 - Math.max(bx.y0, 0) : 0;
    const base = big ? (Math.max(bx.y0, lo) + Math.min(bx.y1, hi)) / 2 + hh / 2 : lid ? Math.max(bx.y0, lo) + hh + 6 : p.y;
    const spots = big ? BIG_SPOTS : lid ? LID_SPOTS : LABEL_SPOTS;
    let spot = null;
    // the ideal spot first, then the one it had last time (steadier while the view moves), then the rest
    const order = el._spot > 0 && el._spot < spots.length ? [0, el._spot, ...spots.keys()] : spots.keys();
    for (const k of order) {
      const [sx, sy] = spots[k];
      if (sy === 'b' && !bx) continue;
      if (sy > 0 && !big && objH < hh * 2.2) continue;  // only inside an object tall enough to show both
      const x0 = cx - w / 2 + sx * (w / 2 + 6), y1 = sy === 'b' ? bx.y1 + 3 + hh : base + sy * (hh + 3);
      const r = { x0, x1: x0 + w, y0: y1 - hh, y1 };
      if (r.x0 < 2 || r.x1 > W0 - 2 || r.y0 < lo || r.y1 > hi) continue;
      if (placed.some(q => hits(r, q))) continue;
      // a label on a thing's front must stay on it, and not sit on a smaller labelled thing (it would name the wrong one)
      if (inside && (r.x0 < bx.x0 - 2 || r.x1 > bx.x1 + 2 || r.y0 < bx.y0 || r.y1 > bx.y1)) continue;
      if (inside && objs.some(q => hits(r, q, 0, 0))) continue;
      if (inside && !engine.onThing(id, (r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2)) continue;  // on it, not on what is in front
      if (!inside && things.some(q => q.id !== id && covers(r, q))) continue;
      spot = [k, r]; break;
    }
    if (!spot) { el.hidden = true; el._spot = null; continue; }
    el._spot = spot[0]; placed.push(spot[1]);
    if (bx) objs.push({ x0: bx.x0, x1: bx.x1, y0: Math.max(bx.y0, lo), y1: Math.min(bx.y1, hi) });
    el.classList.toggle('sel', id === selected);
    el.style.transform = `translate(${Math.round(spot[1].x0)}px, ${Math.round(spot[1].y0)}px)`;
    // a label that ended up away from its thing points at it: from its edge to the nearest point inside the thing
    let lead = null;
    // (only for small things: the box of a big one, a chair, holds empty space the line could point at)
    if (bx && !inside && (bx.x1 - bx.x0) * (bx.y1 - bx.y0) < 3 * w * hh) {
      const r = spot[1], vx0 = Math.max(bx.x0, 0), vx1 = Math.min(bx.x1, W0), vy0 = Math.max(bx.y0, lo), vy1 = Math.min(bx.y1, hi);
      const mx = Math.min(8, (vx1 - vx0) / 2), my = Math.min(8, (vy1 - vy0) / 2);
      const ax = Math.min(Math.max((r.x0 + r.x1) / 2, vx0 + mx), vx1 - mx), ay = Math.min(Math.max((r.y0 + r.y1) / 2, vy0 + my), vy1 - my);
      const ex = Math.min(Math.max(ax, r.x0 + 6), r.x1 - 6), ey = Math.min(Math.max(ay, r.y0), r.y1);
      if (Math.hypot(ax - ex, ay - ey) > 12) lead = [ex, ey, ax, ay];
    }
    el._lead = lead;
  }
  for (const id in labelEls) { const el = labelEls[id]; setLeader(el, el.hidden ? null : el._lead); }
}

// test/debug handle (used by the automated tests; harmless for users)
window.__ie4d = { get engine() { return engine; }, get store() { return store; }, get session() { return session || reviewSession; }, get mission() { return mission; }, get did() { return did; }, startDid: () => startDid(), get viewer() { return viewer; },
  runCommand, pick, startMission: id => startMission(allMissions().find(m => m.id === id)), setSheet, placeLabels, words: () => W, tutor: () => tutor };

boot();
