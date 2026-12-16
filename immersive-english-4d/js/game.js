// XP, levels, streaks, badges, daily challenges and weekly goals.
// Design rule: reward consistency (daily goal, streak, weekly days) more than speed or volume.
import { today } from './store.js';

export const XP = { correct: 10, hint: 5, speak: 15, mission: 60, goal: 40, challenge: 25, talk: 4, explore: 2, newWord: 5 };

export function levelFromXp(xp) {
  // level n needs 120 * n^1.4 cumulative XP (gentle curve)
  let n = 1;
  while (xp >= Math.round(120 * Math.pow(n, 1.4))) n++;
  const prev = n === 1 ? 0 : Math.round(120 * Math.pow(n - 1, 1.4));
  const next = Math.round(120 * Math.pow(n, 1.4));
  return { level: n, into: xp - prev, need: next - prev, pct: Math.round(((xp - prev) / (next - prev)) * 100) };
}

// Deterministic daily challenges from the date (same three all day).
const POOL = [
  { id: 'review', pt: 'Revise {n} palavras', en: 'Review {n} words', n: 12, metric: 'ex' },
  { id: 'listen', pt: 'Acerte {n} exercícios de escuta', en: 'Get {n} listening exercises right', n: 5, metric: 'listen' },
  { id: 'speak', pt: 'Fale {n} frases em voz alta', en: 'Say {n} sentences out loud', n: 5, metric: 'speak' },
  { id: 'prod', pt: 'Escreva {n} frases em inglês', en: 'Write {n} sentences in English', n: 4, metric: 'prod' },
  { id: 'mission', pt: 'Complete {n} missão', en: 'Complete {n} mission', n: 1, metric: 'missions' },
  { id: 'new', pt: 'Aprenda {n} palavras novas', en: 'Learn {n} new words', n: 5, metric: 'newW' },
  { id: 'talk', pt: 'Converse {n} turnos com o tutor', en: 'Talk with the tutor for {n} turns', n: 4, metric: 'talk' },
];
function seeded(str) { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507), (h >>> 0) / 4294967296)); }
export function dailyChallenges(day, { tutor = false } = {}) {
  const pool = POOL.filter(c => tutor || c.id !== 'talk');
  const r = seeded(day); const pick = [];
  const ids = pool.map(c => c.id);
  while (pick.length < 3) { const i = Math.floor(r() * ids.length); if (!pick.includes(ids[i])) pick.push(ids[i]); }
  return pick.map(id => pool.find(c => c.id === id));
}
export const challengeText = (c, lang) => (lang === 'en' ? c.en : c.pt).replace('{n}', c.n);

// Week = Monday..Sunday containing `date`.
export function weekDays(date = new Date()) {
  const d = new Date(date); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd);
  return Array.from({ length: 7 }, (_, i) => { const x = new Date(d); x.setDate(d.getDate() + i); return today(x); });
}
export function weeklyGoals(state) {
  const days = weekDays();
  const studied = days.filter(d => (state.days[d]?.ex || 0) >= 5).length;
  const ex = days.reduce((a, d) => a + (state.days[d]?.ex || 0), 0);
  const sp = days.reduce((a, d) => a + (state.days[d]?.speak || 0), 0);
  return [
    { id: 'days', pt: 'Estudar em 5 dias da semana', en: 'Study on 5 days this week', v: studied, n: 5 },
    { id: 'ex', pt: '100 exercícios na semana', en: '100 exercises this week', v: ex, n: 100 },
    { id: 'sp', pt: '20 frases faladas na semana', en: 'Say 20 sentences this week', v: sp, n: 20 },
  ];
}

export const BADGES = [
  { id: 'first-word', pt: 'Primeira palavra', en: 'First word', d: ['Acertou a primeira palavra', 'Got your first word right'] },
  { id: 'explorer', pt: 'Exploradora', en: 'Explorer', d: ['Tocou em 15 objetos de um ambiente', 'Tapped 15 things in one room'] },
  { id: 'house-tour', pt: 'Tour pela casa', en: 'House tour', d: ['Entrou nos 8 ambientes', 'Visited all 8 rooms'] },
  { id: 'first-mission', pt: 'Primeira missão', en: 'First mission', d: ['Completou uma missão', 'Completed a mission'] },
  { id: 'all-missions', pt: 'Dona da casa', en: 'Runs the house', d: ['Completou todas as missões', 'Completed every mission'] },
  { id: 'streak-3', pt: '3 dias seguidos', en: '3-day streak', d: ['Bateu a meta 3 dias seguidos', 'Hit your goal 3 days in a row'] },
  { id: 'streak-7', pt: 'Uma semana', en: 'One week', d: ['7 dias seguidos', '7 days in a row'] },
  { id: 'streak-30', pt: 'Um mês', en: 'One month', d: ['30 dias seguidos', '30 days in a row'] },
  { id: 'week-5', pt: 'Semana consistente', en: 'Steady week', d: ['Estudou 5 dias numa semana', 'Studied 5 days in a week'] },
  { id: 'listener', pt: 'Ouvido afiado', en: 'Sharp ears', d: ['50 acertos de escuta', '50 listening answers right'] },
  { id: 'speaker', pt: 'Voz ativa', en: 'Speaking up', d: ['50 frases faladas', 'Said 50 sentences'] },
  { id: 'writer', pt: 'Escritora', en: 'Writer', d: ['40 frases escritas', 'Wrote 40 sentences'] },
  { id: 'known-25', pt: '25 dominadas', en: '25 known', d: ['25 palavras dominadas', '25 words known'] },
  { id: 'known-100', pt: '100 dominadas', en: '100 known', d: ['100 palavras dominadas', '100 words known'] },
  { id: 'room-master', pt: 'Mestre do ambiente', en: 'Room master', d: ['Dominou todas as palavras de um ambiente', 'Know every word in a room'] },
  { id: 'chatty', pt: 'Boa de papo', en: 'Chatty', d: ['30 turnos de conversa com o tutor', '30 turns with the tutor'] },
  { id: 'expert', pt: 'Nível expert', en: 'Expert level', d: ['Acertou 10 palavras do nível expert', 'Got 10 expert words right'] },
];

export function totals(state) {
  const t = { ex: 0, ok: 0, listen: 0, speak: 0, prod: 0, missions: 0, talk: 0, newW: 0 };
  for (const d of Object.values(state.days)) for (const k in t) t[k] += d[k] || 0;
  return t;
}

// Returns ids of badges newly earned.
export function checkBadges(state, ctx) {
  const got = [];
  const has = id => state.badges[id];
  const give = id => { if (!has(id)) { state.badges[id] = Date.now(); got.push(id); } };
  const T = totals(state);
  if (T.ok >= 1) give('first-word');
  if (Object.values(state.explored).some(l => l.length >= 15)) give('explorer');
  if (Object.keys(state.explored).length >= 8) give('house-tour');
  const done = Object.values(state.missions).filter(m => m.done > 0).length;
  if (done >= 1) give('first-mission');
  if (done >= ctx.missionCount) give('all-missions');
  const st = state.profile.streak;
  if (st >= 3) give('streak-3'); if (st >= 7) give('streak-7'); if (st >= 30) give('streak-30');
  if (weekDays().filter(d => (state.days[d]?.ex || 0) >= 5).length >= 5) give('week-5');
  if (T.listen >= 50) give('listener'); if (T.speak >= 50) give('speaker'); if (T.prod >= 40) give('writer');
  if (ctx.known >= 25) give('known-25'); if (ctx.known >= 100) give('known-100');
  if (ctx.roomMastered) give('room-master');
  if (T.talk >= 30) give('chatty');
  if (ctx.expertOk >= 10) give('expert');
  return got;
}

// Called after each exercise; updates streak when the daily goal is reached.
export function updateStreak(state) {
  const d = today();
  const goal = state.settings.dailyGoal || 20;
  const ex = state.days[d]?.ex || 0;
  if (ex >= goal && state.profile.lastGoalDay !== d) {
    const y = new Date(); y.setDate(y.getDate() - 1);
    state.profile.streak = state.profile.lastGoalDay === today(y) ? state.profile.streak + 1 : 1;
    state.profile.bestStreak = Math.max(state.profile.bestStreak || 0, state.profile.streak);
    state.profile.lastGoalDay = d;
    return true; // goal reached now
  }
  // streak broken if yesterday's goal was missed (display only; recomputed on load)
  return false;
}
export function currentStreak(state) {
  const y = new Date(); y.setDate(y.getDate() - 1);
  const last = state.profile.lastGoalDay;
  return last === today() || last === today(y) ? state.profile.streak : 0;
}
