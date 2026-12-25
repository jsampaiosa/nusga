// English sentences the app builds from a word, kept in one place so the app, the voice recordings
// (tools/voice/extract.cjs) and the unit tests all use the same rules.

// "Find…" sentence for the find-the-object exercise, from the word's definition. alt picks between the
// two forms a definition starting with a/an/the has. null: the definition is not a thing you can point
// at (a verb, a state, an amount, a time), so the exercise uses the fill-in sentence instead.
export function describe(def, alt = 0) {
  const d = def.replace(/\.$/, '');
  if (/^(to|not|wait|when|how)\b/i.test(d)) return null;
  if (/^(a|an|the)\b/i.test(d)) return `${alt % 2 ? 'Show me' : 'Find'} ${d}.`;
  if (/^(you|it)\b/i.test(d)) return `Find this: ${d}.`;
  if (/^(one of|all|what)\b/i.test(d)) return `Find ${d}.`;
  if (/^something\b/i.test(d)) return `Find ${d}.`;
  if (/^with\b/i.test(d)) return `Find something ${d}.`;
  return `Find the ${d}.`;
}
export const describeForms = def => [...new Set([describe(def, 0), describe(def, 1)])].filter(Boolean);

// A name ending in -s is plural (eggs, jeans, scissors), except words like glass, dress, bus, iris.
const PLURAL_NOT_S = new Set(['dice']);
export function isPlural(name) {
  const last = name.trim().split(/\s+/).pop().toLowerCase();
  return PLURAL_NOT_S.has(last) || (/s$/.test(last) && !/(ss|us|is|gas|news)$/.test(last));
}
// What the app says for "What is this?": "This is the towel." / "These are the towels."
export const thisIs = name => `${isPlural(name) ? 'These are' : 'This is'} ${name}.`;
