// Today's plan: four numbered steps, one room at a time. Pure functions, no DOM (unit-tested).
//
//   1 Explore   discover EXPLORE_GOAL new things in today's room (or all that are left)
//   2 Practice  finish one practice round with that room's words (or nothing is left to practise)
//   3 Mission   complete one of that room's missions
//   4 Review    finish one review round across all rooms (or nothing is due)
//
// The rooms are taken in house order. Today's room stays the same until it is complete
// (every word started and every mission done once); the next day starts the next room.
// The learner can pick another room at any time.
//
// Counters live in the day record: day.plan = { room, review, ex: {room: n}, pr: {room: n}, mi: {room: n} }.

export const STEPS = ['explore', 'practice', 'mission', 'review'];
export const EXPLORE_GOAL = 5;

export function dayPlan(day) {
  const p = (day.plan ||= {});
  p.ex ||= {}; p.pr ||= {}; p.mi ||= {}; p.review ||= 0;
  return p;
}

// A room is complete when every word in it has been practised at least once and every mission done.
// words: [{id, room}], missions: {roomId: [{id}]}
export function roomProgress(state, roomId, { words, missions }) {
  const ws = words.filter(w => w.room === roomId);
  const started = ws.filter(w => { const r = state.words[w.id]; return r && (r.ok || r.bad); }).length;
  const ms = missions[roomId] || [];
  const mDone = ms.filter(m => (state.missions[m.id]?.done || 0) > 0).length;
  return { words: ws.length, started, missions: ms.length, missionsDone: mDone, complete: ws.length > 0 && started === ws.length && mDone === ms.length };
}

// Today's room: chosen once per day (kept in day.plan.room). It keeps the last room until that
// room is complete, then moves to the first incomplete room in house order.
export function todayRoom(state, day, roomIds, info) {
  const p = dayPlan(day);
  if (p.room && roomIds.includes(p.room)) return p.room;
  let r = roomIds.includes(state.planRoom) ? state.planRoom : null;
  if (!r || roomProgress(state, r, info).complete) r = roomIds.find(id => !roomProgress(state, id, info).complete) || roomIds[0];
  p.room = r; state.planRoom = r;
  return r;
}

// The four steps for a room today.
// live: { unexplored (things not yet tapped in the room), canPractise (a practice round has words), due (words due) }
export function steps(day, roomId, live) {
  const p = dayPlan(day);
  const ex = p.ex[roomId] || 0;
  const goal = Math.min(EXPLORE_GOAL, ex + live.unexplored);
  const list = [
    { id: 'explore', done: ex >= goal, v: Math.min(ex, goal), n: goal },
    { id: 'practice', done: (p.pr[roomId] || 0) > 0 || !live.canPractise, v: Math.min(1, p.pr[roomId] || 0), n: 1, empty: !live.canPractise && !(p.pr[roomId] > 0) },
    { id: 'mission', done: (p.mi[roomId] || 0) > 0, v: Math.min(1, p.mi[roomId] || 0), n: 1 },
    { id: 'review', done: p.review > 0 || live.due === 0, v: Math.min(1, p.review), n: 1, empty: live.due === 0 && !p.review },
  ];
  list.forEach((s, i) => { s.n0 = i + 1; });
  const current = list.find(s => !s.done) || null;
  return { list, current, allDone: !current };
}
