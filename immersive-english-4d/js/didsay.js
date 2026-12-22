// Faça e diga (Do and say): the app asks for an action in the 3D room ("Open the fridge."), the learner does
// it, then answers "What did you just do?" in the simple past ("I opened the fridge.").
// Pure data and checks, no DOM: the round itself lives in app.js. American English throughout.
import { sentTokens, checkSentence, sameLemma, stems, lev } from './scoring.js';

// One entry per thing to do. o: object id (or several that do the same, like the cabinets); a: action key;
// v: the state asked for (true/false) on a two-way action, undefined on a one-shot action.
// say/pt: the instruction; did: accepted answers, the first is the one shown; dpt: its translation;
// b/p: the verb and its simple past, for the hint ("open → opened").
const K = (o, a, v, say, pt, did, dpt, b, p) => ({ o, a, v, say, pt, did, dpt, b, p });
export const DID = {
  kitchen: [
    K('k_knob', 'turn', undefined, 'Turn the doorknob.', 'Gire a maçaneta.', ['I turned the doorknob.'], 'Girei a maçaneta.', 'turn', 'turned'),
    K('k_knob', 'lock', true, 'Lock the door.', 'Tranque a porta.', ['I locked the door.'], 'Tranquei a porta.', 'lock', 'locked'),
    K('k_knob', 'lock', false, 'Unlock the door.', 'Destranque a porta.', ['I unlocked the door.'], 'Destranquei a porta.', 'unlock', 'unlocked'),
    K('k_door', 'open', true, 'Open the door.', 'Abra a porta.', ['I opened the door.'], 'Abri a porta.', 'open', 'opened'),
    K('k_door', 'open', false, 'Close the door.', 'Feche a porta.', ['I closed the door.', 'I shut the door.'], 'Fechei a porta.', 'close', 'closed'),
    K('k_fridge', 'open', true, 'Open the fridge.', 'Abra a geladeira.', ['I opened the fridge.'], 'Abri a geladeira.', 'open', 'opened'),
    K('k_fridge', 'open', false, 'Close the fridge.', 'Feche a geladeira.', ['I closed the fridge.', 'I shut the fridge.'], 'Fechei a geladeira.', 'close', 'closed'),
    K('k_milk', 'take', true, 'Take out the milk.', 'Tire o leite.', ['I took out the milk.', 'I took the milk out.', 'I took the milk out of the fridge.'], 'Tirei o leite.', 'take', 'took'),
    K('k_milk', 'take', false, 'Put the milk back.', 'Guarde o leite de volta.', ['I put the milk back.', 'I put the milk back in the fridge.'], 'Guardei o leite de volta.', 'put', 'put'),
    K('k_eggs', 'take', true, 'Take out the eggs.', 'Tire os ovos.', ['I took out the eggs.', 'I took the eggs out.', 'I took the eggs out of the fridge.'], 'Tirei os ovos.', 'take', 'took'),
    K('k_eggs', 'take', false, 'Put the eggs back.', 'Guarde os ovos de volta.', ['I put the eggs back.', 'I put the eggs back in the fridge.'], 'Guardei os ovos de volta.', 'put', 'put'),
    K('k_oven', 'open', true, 'Open the oven.', 'Abra o forno.', ['I opened the oven.'], 'Abri o forno.', 'open', 'opened'),
    K('k_oven', 'open', false, 'Close the oven.', 'Feche o forno.', ['I closed the oven.', 'I shut the oven.'], 'Fechei o forno.', 'close', 'closed'),
    K('k_oven', 'on', true, 'Preheat the oven.', 'Preaqueça o forno.', ['I preheated the oven.', 'I turned on the oven.'], 'Preaqueci o forno.', 'preheat', 'preheated'),
    K('k_oven', 'on', false, 'Turn off the oven.', 'Desligue o forno.', ['I turned off the oven.', 'I turned the oven off.'], 'Desliguei o forno.', 'turn', 'turned'),
    K('k_dishtowel', 'dry', undefined, 'Dry your hands.', 'Seque as mãos.', ['I dried my hands.', 'I dried my hands on the dish towel.', 'I dried my hands with the dish towel.'], 'Sequei as mãos.', 'dry', 'dried'),
    K('k_microwave', 'open', true, 'Open the microwave.', 'Abra o micro-ondas.', ['I opened the microwave.'], 'Abri o micro-ondas.', 'open', 'opened'),
    K('k_microwave', 'open', false, 'Close the microwave.', 'Feche o micro-ondas.', ['I closed the microwave.', 'I shut the microwave.'], 'Fechei o micro-ondas.', 'close', 'closed'),
    K('k_microwave', 'on', true, 'Turn on the microwave.', 'Ligue o micro-ondas.', ['I turned on the microwave.', 'I turned the microwave on.', 'I started the microwave.'], 'Liguei o micro-ondas.', 'turn', 'turned'),
    K('k_microwave', 'on', false, 'Turn off the microwave.', 'Desligue o micro-ondas.', ['I turned off the microwave.', 'I turned the microwave off.', 'I stopped the microwave.'], 'Desliguei o micro-ondas.', 'turn', 'turned'),
    K('k_counter', 'wipe', undefined, 'Wipe down the counter.', 'Passe um pano na bancada.', ['I wiped down the counter.', 'I wiped the counter.', 'I wiped the counter down.'], 'Passei um pano na bancada.', 'wipe', 'wiped'),
    K(['k_cabinet1', 'k_cabinet2', 'k_cabinet3'], 'open', true, 'Open a cabinet.', 'Abra um armário.', ['I opened a cabinet.', 'I opened the cabinet.'], 'Abri um armário.', 'open', 'opened'),
    K(['k_cabinet1', 'k_cabinet2', 'k_cabinet3'], 'open', false, 'Close the cabinet.', 'Feche o armário.', ['I closed the cabinet.', 'I shut the cabinet.'], 'Fechei o armário.', 'close', 'closed'),
    K('k_bowl', 'take', true, 'Put the bowls away.', 'Guarde as tigelas.', ['I put the bowls away.', 'I put away the bowls.', 'I put the bowls in the cabinet.'], 'Guardei as tigelas.', 'put', 'put'),
    K('k_bowl', 'take', false, 'Take the bowls out.', 'Tire as tigelas do armário.', ['I took the bowls out.', 'I took out the bowls.', 'I took the bowls out of the cabinet.'], 'Tirei as tigelas do armário.', 'take', 'took'),
    K('k_faucet', 'on', true, 'Turn on the faucet.', 'Abra a torneira.', ['I turned on the faucet.', 'I turned the faucet on.'], 'Abri a torneira.', 'turn', 'turned'),
    K('k_faucet', 'on', false, 'Turn off the faucet.', 'Feche a torneira.', ['I turned off the faucet.', 'I turned the faucet off.'], 'Fechei a torneira.', 'turn', 'turned'),
    K('k_dishwasher', 'open', true, 'Open the dishwasher.', 'Abra a lava-louças.', ['I opened the dishwasher.'], 'Abri a lava-louças.', 'open', 'opened'),
    K('k_dishwasher', 'open', false, 'Close the dishwasher.', 'Feche a lava-louças.', ['I closed the dishwasher.', 'I shut the dishwasher.'], 'Fechei a lava-louças.', 'close', 'closed'),
    K('k_dishwasher', 'on', true, 'Turn on the dishwasher.', 'Ligue a lava-louças.', ['I turned on the dishwasher.', 'I turned the dishwasher on.', 'I started the dishwasher.', 'I ran the dishwasher.'], 'Liguei a lava-louças.', 'turn', 'turned'),
    K('k_dishwasher', 'on', false, 'Turn off the dishwasher.', 'Desligue a lava-louças.', ['I turned off the dishwasher.', 'I turned the dishwasher off.'], 'Desliguei a lava-louças.', 'turn', 'turned'),
    K('k_stove', 'on', true, 'Turn on the stove.', 'Ligue o fogão.', ['I turned on the stove.', 'I turned the stove on.'], 'Liguei o fogão.', 'turn', 'turned'),
    K('k_stove', 'on', false, 'Turn off the stove.', 'Desligue o fogão.', ['I turned off the stove.', 'I turned the stove off.'], 'Desliguei o fogão.', 'turn', 'turned'),
    K('k_pot', 'on', true, 'Let the soup simmer.', 'Deixe a sopa cozinhar em fogo baixo.', ['I let the soup simmer.', 'I let it simmer.'], 'Deixei a sopa cozinhar em fogo baixo.', 'let', 'let'),
    K('k_pot', 'on', false, 'Turn off the burner under the pot.', 'Desligue a boca embaixo da panela.', ['I turned off the burner.', 'I turned off the burner under the pot.', 'I turned the burner off.', 'I turned it off.'], 'Desliguei a boca do fogão.', 'turn', 'turned'),
    K('k_kettle', 'on', true, 'Boil water in the kettle.', 'Ferva água na chaleira.', ['I boiled water in the kettle.', 'I boiled some water in the kettle.', 'I boiled water.'], 'Fervi água na chaleira.', 'boil', 'boiled'),
    K('k_kettle', 'on', false, 'Take the kettle off the stove.', 'Tire a chaleira do fogo.', ['I took the kettle off the stove.', 'I took the kettle off the heat.', 'I took the kettle off.'], 'Tirei a chaleira do fogo.', 'take', 'took'),
    K('k_coffee', 'on', true, 'Make coffee.', 'Faça café.', ['I made coffee.', 'I made some coffee.', 'I made a pot of coffee.'], 'Fiz café.', 'make', 'made'),
    K('k_coffee', 'on', false, 'Turn off the coffee maker.', 'Desligue a cafeteira.', ['I turned off the coffee maker.', 'I turned the coffee maker off.'], 'Desliguei a cafeteira.', 'turn', 'turned'),
    K('k_toaster', 'toast', undefined, 'Make toast.', 'Faça torradas.', ['I made toast.', 'I made some toast.'], 'Fiz torradas.', 'make', 'made'),
    K('k_ovenmitt', 'take', true, 'Put on the oven mitt.', 'Coloque a luva de forno.', ['I put on the oven mitt.', 'I put the oven mitt on.'], 'Coloquei a luva de forno.', 'put', 'put'),
    K('k_ovenmitt', 'take', false, 'Take off the oven mitt.', 'Tire a luva de forno.', ['I took off the oven mitt.', 'I took the oven mitt off.'], 'Tirei a luva de forno.', 'take', 'took'),
    K('k_whisk', 'whisk', undefined, 'Whisk the eggs.', 'Bata os ovos com o batedor.', ['I whisked the eggs.', 'I whisked the eggs with the whisk.'], 'Bati os ovos.', 'whisk', 'whisked'),
    K('k_blender', 'on', true, 'Turn on the blender.', 'Ligue o liquidificador.', ['I turned on the blender.', 'I turned the blender on.'], 'Liguei o liquidificador.', 'turn', 'turned'),
    K('k_blender', 'on', false, 'Turn off the blender.', 'Desligue o liquidificador.', ['I turned off the blender.', 'I turned the blender off.'], 'Desliguei o liquidificador.', 'turn', 'turned'),
    K('k_dishsoap', 'squirt', undefined, 'Squirt some dish soap.', 'Esguiche um pouco de detergente.', ['I squirted some dish soap.', 'I squirted some dish soap on the sponge.'], 'Esguichei um pouco de detergente.', 'squirt', 'squirted'),
    K('k_sponge', 'scrub', undefined, 'Scrub the sink.', 'Esfregue a pia.', ['I scrubbed the sink.', 'I scrubbed the sink with the sponge.'], 'Esfreguei a pia.', 'scrub', 'scrubbed'),
    K('k_papertowels', 'tear', undefined, 'Tear off a paper towel.', 'Destaque uma folha de papel-toalha.', ['I tore off a paper towel.', 'I tore a paper towel off.'], 'Destaquei uma folha de papel-toalha.', 'tear', 'tore'),
    K('k_lunchbox', 'open', true, 'Open the lunchbox.', 'Abra a lancheira.', ['I opened the lunchbox.'], 'Abri a lancheira.', 'open', 'opened'),
    K('k_lunchbox', 'open', false, 'Close the lunchbox.', 'Feche a lancheira.', ['I closed the lunchbox.', 'I shut the lunchbox.'], 'Fechei a lancheira.', 'close', 'closed'),
    K('k_cookiejar', 'cookie', undefined, 'Take a cookie.', 'Pegue um biscoito.', ['I took a cookie.', 'I took a cookie from the cookie jar.', 'I took a cookie out of the cookie jar.'], 'Peguei um biscoito.', 'take', 'took'),
    K('k_herbs', 'water', undefined, 'Water the herbs.', 'Regue as ervas.', ['I watered the herbs.'], 'Reguei as ervas.', 'water', 'watered'),
    K('k_plate', 'take', true, 'Load the plates into the dishwasher.', 'Coloque os pratos na lava-louças.', ['I loaded the plates into the dishwasher.', 'I loaded the plates in the dishwasher.', 'I put the plates in the dishwasher.'], 'Coloquei os pratos na lava-louças.', 'load', 'loaded'),
    K('k_plate', 'take', false, 'Put the plates on the table.', 'Coloque os pratos na mesa.', ['I put the plates on the table.', 'I put the plates back on the table.'], 'Coloquei os pratos na mesa.', 'put', 'put'),
    K('k_apple', 'take', true, 'Take an apple.', 'Pegue uma maçã.', ['I took an apple.', 'I took an apple from the fruit bowl.'], 'Peguei uma maçã.', 'take', 'took'),
    K('k_apple', 'take', false, 'Put the apple back.', 'Devolva a maçã.', ['I put the apple back.', 'I put the apple back in the fruit bowl.'], 'Devolvi a maçã.', 'put', 'put'),
    K('k_orange', 'take', true, 'Take an orange.', 'Pegue uma laranja.', ['I took an orange.', 'I took an orange from the fruit bowl.'], 'Peguei uma laranja.', 'take', 'took'),
    K('k_orange', 'take', false, 'Put the orange back.', 'Devolva a laranja.', ['I put the orange back.', 'I put the orange back in the fruit bowl.'], 'Devolvi a laranja.', 'put', 'put'),
    K('k_banana', 'peel', undefined, 'Peel the banana.', 'Descasque a banana.', ['I peeled the banana.', 'I peeled a banana.'], 'Descasquei a banana.', 'peel', 'peeled'),
    K('k_salt', 'shake', undefined, 'Add some salt.', 'Coloque um pouco de sal.', ['I added some salt.', 'I added salt.', 'I added a little salt.'], 'Coloquei um pouco de sal.', 'add', 'added'),
    K('k_pepper', 'shake', undefined, 'Add some pepper.', 'Coloque um pouco de pimenta.', ['I added some pepper.', 'I added pepper.', 'I added a little pepper.'], 'Coloquei um pouco de pimenta.', 'add', 'added'),
    K('k_highchair', 'tray', true, 'Pull out the high chair tray.', 'Puxe a bandeja do cadeirão.', ['I pulled out the tray.', 'I pulled the tray out.', 'I pulled out the tray of the high chair.', 'I pulled out the high chair tray.'], 'Puxei a bandeja do cadeirão.', 'pull', 'pulled'),
    K('k_highchair', 'tray', false, 'Push in the high chair tray.', 'Empurre a bandeja do cadeirão.', ['I pushed in the tray.', 'I pushed the tray in.', 'I pushed in the tray of the high chair.', 'I pushed in the high chair tray.'], 'Empurrei a bandeja do cadeirão.', 'push', 'pushed'),
    K('k_trash', 'open', true, 'Open the trash can.', 'Abra a lixeira.', ['I opened the trash can.'], 'Abri a lixeira.', 'open', 'opened'),
    K('k_trash', 'open', false, 'Close the trash can.', 'Feche a lixeira.', ['I closed the trash can.', 'I shut the trash can.'], 'Fechei a lixeira.', 'close', 'closed'),
    K(['k_switch', 'k_light'], 'on', true, 'Turn on the light.', 'Acenda a luz.', ['I turned on the light.', 'I turned the light on.'], 'Acendi a luz.', 'turn', 'turned'),
    K(['k_switch', 'k_light'], 'on', false, 'Turn off the light.', 'Apague a luz.', ['I turned off the light.', 'I turned the light off.'], 'Apaguei a luz.', 'turn', 'turned'),
    // new actions in the 3D kitchen
    K('k_pan', 'fry', undefined, 'Fry an egg.', 'Frite um ovo.', ['I fried an egg.', 'I fried an egg in the frying pan.', 'I fried an egg in the pan.'], 'Fritei um ovo.', 'fry', 'fried'),
    K('k_spatula', 'flip', undefined, 'Flip the egg.', 'Vire o ovo.', ['I flipped the egg.', 'I flipped the egg with the spatula.', 'I flipped the egg over.'], 'Virei o ovo.', 'flip', 'flipped'),
    K('k_burner', 'heat', true, 'Turn up the heat.', 'Aumente o fogo.', ['I turned up the heat.', 'I turned the heat up.'], 'Aumentei o fogo.', 'turn', 'turned'),
    K('k_burner', 'heat', false, 'Turn down the heat.', 'Abaixe o fogo.', ['I turned down the heat.', 'I turned the heat down.'], 'Abaixei o fogo.', 'turn', 'turned'),
    K('k_woodspoon', 'stir', undefined, 'Stir the soup.', 'Mexa a sopa.', ['I stirred the soup.', 'I stirred the soup with the wooden spoon.'], 'Mexi a sopa.', 'stir', 'stirred'),
    K('k_knife', 'slice', undefined, 'Slice the bread.', 'Corte o pão em fatias.', ['I sliced the bread.', 'I sliced the bread with the knife.', 'I cut the bread.', 'I cut a slice of bread.'], 'Cortei o pão em fatias.', 'slice', 'sliced'),
    K('k_glass', 'drink', true, 'Drink your milk.', 'Beba o seu leite.', ['I drank my milk.', 'I drank the milk.', 'I drank a glass of milk.'], 'Bebi o meu leite.', 'drink', 'drank'),
    K('k_glass', 'drink', false, 'Pour a glass of milk.', 'Sirva um copo de leite.', ['I poured a glass of milk.', 'I poured some milk.', 'I poured milk into the glass.'], 'Servi um copo de leite.', 'pour', 'poured'),
    K('k_mug', 'sip', undefined, 'Sip your coffee.', 'Tome um gole do seu café.', ['I sipped my coffee.', 'I took a sip of my coffee.', 'I took a sip of coffee.'], 'Tomei um gole do meu café.', 'sip', 'sipped'),
    K('k_spoon', 'stir', undefined, 'Stir your coffee.', 'Mexa o seu café.', ['I stirred my coffee.', 'I stirred my coffee with the spoon.'], 'Mexi o meu café.', 'stir', 'stirred'),
    K('k_chair', 'sit', undefined, 'Sit down at the table.', 'Sente-se à mesa.', ['I sat down at the table.', 'I sat down.', 'I sat at the table.'], 'Sentei à mesa.', 'sit', 'sat'),
    K('k_napkin', 'fold', undefined, 'Fold the napkin.', 'Dobre o guardanapo.', ['I folded the napkin.'], 'Dobrei o guardanapo.', 'fold', 'folded'),
    K('k_sink', 'wash', undefined, 'Wash your hands.', 'Lave as mãos.', ['I washed my hands.', 'I washed my hands at the sink.', 'I washed my hands in the sink.'], 'Lavei as mãos.', 'wash', 'washed'),
    K('k_outlet', 'plug', true, 'Plug in your phone.', 'Ligue o seu celular na tomada.', ['I plugged in my phone.', 'I plugged my phone in.', 'I plugged my phone into the outlet.'], 'Liguei o meu celular na tomada.', 'plug', 'plugged'),
    K('k_outlet', 'plug', false, 'Unplug your phone.', 'Tire o seu celular da tomada.', ['I unplugged my phone.', 'I unplugged my phone from the outlet.'], 'Tirei o meu celular da tomada.', 'unplug', 'unplugged'),
    K('k_trash', 'out', undefined, 'Take out the trash.', 'Leve o lixo para fora.', ['I took out the trash.', 'I took the trash out.'], 'Levei o lixo para fora.', 'take', 'took'),
  ],
};
for (const [room, list] of Object.entries(DID)) for (const it of list) {
  const o = Array.isArray(it.o) ? it.o[0] : it.o;
  it.id = `${o}.${it.a}${it.v === undefined ? '' : it.v ? '+' : '-'}`;
  it.room = room;
  it.objs = Array.isArray(it.o) ? it.o : [it.o];
}
export const didRooms = () => Object.keys(DID);

// How the past is spelled: + ed, + d, y → ied, a doubled last letter, or an irregular form
export function pastRule(b, p) {
  const v = b.split(' ')[0];
  if (p === v + 'ed') return 'ed';
  if (p === v + 'd') return 'd';
  if (/[^aeiou]y$/.test(v) && p === v.slice(0, -1) + 'ied') return 'ied';
  if (p === v + v.slice(-1) + 'ed') return 'double';
  return p === v ? 'same' : 'irregular';
}

const OPP = { on: 'off', off: 'on', up: 'down', down: 'up', in: 'out', out: 'in' };
const typoOf = (a, m) => {
  if (a.length < 4 || m.length < 4) return false;
  if (a === 'un' + m || m === 'un' + a) return false;           // locked / unlocked: the opposite action
  return lev(a, m) <= (m.length <= 6 ? 1 : 2);
};
const HAVE = new Set(['have', 'has']);
// the verb of an answer, after "I" (and "just"): "I just opened the fridge" -> opened
const verbOf = M => M[M[0] === 'i' ? 1 : 0];

// Check "What did you just do?" answers. The simple past of the verb is what this practices, so a present
// form ("I open the fridge"), a regular -ed on an irregular verb ("I taked") or the opposite action
// ("I turned on…" for "I turned off…") is wrong even when the rest of the sentence is right; small slips
// elsewhere are "almost", as in Produce. "I just…" is fine; "I have opened…" is right but marked: the simple
// past is the American answer to a "did" question.
export function checkDid(answer, item, word) {
  const A = sentTokens(answer).filter(x => x !== 'just');
  if (!A.length) return { verdict: 'empty', ok: false };
  const pasts = [...new Set(item.did.map(d => verbOf(sentTokens(d))))];
  const out = (o) => ({ tip: { b: item.b, p: item.p, rule: pastRule(item.b, item.p) }, ...o });
  // present perfect: have/has + a participle of the verb
  const hv = A.findIndex(x => HAVE.has(x));
  const perfect = hv >= 0 && A.slice(hv + 1, hv + 3).some(x => pasts.some(p => sameLemma(x, p)) && (/ed$|en$|n$/.test(x) || pasts.includes(x)));
  const hasPast = A.some(x => pasts.includes(x));
  if (perfect) {
    const r = checkSentence(A.filter((x, i) => i !== hv).map(x => pasts.find(p => sameLemma(x, p)) || x).join(' '), word, item.did);
    if (r.ok) return out({ verdict: 'close', reason: 'perfect', ok: true, model: r.model, ops: null });
  }
  if (!hasPast) {
    // a form of the same verb that is not the past: open, opens, opening, taked, did open
    const wrongForm = A.find(x => pasts.some(p => sameLemma(x, p)));
    if (wrongForm) {
      const rule = pastRule(item.b, item.p);
      // "pluged", "stired", "fryed": the past, misspelled. "taked", "drinked", "drunk": an irregular verb.
      if (/ed$/.test(wrongForm) && !['irregular', 'same'].includes(rule)) {
        const r = checkSentence(A.map(x => x === wrongForm ? item.p : x).join(' '), word, item.did);
        if (r.ok) return out({ verdict: 'close', reason: 'spelling', form: wrongForm, ok: true, model: r.model, ops: null });
      }
      return out({ verdict: 'wrong', reason: rule === 'irregular' && /ed$|en$|unk$/.test(wrongForm) ? 'irregular' : 'tense', form: wrongForm, ok: false, model: item.did[0] });
    }
    if (!A.some(x => pasts.some(p => typoOf(x, p)))) return out({ verdict: 'wrong', reason: 'verb', ok: false, model: item.did[0] });
  }
  const r = checkSentence(A.join(' '), word, item.did);
  if (r.ok && r.model) {
    // "turned on" for "turned off" and the like: the opposite action
    const M = sentTokens(r.model);
    for (const p of M) if (OPP[p] && !A.includes(p) && A.includes(OPP[p])) return out({ ...r, verdict: 'wrong', reason: 'particle', ok: false, form: OPP[p], want: p });
  }
  return out({ ...r, verdict: r.verdict === 'own' ? 'wrong' : r.verdict, ok: r.verdict === 'exact' || r.verdict === 'close' });
}

// A form is in the past? (for the summary: the verbs to review)
export const isPastOf = (form, item) => stems(form).has(item.b.split(' ')[0]);

// Which things to ask in a round: never or rarely right first, then the rest; never the same thing or the same
// verb twice; only what can be done now (a two-way action asked toward the state it is not in).
// state(objId, key) -> current state, or undefined when the object is not in the room.
export function pickRound(items, recs = {}, state, n = 6, rnd = Math.random) {
  const can = it => it.objs.some(o => { const s = state(o, it.a); return s !== undefined && (it.v === undefined || s !== it.v); });
  const prio = it => {
    const r = recs[it.id]; if (!r || !r.n) return 0;
    const ratio = (r.ok || 0) / r.n;
    return r.miss ? 1 + ratio : 2 + ratio;
  };
  const pool = items.filter(can).map(it => ({ it, k: prio(it) + rnd() * 0.9 })).sort((a, b) => a.k - b.k);
  const out = [], verbs = new Set(), objs = new Set();
  for (const { it } of pool) {
    if (out.length >= n) break;
    if (verbs.has(it.b + ' ' + it.p + ' ' + (it.v === undefined ? 'once' : it.a)) || it.objs.some(o => objs.has(o))) continue;
    out.push(it); verbs.add(it.b + ' ' + it.p + ' ' + (it.v === undefined ? 'once' : it.a)); it.objs.forEach(o => objs.add(o));
  }
  return out;
}
