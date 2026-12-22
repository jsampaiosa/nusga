// AI conversation tutor. Two real providers; when neither is available the app says so
// and the tutor is not shown as working (nothing is simulated).
//  1) Inside Claude (claude.ai / Claude app): the `sample` capability. It runs on the
//     viewer's own Claude account; the first use asks the viewer for permission.
//  2) Opened directly in a browser: the learner's own Anthropic API key, kept only in this
//     device's storage, calling the Claude API from the browser (official SDK, lazy-loaded).
// The tutor answers in JSON so the app can show a gentle correction apart from the reply
// and keep a log of recurring mistakes by category.

export const MODELS = [
  { id: 'claude-opus-5-5', pt: 'Claude Opus 5.5 (melhor qualidade)', en: 'Claude Opus 5.5 (best quality)' },
  { id: 'claude-haiku-5-5', pt: 'Claude Haiku 5.5 (mais barato e rápido)', en: 'Claude Haiku 5.5 (cheaper, faster)' },
];
export const CATEGORIES = ['article', 'preposition', 'verb tense', 'verb form', 'word order', 'vocabulary', 'false friend', 'plural', 'spelling', 'pronoun', 'other'];

const SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    correction: {
      type: 'object',
      properties: {
        you_said: { type: 'string' }, better: { type: 'string' },
        why_en: { type: 'string' }, why_pt: { type: 'string' },
        category: { type: 'string', enum: CATEGORIES },
      },
      required: ['you_said', 'better', 'why_en', 'why_pt', 'category'], additionalProperties: false,
    },
    look_at: { type: 'string' },
  },
  required: ['reply', 'correction', 'look_at'], additionalProperties: false,
};

const RULES = `You are a friendly American English tutor inside a 3D practice house. The learner is a Brazilian adult at about B1 level who wants to reach B2/C1 by talking about real everyday situations.

How to talk:
- Reply in natural, spoken American English. Keep each reply to 1-3 short sentences and end with one question that keeps the conversation going.
- Talk about the room the learner is in, the objects in it and what they are doing there. Ask about their real routines at home too.
- Use everyday words a native speaker would use (fridge, not refrigerator, in casual talk). Bring in the target words listed below naturally.
- Adapt: if the learner writes short or broken sentences, ask simpler questions; if they write well, ask open questions that need longer answers and use richer phrasal verbs.
- If the learner writes in Portuguese, answer in simple English and show them how to say it in English.
- Never lecture. Never correct more than one thing per turn.

Corrections:
- If the learner's last message has a mistake or something unnatural, fill "correction": you_said = the part they wrote, better = the natural version, why_en = one short reason in simple English, why_pt = the same reason in Brazilian Portuguese, category = the closest category. In "reply", you may model the better form naturally ("You could also say ...") but stay encouraging.
- The learner is learning American English: a British word or spelling (tap, trousers, colour) is worth correcting to the American form.
- If there is nothing worth correcting, set every correction field to an empty string and category to "other".

"look_at": the id of one object from the list below that your question is about (so the app can show it if the learner asks for a visual hint), or "" if none.

Answer only with a JSON object with the keys reply, correction and look_at.`;

const CHECK_RULES = `You are an American English teacher. A Brazilian B1 learner wrote one English sentence for an exercise. Judge it like a kind native speaker.
Reply in JSON with keys reply, correction and look_at:
- reply: one or two short sentences in English. Say whether it sounds natural; if it does, praise one specific thing.
- correction: if anything is wrong or unnatural, you_said = their sentence, better = the most natural version close to what they meant, why_en = a short reason, why_pt = the same in Brazilian Portuguese, category = closest category. A British word or spelling counts: give the American form. If it is already natural American English, use empty strings and category "other".
- look_at: "".`;

const HIDE = new Set(['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed']);

export class Tutor {
  constructor({ getKey, getModel }) {
    this.getKey = getKey; this.getModel = getModel;
    this.sample = null; this.claudeBlocked = false;
    this.client = null; this.clientKey = '';
    this.inClaude = typeof window !== 'undefined' && !!window.claude?.use;
  }
  async attachClaude(claude) {
    this.inClaude = true;
    try { this.sample = await claude.use('sample'); } catch (e) { this.sample = null; }
    return !!this.sample;
  }
  // 'claude' | 'key' | null
  provider() {
    if (this.sample && !this.claudeBlocked) return 'claude';
    if (!this.inClaude && this.getKey()) return 'key';
    return null;
  }

  // One tutor turn. convo: [{role:'user', text}|{role:'assistant', data, raw?}]
  async turn(convo, scene, { signal, mode = 'chat' } = {}) {
    const system = mode === 'check' ? CHECK_RULES : `${RULES}\n\n${scene}`;
    const p = this.provider();
    if (!p) throw Object.assign(new Error('unavailable'), { code: 'unavailable' });
    return p === 'claude' ? this.viaClaude(system, convo, signal) : this.viaKey(system, convo, signal);
  }

  async viaClaude(system, convo, signal) {
    const msgs = convo.map((m, i) => ({
      role: m.role,
      content: m.role === 'assistant' ? JSON.stringify(m.data) : (i === 0 ? `${system}\n\n---\n\n${m.text}` : m.text),
    }));
    try {
      const v = await this.sample.json(msgs, { signal, cache: false, modelTier: 'default' });
      return { data: coerce(v), raw: null };
    } catch (e) {
      const code = e?.code || 'error';
      if (HIDE.has(code)) this.claudeBlocked = true;
      throw Object.assign(new Error(e?.message || code), { code });
    }
  }

  async viaKey(system, convo, signal) {
    const key = this.getKey();
    if (!this.client || this.clientKey !== key) {
      // Official SDK, bundled locally (vendor/), loaded only on this path: never inside Claude.
      const { Anthropic } = await import('../vendor/anthropic.min.js');
      this.Anthropic = Anthropic;
      this.client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 1 });
      this.clientKey = key;
    }
    const model = this.getModel() || MODELS[0].id;
    const messages = convo.map(m => ({ role: m.role, content: m.role === 'assistant' ? (m.raw || JSON.stringify(m.data)) : m.text }));
    const params = {
      model, max_tokens: 4000, system, messages,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    };
    // Server-side fallback: if the model declines a request, the API retries it on a suitable model.
    if (model !== 'claude-haiku-5-5') { params.betas = ['server-side-fallback-2026-07-01']; params.fallbacks = 'default'; }
    let msg;
    try {
      msg = await this.client.beta.messages.create(params, { signal });
    } catch (e) {
      const A = this.Anthropic;
      if (A && e instanceof A.AuthenticationError) throw Object.assign(new Error('auth'), { code: 'auth' });
      if (A && e instanceof A.RateLimitError) throw Object.assign(new Error('rate'), { code: 'rate_limited' });
      if (A && e instanceof A.APIUserAbortError) throw Object.assign(new Error('aborted'), { code: 'aborted' });
      if (A && e instanceof A.APIError) throw Object.assign(new Error(e.message), { code: 'api', status: e.status });
      throw Object.assign(new Error(e?.message || 'network'), { code: 'network' });
    }
    if (msg.stop_reason === 'refusal') throw Object.assign(new Error('refused'), { code: 'refused' });
    const text = (msg.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    let v;
    try { v = JSON.parse(text); } catch (e) { throw Object.assign(new Error('invalid_json'), { code: 'invalid_json' }); }
    return { data: coerce(v), raw: msg.content };
  }
}

function coerce(v) {
  const s = x => (typeof x === 'string' ? x : '').slice(0, 900);
  const c = v && typeof v.correction === 'object' && v.correction ? v.correction : {};
  const correction = s(c.better) && s(c.better).trim().toLowerCase() !== s(c.you_said).trim().toLowerCase()
    ? { you_said: s(c.you_said), better: s(c.better), why_en: s(c.why_en), why_pt: s(c.why_pt), category: CATEGORIES.includes(c.category) ? c.category : 'other' }
    : null;
  return { reply: s(v?.reply) || '…', correction, look_at: s(v?.look_at) };
}

// Human-readable error, in the interface language.
export function tutorError(e, lang) {
  const pt = lang !== 'en';
  switch (e?.code) {
    case 'rate_limited': return pt ? 'Muitas mensagens seguidas. Espere um pouco e tente de novo.' : 'Too many messages in a row. Wait a moment and try again.';
    case 'auth': return pt ? 'A chave da API foi recusada. Confira em Ajustes.' : 'The API key was rejected. Check it in Settings.';
    case 'refused': return pt ? 'O modelo não respondeu a esta mensagem. Tente dizer de outro jeito.' : 'The model declined this message. Try saying it another way.';
    case 'aborted': return '';
    case 'not_granted': case 'sampling_disabled': case 'not_declared': case 'capability_disabled': case 'capability_removed':
      return pt ? 'O tutor não recebeu permissão para usar o Claude nesta página.' : 'The tutor was not allowed to use Claude on this page.';
    case 'network': return pt ? 'Sem conexão com a API. Verifique a internet.' : 'Could not reach the API. Check your connection.';
    default: return pt ? 'O tutor não conseguiu responder agora. Tente de novo.' : 'The tutor could not answer right now. Try again.';
  }
}
