// In-app help: what each button does on every screen, and how the app works (word stages,
// reviews, XP, levels). The text describes what the code really does: numbers come from
// game.js and srs.js, so keep the wording in step when those rules change.
import { h, fill, icon } from './ui.js';
import { getLang } from './i18n.js';
import { XP, levelFromXp } from './game.js';
import { ROOMS } from './rooms.js';

const L = (pt, en) => (getLang() === 'en' ? en : pt);

// One row: a sample of the control (icon, text button or chip) + its name + what it does.
function item(look, name, text) {
  let sample;
  if (typeof look === 'string') sample = h('span', { class: 'hic' }, icon(look));
  else if (look.btn) sample = h('span', { class: 'hbtn ' + (look.cls || '') }, look.icon ? icon(look.icon) : null, look.btn);
  else if (look.chip) sample = h('span', { class: 'chip ' + (look.cls || '') }, look.chip);
  else if (look.tag) sample = h('span', { class: 'st ' + (look.cls || '') }, look.tag);
  else sample = h('span', { class: 'hic txt' }, look.txt);
  return h('li', { class: 'hitem' }, sample, h('div', null, h('b', null, name), h('p', null, text)));
}
const sec = (title, intro, items = []) => h('section', { class: 'hsec' }, h('h2', null, title), intro ? h('p', { class: 'hintro' }, intro) : null,
  items.length ? h('ul', { class: 'hlist' }, items) : null);

// XP needed for levels 2..6, computed with the same rule the header uses.
function levelSteps() {
  const out = [];
  for (let xp = 0, n = 2; n <= 6; xp++) if (levelFromXp(xp).level === n) { out.push(`N${n} = ${xp} XP`); n++; }
  return out.join(' · ');
}

// ---------- pieces shared by several screens ----------
const topBar = () => sec(L('Barra de cima', 'Top bar'), null, [
  item({ txt: 'IE' }, 'Immersive English 4D', L('Volta para o Início.', 'Back to Home.')),
  item({ btn: L('Assistido', 'Assisted') }, L('Assistido / Imersão', 'Assisted / Immersion'), L('Assistido mostra o português como apoio. Imersão deixa tudo em inglês (as explicações viram definições em inglês).', 'Assisted shows Portuguese as support. Immersion puts everything in English (explanations become English definitions).')),
  item('flame', L('Sequência', 'Streak'), L('Dias seguidos em que você bateu a meta diária. Zera se pular um dia.', 'Days in a row you reached your daily goal. Resets if you skip a day.')),
  item({ txt: 'N3' }, L('Nível e barra', 'Level and bar'), L('Seu nível. A barrinha mostra quanto falta para o próximo. Veja "Como funciona".', 'Your level. The bar shows how far the next one is. See "How it works".')),
  item('help', L('Ajuda', 'Help'), L('Abre esta explicação para a tela em que você está.', 'Opens this explanation for the screen you are on.')),
]);
const bottomTabs = () => sec(L('Barra de baixo', 'Bottom bar'), null, [
  item('home', L('Início', 'Home'), L('O plano de hoje (passos 1 a 4), a planta da casa, desafios e metas.', "Today's plan (steps 1 to 4), the house plan, challenges and goals.")),
  item('review', L('Revisar', 'Review'), L('Passo 4: rodada com as palavras que venceram, de todos os cômodos, mais algumas novas.', 'Step 4: a round with the words that are due, from every room, plus a few new ones.')),
  item('book', L('Palavras', 'Words'), L('Todas as palavras, com busca e filtros.', 'Every word, with search and filters.')),
  item('chart', L('Progresso', 'Progress'), L('Números, habilidades, gráficos e medalhas.', 'Numbers, skills, charts and badges.')),
  item('gear', L('Ajustes', 'Settings'), L('Meta, voz, som, gráficos, tutor e backup.', 'Goal, voice, sound, graphics, tutor and backup.')),
]);
const practiceButtons = (inRoom) => sec(L('Botões dos exercícios', 'Exercise buttons'), null, [
  item({ chip: L('Reconhecer', 'Recognize'), cls: 'st-rec' }, L('Etiqueta colorida', 'Coloured tag'), L('A fase deste exercício (veja "Como funciona"). Ao lado, "3 de 15" é onde você está na rodada.', 'The stage of this exercise (see "How it works"). Next to it, "3 of 15" is where you are in the round.')),
  item('speaker', L('Ouvir', 'Listen'), L('Fala a palavra ou a frase.', 'Says the word or sentence.')),
  item('slow', L('Devagar', 'Slow'), L('Fala mais devagar.', 'Says it more slowly.')),
  inRoom ? null : item('zoom', L('Lupa na figura', 'Magnifier on the picture'), L('Abre o objeto em 3D em tela cheia: gire com um dedo, amplie com dois, toque duplo centraliza.', 'Opens the object in 3D full screen: turn with one finger, zoom with two, double-tap to center.')),
  inRoom ? item('hand', L('Tocar na cena', 'Tap the scene'), L('No Praticar do cômodo, o objeto da pergunta aparece na cena 3D. Em "Ouça e toque no objeto certo", toque nele na própria cena.', 'In room practice the object asked about is shown in the 3D scene. For "Listen and tap the right thing", tap it in the scene.')) : null,
  item({ btn: L('Verificar', 'Check'), cls: 'primary' }, L('Verificar', 'Check'), L('Confere o que você escreveu. Um errinho de digitação conta como "quase".', 'Checks what you typed. A small typo counts as "almost".')),
  item('hint', L('Dica', 'Hint'), L('Cada toque dá uma pista a mais. Conforme o exercício: o significado, as letras com os espaços ("d _ _ _ _"), o som ou o texto do que foi falado. Acertar com dica vale menos e não passa de fase sozinho.', 'Each tap gives one more clue. Depending on the exercise: the meaning, the letters with their gaps ("d _ _ _ _"), the sound or the text of what was said. A right answer with a hint is worth less and does not unlock the next stage on its own.')),
  item({ btn: L('Não sei', "I don't know") }, L('Não sei', "I don't know"), L('Mostra a resposta. Conta como erro, e a palavra volta em uns 10 minutos. Use sem medo: é melhor que chutar.', 'Shows the answer. It counts as a miss and the word comes back in about 10 minutes. Use it freely: better than guessing.')),
  item({ btn: L('Próximo', 'Next'), cls: 'primary' }, L('Próximo', 'Next'), L('Aparece depois da resposta e leva ao exercício seguinte.', 'Appears after the answer and goes to the next exercise.')),
  item({ chip: L('Palavra nova', 'New word'), cls: 'st-new' }, L('Você já sabe? (palavra nova)', 'Do you already know it? (new word)'), L('Antes de apresentar uma palavra nova, o app mostra o português (e a figura) e pergunta se você já sabe. Escreveu certo em inglês: ela fica marcada como "Já sabia" e sai do treino. "Não sei · mostrar" apresenta a palavra normalmente. Dá para desligar em Ajustes.', 'Before introducing a new word, the app shows the Portuguese (and the picture) and asks if you already know it. Typed right in English: it is marked "Already knew" and leaves practice. "I don\'t know · show me" introduces it as usual. You can turn this off in Settings.')),
  item({ btn: L('Entendi', 'Got it'), cls: 'primary' }, L('Entendi (palavra nova)', 'Got it (new word)'), L('Você viu a palavra pela primeira vez; ela entra no treino.', 'You have met the word; it joins your practice.')),
  item('mic', L('Toque e fale', 'Tap and speak'), L('Na fase Falar: grava você e mostra o que o app entendeu. Se o aparelho não deixar, toque no campo e use o microfone do teclado.', 'In the Speak stage: records you and shows what the app heard. If the device does not allow it, tap the field and use the keyboard microphone.')),
  item('record', L('Gravar e comparar', 'Record and compare'), L('Grava sua voz para você ouvir logo depois do modelo. "Falei bem" / "Preciso treinar" é a sua própria avaliação quando o aparelho não mede a fala.', 'Records your voice so you can play it after the model. "I said it well" / "I need practice" is your own rating when the device cannot measure speech.')),
  item('chat', L('Pedir correção ao tutor', 'Ask the tutor'), L('Na fase Produzir: o tutor com IA comenta a sua frase. Só aparece quando o tutor está disponível.', 'In the Produce stage: the AI tutor comments on your sentence. Only shown when the tutor is available.')),
  item('close', L('Fechar (✕)', 'Close (✕)'), L('Sai da rodada. O que você já respondeu fica salvo.', 'Leaves the round. What you already answered is saved.')),
].filter(Boolean));

// ---------- one entry per screen ----------
const SCREENS = {
  home: () => [
    sec(L('O que fazer aqui', 'What to do here'), L('O Início diz o que fazer hoje: um plano de 4 passos num cômodo da casa. Toque em "Continuar" e o app leva você para o lugar certo. Quando um passo termina, ele ganha ✓ e o próximo fica em destaque.', 'Home tells you what to do today: a 4-step plan in one room of the house. Tap "Continue" and the app takes you to the right place. When a step is finished it gets a ✓ and the next one is highlighted.')),
    sec(L('Plano de hoje', "Today's plan"), null, [
      item({ txt: '▾' }, L('Lugar de hoje', "Today's place"), L('O lugar em que você está estudando: um cômodo da casa ou um lugar fora de casa, como o supermercado, o restaurante, a loja de roupas, o parque ou a brinquedoteca. O app segue a ordem (primeiro a casa, depois a rua) e só passa para o próximo quando este estiver concluído. Pode trocar quando quiser.', 'The place you are studying: a room of the house or a place outside it, like the supermarket, the restaurant, the clothing store, the park or the playroom. The app follows the order (the house first, then out and about) and only moves on when this one is complete. You can change it whenever you like.')),
      item({ txt: '1' }, L('Passos 1 a 4', 'Steps 1 to 4'), L('Explorar, Praticar, Missão e Revisar, nesta ordem. Toque em qualquer passo para ir direto a ele. O laranja é o próximo; ✓ é feito.', 'Explore, Practice, Mission and Review, in this order. Tap any step to go straight to it. Orange is next; ✓ is done.')),
      item({ btn: L('Continuar', 'Continue'), cls: 'primary' }, L('Continuar', 'Continue'), L('Leva ao próximo passo que falta.', 'Takes you to the next step left.')),
      item('help', L('Como funciona?', 'How it works?'), L('Abre a explicação completa: passos, fases das palavras, revisões, XP e níveis.', 'Opens the full explanation: steps, word stages, reviews, XP and levels.')),
      item({ txt: '%' }, L('Anel da meta', 'Goal ring'), L('Exercícios feitos hoje / meta diária. Ao bater a meta: +40 XP e a sequência 🔥 aumenta. A meta muda em Ajustes.', 'Exercises done today / daily goal. Reaching it: +40 XP and the 🔥 streak grows. Change the goal in Settings.')),
    ]),
    sec(L('Mais abaixo', 'Further down'), null, [
      item({ txt: '▦' }, L('Sua casa', 'Your house'), L('Toque num cômodo para entrar nele em 3D, fora do plano, quando quiser. O contorno marca o cômodo de hoje; a barrinha e o % mostram quanto você já domina das palavras de cada um.', 'Tap a room to walk into it in 3D, outside the plan, whenever you like. The outline marks today’s room; the bar and % show how well you know each room’s words.')),
      item({ txt: '🛒' }, L('Fora de casa', 'Out and about'), L('Lugares fora de casa, como o supermercado, o restaurante, a loja de roupas, o parque e a brinquedoteca, com objetos e missões do dia a dia. Funcionam igual aos cômodos: toque para entrar.', 'Places outside the house, like the supermarket, the restaurant, the clothing store, the park and the playroom, with everyday things and missions. They work just like the rooms: tap to go in.')),
      item('target', L('Desafios de hoje', "Today's challenges"), L('Três tarefas que mudam todo dia. Cada uma vale +25 XP. Seguindo o plano você costuma cumprir.', 'Three tasks that change every day. Each is worth +25 XP. Following the plan usually covers them.')),
      item('star', L('Metas da semana', 'Weekly goals'), L('Estudar em 5 dias (um dia conta com 5 exercícios ou mais), 100 exercícios e 20 frases faladas na semana.', 'Study on 5 days (a day counts with 5+ exercises), 100 exercises and 20 spoken sentences in the week.')),
    ]),
    topBar(), bottomTabs(),
  ],
  review: () => [
    sec(L('O que fazer aqui', 'What to do here'), L('Este é o passo 4 do plano. Responda uma rodada de até 15 exercícios. Primeiro vêm as palavras que venceram (as que você mais erra antes), depois algumas novas. Cada palavra aparece na fase em que está: o app decide, você só responde.', 'Answer a round of up to 15 exercises. Due words come first (the ones you miss most go first), then a few new ones. Each word comes at the stage it has reached: the app decides, you just answer.')),
    practiceButtons(false), bottomTabs(),
  ],
  words: () => [
    sec(L('O que fazer aqui', 'What to do here'), L('Consulte qualquer palavra do app e veja em que pé está cada uma.', 'Look up any word in the app and see where each one stands.'), [
      item('book', L('Busca', 'Search'), L('Procure em inglês ou português.', 'Search in English or Portuguese.')),
      item({ txt: '▾' }, L('Filtros', 'Filters'), L('Cômodo e situação: Nova (nunca treinada), Aprendendo, Revisar (chegou a hora), Dominada, Já sabia.', 'Room and status: New (never practised), Learning, Review (it is due), Known, Already knew.')),
      item({ btn: L('Essencial', 'Essential') }, L('Níveis', 'Levels'), L('Essencial, Cotidiano, Avançado e Expert. Toque para filtrar (pode marcar vários).', 'Essential, Everyday, Advanced and Expert. Tap to filter (you can pick several).')),
      item({ txt: 'Aa' }, L('Toque numa palavra', 'Tap a word'), L('Abre os detalhes: pronúncia (IPA), ouvir, frases de exemplo, combinações comuns e "Ver no ambiente", que leva ao cômodo e mostra o objeto.', 'Opens the details: pronunciation (IPA), listen, example sentences, common combinations and "See it in the room", which takes you to the room and shows the thing.')),
      item({ txt: '▬' }, L('Barrinha da palavra', 'Word bar'), L('Quanto você domina a palavra (habilidades + memória).', 'How well you know the word (skills + memory).')),
      item('check', L('Já sei · fazer o teste', 'I know it · take the test'), L('Dentro da palavra. Você vê o português (e a figura) e escreve em inglês, sem dica. Acertou: a palavra fica "Já sabia", sai do treino e volta uma única vez, em uns 30 dias, para você falar em voz alta. Errou uma letra: mais uma tentativa. Errou: nada muda, ela segue no treino.', 'Inside a word. You see the Portuguese (and the picture) and type the English, no hints. Right: the word becomes "Already knew", leaves practice and comes back only once, in about 30 days, for you to say it out loud. One letter off: one more try. Wrong: nothing changes, it stays in practice.')),
      item({ btn: L('Selecionar várias', 'Select several') }, L('Selecionar várias', 'Select several'), L('Toque nas palavras que você já sabe (ou em "Todas da lista", depois de filtrar) e em "Testar": o mesmo teste, uma palavra depois da outra. Só as que você acertar são marcadas.', 'Tap the words you already know (or "All in the list", after filtering) and "Test": the same test, one word after another. Only the ones you get right are marked.')),
      item({ tag: L('Já sabia', 'Already knew'), cls: 'st-pre' }, L('Já sabia / Voltar a estudar', 'Already knew / Study it again'), L('Palavras que você provou que já sabia. Não dão XP e ficam fora das habilidades no Progresso. "Voltar a estudar", dentro da palavra, desfaz.', 'Words you proved you already knew. They give no XP and are left out of the skills in Progress. "Study it again", inside the word, undoes it.')),
    ]),
    bottomTabs(),
  ],
  progress: () => [
    sec(L('O que fazer aqui', 'What to do here'), L('Acompanhe sua evolução. Nada aqui precisa ser tocado: é para ler.', 'Follow your progress. Nothing here needs tapping: it is for reading.'), [
      item({ txt: '#' }, L('Números', 'Numbers'), L('Palavras dominadas, aprendendo, para revisar e novas.', 'Known, learning, due and new words.')),
      item({ txt: '▬' }, L('Habilidades', 'Skills'), L('Média das quatro fases: reconhecer, compreender (escuta), produzir (escrita) e falar.', 'Average of the four stages: recognize, understand (listening), produce (writing) and speak.')),
      item({ txt: '▦' }, L('Por ambiente e nível', 'By room and level'), L('Quanto mais forte a cor, mais você domina aquele cômodo naquele nível.', 'The stronger the colour, the better you know that room at that level.')),
      item('chart', L('Últimos 14 dias', 'Last 14 days'), L('Exercícios por dia. A linha tracejada é a sua meta diária.', 'Exercises per day. The dashed line is your daily goal.')),
      item('star', L('Medalhas', 'Badges'), L('As apagadas ainda não foram conquistadas; a descrição diz como ganhar.', 'Faded ones are not earned yet; the text says how to get them.')),
      item('hint', L('Erros recorrentes', 'Recurring mistakes'), L('Correções do tutor e palavras que você costuma trocar uma pela outra.', 'Tutor corrections and words you tend to mix up.')),
    ]),
    bottomTabs(),
  ],
  prefs: () => [
    sec(L('O que fazer aqui', 'What to do here'), L('Ajuste o app ao seu ritmo. As mudanças valem na hora.', 'Fit the app to your pace. Changes apply at once.'), [
      item({ txt: 'EN' }, L('Imersão', 'Immersion'), L('Liga o modo só em inglês (o mesmo botão do topo).', 'Turns on English-only mode (same as the top button).')),
      item({ txt: 'PT' }, L('Mostrar português automaticamente', 'Show Portuguese automatically'), L('No card do objeto, já abre com a tradução visível.', 'The object card opens with the translation already showing.')),
      item({ txt: '20' }, L('Meta diária', 'Daily goal'), L('Quantos exercícios por dia contam para a meta e a sequência.', 'How many exercises a day count for the goal and the streak.')),
      item('check', L('Perguntar se já sei', 'Ask if I already know'), L('Ligado: antes de apresentar uma palavra nova, o app pergunta se você já sabe (português → escreva em inglês). Desligue se preferir ver as palavras novas direto.', 'On: before introducing a new word, the app asks if you already know it (Portuguese → type the English). Turn it off to see new words straight away.')),
      item({ txt: '6' }, L('Palavras novas por sessão', 'New words per session'), L('Máximo de palavras novas que entram em cada rodada. Diminua se estiver acumulando revisões.', 'Most new words added to each round. Lower it if reviews are piling up.')),
      item('speaker', L('Voz e velocidade', 'Voice and speed'), L('Escolha a voz em inglês do aparelho e a velocidade da fala.', 'Pick the device’s English voice and the speaking speed.')),
      item('sound', L('Sons', 'Sounds'), L('Sons do ambiente e efeitos, e o volume deles.', 'Room sounds and effects, and their volume.')),
      item('eye', L('Qualidade gráfica e Nomes', 'Graphics quality and Labels'), L('Leve gasta menos bateria; Cinema é a mais realista. "Nomes" mostra os nomes em inglês sobre os objetos.', 'Light saves battery; Cinema is the most realistic. "Labels" shows English names over things.')),
      item('chat', L('Tutor', 'Tutor'), L('Dentro do Claude não precisa de chave. Fora dele, o tutor só funciona com uma chave da Anthropic, que fica só neste aparelho.', 'Inside Claude no key is needed. Outside it, the tutor only works with an Anthropic key, kept on this device only.')),
      item('check', L('O que funciona neste aparelho', 'What works on this device'), L('Lista honesta do que este aparelho permite: voz, microfone, salvar na nuvem, tutor.', 'An honest list of what this device allows: voice, microphone, cloud saving, tutor.')),
      item({ txt: '⤓' }, L('Seus dados', 'Your data'), L('Copiar backup guarda todo o progresso como texto; Restaurar volta a partir dele; Apagar zera tudo (pede confirmação).', 'Copy backup saves all progress as text; Restore brings it back; Reset clears everything (asks to confirm).')),
    ]),
    bottomTabs(),
  ],
  room: ({ inMission }) => [
    sec(L('O que fazer aqui', 'What to do here'), L('Você está dentro de um lugar em 3D (um cômodo ou um lugar fora de casa). As abas de baixo são os passos do plano: 1 Explorar, 2 Praticar, 3 Missões. A linha no alto de cada aba diz o que falta; quando o passo termina aparece o botão do próximo.', 'You are inside a place in 3D (a room or a place out and about). The bottom tabs are the plan’s steps: 1 Explore, 2 Practice, 3 Missions. The line at the top of each tab says what is left; when the step is done, a button to the next one appears.')),
    inMission ? missionSec() : null,
    sec(L('Botões do topo', 'Top buttons'), null, [
      item('back', L('Voltar', 'Back'), L('Sai deste lugar e volta para o Início.', 'Leaves this place, back to Home.')),
      item('eye', L('Nomes', 'Labels'), L('Mostra ou esconde as etiquetas com o nome dos objetos. Durante exercícios e missões elas somem (para não dar a resposta) e voltam no fim.', 'Shows or hides the name tags on things. They hide during exercises and missions (so they do not give the answer away) and come back at the end.')),
      item('sound', L('Som', 'Sound'), L('Liga ou desliga os sons do ambiente e os efeitos. A voz em inglês continua.', 'Turns room sounds and effects on or off. The English voice keeps working.')),
      item({ txt: 'PT' }, 'PT / EN', L('Troca entre Assistido (PT, com tradução) e Imersão (EN, só inglês).', 'Switches between Assisted (PT, with translation) and Immersion (EN, English only).')),
      item('help', L('Ajuda', 'Help'), L('Esta explicação.', 'This explanation.')),
    ]),
    sec(L('Mexer na cena', 'Moving around'), null, [
      item({ txt: '☝' }, L('Arrastar', 'Drag'), L('Olha em volta.', 'Looks around.')),
      item('zoom', L('Pinça (dois dedos)', 'Pinch (two fingers)'), L('Aproxima ou afasta.', 'Zooms in or out.')),
      item('hand', L('Tocar num objeto', 'Tap a thing'), L('Mostra o nome, a pronúncia e as ações dele.', 'Shows its name, pronunciation and actions.')),
      item({ txt: '2×' }, L('Toque duplo no chão', 'Double-tap the floor'), L('Anda até aquele ponto.', 'Walks to that spot.')),
      item('chev', L('Recolher painel', 'Fold the panel'), L('A setinha acima do painel esconde a caixa de baixo para ver a cena inteira. "Mostrar painel" traz de volta.', 'The small arrow above the panel hides the bottom box so you see the whole scene. "Show panel" brings it back.')),
    ]),
    sec(L('Abas de baixo (os passos)', 'Bottom tabs (the steps)'), L('O número em cada aba é o passo do plano. Vira ✓ quando o passo de hoje está feito.', 'The number on each tab is the plan step. It turns into ✓ when today’s step is done.'), [
      item({ txt: '1' }, L('Explorar', 'Explore'), L('Toque em objetos que você ainda não descobriu (+2 XP cada). O passo pede 5 novos. Também dá para escrever ou falar comandos.', 'Tap things you have not discovered yet (+2 XP each). The step asks for 5 new ones. You can also type or say commands.')),
      item({ txt: '2' }, L('Praticar', 'Practice'), L('Uma rodada de exercícios só com as palavras deste cômodo, mostrando o objeto na cena. Termine a rodada para fechar o passo.', 'A round of exercises with this room’s words only, showing the thing in the scene. Finish the round to close the step.')),
      item({ txt: '3' }, L('Missões', 'Missions'), L('Tarefas do dia a dia em inglês, passo a passo. Toque em "Começar" e vá até o fim de uma.', 'Everyday tasks in English, step by step. Tap "Start" and see one through to the end.')),
      item('chat', L('Conversar (extra)', 'Talk (extra)'), L('Fora do plano: conversa em inglês com o tutor de IA sobre o cômodo. Só funciona quando o tutor está disponível (no Claude ou com chave).', 'Outside the plan: an English conversation with the AI tutor about the room. Only works when the tutor is available (in Claude or with a key).')),
      item({ btn: L('Próximo: 2 · Praticar', 'Next: 2 · Practice'), cls: 'primary' }, L('Linha do plano', 'Plan line'), L('No alto de cada aba: em que passo você está e quanto falta. O botão leva ao passo seguinte. O passo 4 (Revisar) fica no Início, na aba Revisar.', 'At the top of each tab: which step you are on and what is left. The button goes to the next step. Step 4 (Review) is on Home, in the Review tab.')),
    ]),
    sec(L('Card do objeto', 'Object card'), L('Aparece quando você toca num objeto.', 'Appears when you tap a thing.'), [
      item('speaker', L('Ouvir / Devagar', 'Listen / Slow'), L('Fala o nome normal ou devagar. Ao lado: a pronúncia (IPA).', 'Says the name at normal speed or slowly. Next to it: the pronunciation (IPA).')),
      item({ btn: 'open the fridge', cls: 'act' }, L('Botões de ação', 'Action buttons'), L('Fazem a ação na cena (abrir, ligar, acender…) e falam a frase em inglês.', 'Do the action in the scene (open, turn on…) and say the sentence in English.')),
      item({ btn: L('Ver tradução', 'Show translation') }, L('Ver tradução / Frases', 'Translation / Sentences'), L('Mostra o português; "Frases" abre exemplos e combinações comuns.', 'Shows the Portuguese; "Sentences" opens examples and common combinations.')),
      item('mic', L('Ouvir e repetir', 'Listen and repeat'), L('Treino rápido de fala só com esta palavra.', 'A quick speaking drill with just this word.')),
    ]),
    inMission ? null : missionSec(),
    sec(L('Comandos', 'Commands'), L('Na caixa de baixo, escreva ou fale em inglês: "open the fridge", "turn on the light", "what is this?", "go to the kitchen". O microfone 🎤 fala o comando (se o aparelho deixar); a setinha envia.', 'In the bottom box, type or say in English: "open the fridge", "turn on the light", "what is this?", "go to the kitchen". The 🎤 microphone takes a spoken command (if the device allows); the arrow sends it.')),
    practiceButtons(true),
  ].filter(Boolean),
};
function missionSec() {
  return sec(L('Missões', 'Missions'), L(`Faixa no alto durante a missão. Para cumprir um passo: toque no objeto certo e depois no botão da ação, ou escreva o comando. Ao terminar todos: +${XP.mission} XP.`, `Strip at the top during a mission. To do a step: tap the right thing, then its action button, or type the command. When all are done: +${XP.mission} XP.`), [
    item({ chip: '1/5', cls: 'st-mission' }, L('Passo', 'Step'), L('Passo atual / total de passos.', 'Current step / number of steps.')),
    item({ txt: 'Aa' }, L('Frase em inglês', 'English sentence'), L('O que você tem que fazer. Embaixo, a tradução (no Assistido) e o nome da missão.', 'What you have to do. Below it, the translation (in Assisted) and the mission name.')),
    item('speaker', L('Repetir', 'Replay'), L('Fala a instrução de novo.', 'Says the instruction again.')),
    item('hint', L('Mostrar onde está', 'Show me where'), L('Leva a câmera até o objeto do passo e o destaca.', 'Moves the camera to the step’s object and highlights it.')),
    item('close', L('Sair da missão', 'Leave the mission'), L('Para a missão sem perder nada; dá para começar de novo na aba Missões.', 'Stops the mission without losing anything; restart it from the Missions tab.')),
  ]);
}

// ---------- how the app works (same for every screen) ----------
function guide({ goal, newPer }) {
  return [
    sec(L('A ideia', 'The idea'), L('Você aprende as coisas da casa dentro de cada cômodo: vê o objeto, ouve o nome, usa em frases e fala. O app anota o que você erra e traz de volta na hora certa, antes de você esquecer (revisão espaçada).', 'You learn the things in a house inside each room: see the thing, hear its name, use it in sentences and say it. The app notes what you miss and brings it back at the right time, before you forget (spaced repetition).')),
    sec(L('O plano de hoje: 4 passos', "Today's plan: 4 steps"), L('Todo dia o Início monta um plano num cômodo. Faça nesta ordem; cada passo leva uns 3 a 5 minutos.', 'Every day Home sets a plan in one room. Do it in this order; each step takes about 3 to 5 minutes.'), [
      item({ txt: '1' }, L('Explorar', 'Explore'), L('No cômodo, toque em 5 objetos que você ainda não conhece. Você ouve o nome e a pronúncia.', 'In the room, tap 5 things you do not know yet. You hear the name and how to say it.')),
      item({ txt: '2' }, L('Praticar', 'Practice'), L('Termine 1 rodada de exercícios com as palavras desse cômodo.', 'Finish 1 round of exercises with that room’s words.')),
      item({ txt: '3' }, L('Missão', 'Mission'), L('Complete 1 missão: siga as instruções em inglês fazendo as ações na cena.', 'Complete 1 mission: follow the English instructions by doing the actions in the scene.')),
      item({ txt: '4' }, L('Revisar', 'Review'), L('Termine 1 rodada na aba Revisar: palavras de todos os cômodos que chegaram na hora. Se nada venceu, o passo já vem feito.', 'Finish 1 round in the Review tab: words from every room that are due. If nothing is due, the step is already done.')),
      item('chat', L('Extra: Conversar', 'Extra: Talk'), L('Quando quiser, converse com o tutor dentro do cômodo. Não faz parte do plano.', 'Whenever you like, talk with the tutor inside the room. Not part of the plan.')),
      item({ txt: String(goal) }, L('Meta diária', 'Daily goal'), L(`Separada do plano: ${goal} exercícios no dia mantém a sequência 🔥 (+${XP.goal} XP). Seguindo os 4 passos você normalmente chega lá.`, `Separate from the plan: ${goal} exercises in a day keeps the 🔥 streak (+${XP.goal} XP). The 4 steps usually get you there.`)),
    ]),
    sec(L('Os lugares, um por vez', 'The places, one at a time'), L(`O plano segue a casa e depois a rua, nesta ordem: ${ROOMS.map(r => r.pt).join(' → ')}. Um lugar fica concluído quando todas as palavras dele já foram praticadas pelo menos uma vez e todas as missões foram feitas. No dia seguinte, o plano passa para o próximo. Quer mudar? Troque o lugar no Início; você também pode entrar em qualquer cômodo pela planta da casa, ou num lugar de "Fora de casa".`, `The plan follows the house and then goes out, in this order: ${ROOMS.map(r => r.en).join(' → ')}. A place is complete once all its words have been practised at least once and all its missions are done. The next day the plan moves on to the next one. Want a change? Switch the place on Home; you can also go into any room from the house plan, or into a place under "Out and about".`)),
    sec(L('As fases de cada palavra (como "muda de fase")', 'The stages of each word (how it moves up)'), L('Cada palavra passa por fases, sempre nesta ordem. Para passar à próxima, acerte a fase atual uma vez sem dica (ou duas vezes com dica). Depois das quatro, o app sorteia a fase em cada revisão, puxando para a mais fraca.', 'Each word goes through stages, always in this order. To move on, get the current stage right once without a hint (or twice with hints). After all four, each review picks a stage at random, leaning towards your weakest.'), [
      item({ chip: L('Palavra nova', 'New word'), cls: 'st-new' }, L('Apresentação', 'Introduction'), L('Você vê, ouve e entende a palavra. Toque em "Entendi".', 'You see, hear and understand the word. Tap "Got it".')),
      item({ chip: L('Reconhecer', 'Recognize'), cls: 'st-rec' }, L('1. Reconhecer', '1. Recognize'), L('Dizer o nome do objeto mostrado, ou completar a frase.', 'Name the thing shown, or complete the sentence.')),
      item({ chip: L('Compreender', 'Understand'), cls: 'st-comp' }, L('2. Compreender', '2. Understand'), L('Ouvir e tocar no objeto certo, ou escrever a palavra que ouviu.', 'Listen and tap the right thing, or type the word you heard.')),
      item({ chip: L('Produzir', 'Produce'), cls: 'st-prod' }, L('3. Produzir', '3. Produce'), L('Escrever uma frase sua em inglês com a palavra.', 'Write your own English sentence with the word.')),
      item({ chip: L('Falar', 'Speak'), cls: 'st-speak' }, L('4. Falar', '4. Speak'), L('Ouvir e repetir em voz alta.', 'Listen and say it out loud.')),
    ]),
    sec(L('Quando a palavra volta', 'When a word comes back'), L('Acertou: ela volta mais tarde (1 dia, depois alguns dias, depois semanas; acertos rápidos afastam mais). Errou ou tocou "Não sei": volta em uns 10 minutos. As situações são:', 'Right: it comes back later (1 day, then a few days, then weeks; quick answers push it further). Wrong or "I don’t know": back in about 10 minutes. The statuses are:'), [
      item({ tag: L('Nova', 'New'), cls: 'st-new' }, L('Nova', 'New'), L('Ainda não treinada.', 'Not practised yet.')),
      item({ tag: L('Aprendendo', 'Learning'), cls: 'st-learning' }, L('Aprendendo', 'Learning'), L('Em treino, ainda não chegou a hora de revisar.', 'Being learned, not due yet.')),
      item({ tag: L('Revisar', 'Review'), cls: 'st-due' }, L('Revisar', 'Review'), L('Chegou a hora: aparece na aba Revisar (passo 4).', 'It is due: it shows up in the Review tab (step 4).')),
      item({ tag: L('Dominada', 'Known'), cls: 'st-known' }, L('Dominada', 'Known'), L('Memória de 14 dias ou mais e média de 60+ nas quatro habilidades. Ainda volta de vez em quando, em frases novas.', 'Memory of 14+ days and an average of 60+ across the four skills. Still comes back now and then, in new sentences.')),
      item({ tag: L('Já sabia', 'Already knew'), cls: 'st-pre' }, L('Já sabia', 'Already knew'), L('Você escreveu em inglês, sem ajuda, a partir do português ("Já sei"). Sai do treino e volta uma vez, em uns 30 dias, na fase Falar: a pronúncia é o que o teste escrito não confere. Se errar nessa volta, a palavra retorna ao treino normal.', 'You typed it in English from the Portuguese, with no help ("I know it"). It leaves practice and comes back once, in about 30 days, in the Speak stage: pronunciation is what the written test does not check. Miss it then and the word goes back to normal practice.')),
    ]),
    sec(L('XP e níveis (N1, N2…)', 'XP and levels (N1, N2…)'), L(`O "N" no topo é o seu nível; ele sobe com XP. ${levelSteps()}… (cada nível pede um pouco mais).`, `The "N" at the top is your level; it rises with XP. ${levelSteps()}… (each level needs a little more).`), [
      item({ txt: '+' + XP.correct }, L('Acerto', 'Right answer'), L(`${XP.correct} XP (com dica ou erro de digitação: ${XP.hint}; na fase Falar: ${XP.speak}).`, `${XP.correct} XP (with a hint or a typo: ${XP.hint}; in the Speak stage: ${XP.speak}).`)),
      item({ txt: '+' + XP.newWord }, L('Palavra nova aprendida', 'New word learned'), L(`+${XP.newWord} XP extra no primeiro acerto.`, `+${XP.newWord} extra XP on the first right answer.`)),
      item({ txt: '+' + XP.explore }, L('Objeto descoberto', 'Thing discovered'), L('Primeiro toque num objeto do cômodo.', 'First tap on a thing in the room.')),
      item({ txt: '+' + XP.talk }, L('Conversa com o tutor', 'Tutor conversation'), L('Cada mensagem sua.', 'Each message you send.')),
      item({ txt: '+' + XP.challenge }, L('Desafio do dia', 'Daily challenge'), L('Cada um dos três.', 'Each of the three.')),
      item({ txt: '+' + XP.goal }, L('Meta diária', 'Daily goal'), L('Uma vez por dia.', 'Once a day.')),
      item({ txt: '+' + XP.mission }, L('Missão completa', 'Mission complete'), L('Todos os passos feitos.', 'All steps done.')),
    ]),
    sec(L('Níveis das palavras', 'Word levels'), L(`Essencial → Cotidiano → Avançado → Expert. As palavras novas entram nessa ordem, até ${newPer} por rodada (muda em Ajustes). Não há nada para desbloquear: elas vão aparecendo conforme você estuda.`, `Essential → Everyday → Advanced → Expert. New words come in that order, up to ${newPer} per round (change it in Settings). Nothing to unlock: they keep coming as you study.`)),
    sec(L('O que depende do aparelho', 'What depends on the device'), L('A voz em inglês é a do próprio aparelho. O microfone pode não funcionar dentro do app do Claude no iPhone; aí use o microfone do teclado. O tutor com IA só funciona aberto no Claude ou com uma chave. Veja a lista em Ajustes → "O que funciona neste aparelho".', 'The English voice is the device’s own. The microphone may not work inside the Claude app on iPhone; then use the keyboard microphone. The AI tutor only works when opened in Claude or with a key. See the list in Settings → "What works on this device".')),
  ];
}

const TITLES = { home: ['Início', 'Home'], review: ['Revisar', 'Review'], words: ['Palavras', 'Words'], progress: ['Progresso', 'Progress'], prefs: ['Ajustes', 'Settings'], room: ['Cômodo', 'Room'] };

// Full-screen help. tab: 'screen' (what each button here does) or 'guide' (how the app works).
let open = null;
export function openHelp(screen, opts = {}) {
  if (open) open.close();
  const back = document.activeElement;
  const body = h('div', { class: 'help-body', tabindex: '-1' });
  const tabs = [['screen', L('Esta tela', 'This screen')], ['guide', L('Como funciona', 'How it works')]];
  const tabBtns = tabs.map(([k, label]) => h('button', { class: 'chip-btn', role: 'tab', onclick: () => show(k) }, label));
  const closeBtn = h('button', { class: 'icon-btn', 'aria-label': L('Fechar', 'Close'), onclick: () => close() }, icon('close'));
  const title = h('h1', null);
  const el = h('div', { class: 'help', role: 'dialog', 'aria-modal': 'true', 'aria-label': L('Ajuda', 'Help') },
    h('div', { class: 'help-top' }, icon('help'), title, closeBtn),
    h('div', { class: 'help-tabs', role: 'tablist' }, tabBtns),
    body);
  const show = k => {
    tabs.forEach(([kk], i) => { tabBtns[i].classList.toggle('on', kk === k); tabBtns[i].setAttribute('aria-selected', String(kk === k)); });
    title.textContent = k === 'guide' ? L('Como funciona', 'How it works') : `${L('Ajuda', 'Help')} · ${opts.place || L(...(TITLES[screen] || TITLES.home))}`;
    fill(body, ...(k === 'guide' ? guide(opts) : (SCREENS[screen] || SCREENS.home)(opts)));
    body.scrollTop = 0;
  };
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  const close = () => {
    if (open?.close !== close) return;
    open = null; el.remove();
    document.removeEventListener('keydown', onKey, true); window.removeEventListener('hashchange', close);
    opts.onClose?.();
    if (back?.isConnected && !/input|textarea/i.test(back.tagName)) back.focus?.({ preventScroll: true });
  };
  open = { close, el };
  document.addEventListener('keydown', onKey, true); window.addEventListener('hashchange', close);
  document.body.append(el);
  show(opts.tab || 'screen');
  closeBtn.focus({ preventScroll: true });
  return open;
}
export const helpOpen = () => open;
