// Progress storage.
// - Always: localStorage on this device (fast, offline).
// - In Claude (artifact runtime): also the `db` capability, in the viewer's private area
//   data/users/<id>/…, so progress survives across devices and browser resets.
// Documents are split (profile + one per room) to keep each small; each is written only
// when it changed, one write at a time.

const KEY = 'ie4d-v1';
const VERSION = 1;
// Settings tied to one device (its voices, screen/GPU, speakers, the API key): kept local in cloud merges.
const DEVICE_SETTINGS = ['apiKey', 'quality', 'voice', 'volume', 'sound', 'claudeVoice'];

export function blankState() {
  return {
    v: VERSION, updated: 0,
    profile: { xp: 0, created: Date.now(), streak: 0, bestStreak: 0, lastGoalDay: '', name: '' },
    settings: { mode: 'assisted', showPt: false, sound: true, volume: 0.6, voice: '', rate: 0.95, quality: 'auto',
      dailyGoal: 20, newPerSession: 6, labels: false, tutorVoice: true, recVoice: true, apiKey: '', claudeVoice: false, pretest: true },
    words: {},           // id -> SRS record
    days: {},            // YYYY-MM-DD -> {ex, ok, newW, listen, speak, prod, missions, talk}
    missions: {},        // missionId -> {done: n, best: ts}
    badges: {},          // badgeId -> ts
    explored: {},        // roomId -> [objectIds tapped]
    errors: [],          // tutor corrections [{t, you, better, why}]
    claims: [],          // sentences the person marked "right too" in Produce [{t, id, model, you, v}]
    did: { items: {}, rounds: {} },   // Faça e diga: per sentence {n, ok, miss, last}; per room {done, best, last}
    challenges: { day: '', list: [] },
    seen: {},            // one-time things already shown: guide, roomHelp
    planRoom: null,      // room of today's plan (plan.js); each day also keeps days[d].plan
  };
}

export const today = (d = new Date()) => {
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
};

function merge(base, saved) {
  if (!saved || typeof saved !== 'object') return base;
  const out = { ...base, ...saved };
  out.profile = { ...base.profile, ...(saved.profile || {}) };
  out.settings = { ...base.settings, ...(saved.settings || {}) };
  for (const k of ['words', 'days', 'missions', 'badges', 'explored']) out[k] = { ...(saved[k] || {}) };
  out.errors = Array.isArray(saved.errors) ? saved.errors.slice(-60) : [];
  out.claims = Array.isArray(saved.claims) ? saved.claims.slice(-40) : [];
  out.challenges = saved.challenges || base.challenges;
  out.seen = { ...(saved.seen || {}) };
  out.did = { items: { ...(saved.did?.items || {}) }, rounds: { ...(saved.did?.rounds || {}) } };
  return out;
}

export class Store {
  constructor(roomIds, wordsById) {
    this.roomIds = roomIds; this.wordsById = wordsById;
    this.state = blankState();
    this.listeners = new Set();
    this.db = null; this.uid = null; this.cloud = 'off'; // off | connecting | on | error
    this.lastSaved = {}; this.writing = {}; this.pending = {};
    this.timer = null;
  }
  loadLocal() {
    try { const raw = localStorage.getItem(KEY); if (raw) this.state = merge(blankState(), JSON.parse(raw)); }
    catch (e) { /* storage unavailable: run in memory */ }
    return this.state;
  }
  get s() { return this.state; }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { for (const f of this.listeners) try { f(this.state); } catch (e) { console.error(e); } }

  day(d = today()) {
    return (this.state.days[d] ||= { ex: 0, ok: 0, newW: 0, listen: 0, speak: 0, prod: 0, missions: 0, talk: 0 });
  }
  change(fn) { fn(this.state); this.state.updated = Date.now(); this.emit(); this.scheduleSave(); }

  scheduleSave() { clearTimeout(this.timer); this.timer = setTimeout(() => this.save(), 700); }
  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.state)); this.localOk = true; } catch (e) { this.localOk = false; }
    if (this.db && this.uid) this.pushCloud();
  }

  // ---- cloud (Claude artifact db) ----
  docs() {
    const s = this.state;
    const byRoom = {};
    for (const id of this.roomIds) byRoom[id] = {};
    for (const [wid, rec] of Object.entries(s.words)) {
      const room = this.wordsById[wid]?.room; if (room) byRoom[room][wid] = rec;
    }
    const profile = { v: s.v, updated: s.updated, profile: s.profile, settings: { ...s.settings, apiKey: '' }, days: pruneDays(s.days),
      missions: s.missions, badges: s.badges, explored: s.explored, errors: s.errors.slice(-40), claims: (s.claims || []).slice(-40), challenges: s.challenges, seen: s.seen, planRoom: s.planRoom, did: s.did };
    const out = { profile };
    for (const id of this.roomIds) out['words-' + id] = { updated: s.updated, words: byRoom[id] };
    return out;
  }
  async connectCloud(claude) {
    if (!claude?.use) return;
    this.cloud = 'connecting'; this.emit();
    try {
      const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
      if (!db || !user) { this.cloud = 'off'; this.emit(); return; }
      const uid = await user.id();
      if (!uid) { this.cloud = 'off'; this.emit(); return; }
      const base = `data/users/${uid}/`;
      const names = ['profile', ...this.roomIds.map(r => 'words-' + r)];
      // Read what is stored before ever writing: a cached or timed-out read must not be taken
      // for "nothing saved", or this device would overwrite progress made on another one.
      let snaps = null;
      for (let tryN = 0; tryN < 3; tryN++) {
        snaps = await withTimeout(Promise.all(names.map(n => db.doc(base + n).get())), 10000);
        if (!snaps.some(sn => sn?.metadata?.fromCache)) break;
        snaps = null; await new Promise(r => setTimeout(r, 1500));
      }
      if (!snaps) throw new Error('only cached data');
      const remote = {};
      names.forEach((n, i) => { const sn = snaps[i]; if (sn && sn.exists) remote[n] = sn.data(); });
      this.mergeRemote(remote);
      this.db = db; this.uid = uid;   // writes are enabled only after a real read
      this.cloud = 'on'; this.emit();
      this.save();
      // progress made on another device while this one is open
      for (const n of names) {
        const ref = db.doc(base + n);
        if (typeof ref.onSnapshot === 'function') try {
          ref.onSnapshot(sn => { if (sn?.exists && !sn.metadata?.fromCache) this.mergeRemote({ [n]: sn.data() }); }, () => {});
        } catch (e) { /* live updates optional */ }
      }
    } catch (e) {
      console.warn('cloud sync unavailable', e);
      this.cloud = 'error'; this.emit();
    }
  }
  mergeRemote(remote) {
    const p = remote.profile;
    if (!p && !Object.keys(remote).length) return;
    const s = this.state;
    // per-word merge: keep the record with the latest attempt
    for (const [k, doc] of Object.entries(remote)) {
      if (!k.startsWith('words-') || !doc?.words) continue;
      for (const [wid, rec] of Object.entries(doc.words)) {
        const mine = s.words[wid];
        if (!mine || (rec.last || 0) > (mine.last || 0)) s.words[wid] = JSON.parse(JSON.stringify(rec));
      }
    }
    if (p && (p.updated || 0) > (s.updated || 0)) {
      // Settings tied to this device (voice list, screen/GPU, speakers, key) never come from the cloud.
      const local = Object.fromEntries(DEVICE_SETTINGS.map(k => [k, s.settings[k]]));
      s.profile = { ...s.profile, ...p.profile, xp: Math.max(s.profile.xp, p.profile?.xp || 0) };
      s.settings = { ...s.settings, ...p.settings, ...local };
      s.missions = { ...s.missions, ...p.missions }; s.badges = { ...s.badges, ...p.badges };
      s.explored = { ...p.explored, ...s.explored }; s.errors = p.errors || s.errors; s.claims = p.claims || s.claims || []; s.challenges = p.challenges || s.challenges; s.seen = { ...(p.seen || {}), ...(s.seen || {}) }; s.planRoom = s.planRoom || p.planRoom || null;
      s.days = { ...p.days, ...s.days };
    } else if (p) {
      s.profile.xp = Math.max(s.profile.xp, p.profile?.xp || 0);
      s.days = { ...p.days, ...s.days };
      s.badges = { ...p.badges, ...s.badges };
    }
    // Faça e diga: per sentence and per room, the latest record wins, whichever profile is newer
    if (p?.did) {
      const D = (s.did ||= { items: {}, rounds: {} });
      for (const k of ['items', 'rounds']) for (const [id, rec] of Object.entries(p.did[k] || {})) {
        const mine = (D[k] ||= {})[id];
        if (!mine || (rec.last || 0) > (mine.last || 0)) D[k][id] = { ...rec };
      }
    }
    this.emit();
  }
  async pushCloud() {
    const docs = this.docs();
    const base = `data/users/${this.uid}/`;
    for (const [name, data] of Object.entries(docs)) {
      const json = JSON.stringify(data);
      if (this.lastSaved[name] === json) continue;
      if (this.writing[name]) { this.pending[name] = true; continue; }
      this.writing[name] = true;
      try { await this.db.doc(base + name).set(JSON.parse(json)); this.lastSaved[name] = json; this.cloud = 'on'; }
      catch (e) { console.warn('cloud write failed', name, e); this.cloud = 'error'; }
      finally {
        this.writing[name] = false;
        if (this.pending[name]) { this.pending[name] = false; this.scheduleSave(); }
      }
    }
    this.emit();
  }

  exportJSON() { return JSON.stringify(this.state); }
  importJSON(text) {
    const data = JSON.parse(text);
    if (!data || data.v !== VERSION || typeof data.words !== 'object') throw new Error('invalid backup');
    this.state = merge(blankState(), data); this.state.updated = Date.now(); this.emit(); this.save();
  }
  reset() { const keep = this.state.settings; this.state = blankState(); this.state.settings = keep; this.state.updated = Date.now(); this.emit(); this.save(); }
}

function pruneDays(days) {
  const keys = Object.keys(days).sort().slice(-120);
  return Object.fromEntries(keys.map(k => [k, days[k]]));
}
function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}
