# Immersive English 4D

App de inglês por imersão: uma casa em 3D com 8 cômodos, um supermercado, um restaurante, uma loja de roupas, um parque e uma brinquedoteca (13 ambientes), 1027 objetos tocáveis, 959 palavras em 4 níveis, repetição
espaçada em 4 etapas (reconhecer, compreender, produzir, falar), missões em inglês, tutor com IA,
modo assistido (com português) e imersão total (só inglês). Feito para celular (iPhone primeiro).

## Abrir

- **No Claude** (claude.ai ou app): é a forma recomendada. O tutor usa a conta Claude de quem abre,
  o progresso fica salvo na conta, e as vozes do Claude ficam disponíveis.
- **No navegador, sem o Claude**: sirva a pasta como site estático, por exemplo
  `python3 -m http.server 8765` e abra `http://localhost:8765/`. Funciona em GitHub Pages ou
  qualquer hospedagem estática. Precisa de internet para baixar o three.js (CDN jsDelivr) e a fonte.

## O que funciona de verdade, e do que depende

| Recurso | Situação |
|---|---|
| 13 ambientes 3D (8 cômodos e, em "Fora de casa", o supermercado, o restaurante, a loja de roupas, o parque e a brinquedoteca), 1027 objetos tocáveis (de 52 a 75 por cômodo, 117 no supermercado, 110 no restaurante, 112 na loja de roupas, 95 no parque e 108 na brinquedoteca, incluindo chão, parede, teto, rodapé, tomada, maçaneta e batente), portas, gavetas, armários, aparelhos, luzes, animações | Funciona em qualquer navegador com WebGL. Qualidade gráfica (Ajustes): **Cinema** é o padrão — resolução nativa da tela (até 2,5×), bordas suavizadas, objetos com quinas arredondadas, sombras suaves, reflexos e oclusão de ambiente (sombras de contato nos cantos e embaixo dos objetos). Se o aparelho não mantiver 40 fps, o app desliga primeiro o efeito cinema e depois reduz a resolução, sozinho. Alta, Equilibrada e Leve ficam disponíveis para aparelhos mais fracos ou para economizar bateria. |
| Fora de casa: supermercado | 105 palavras novas (hortifrúti, padaria, laticínios, frios, congelados, corredores, caixa e pagamento, expressões como *rip-off* e *go bananas*), 117 objetos e 2 missões ("A lista de compras" e "Fresquinho e congelado"). As embalagens têm desenhos, não palavras, para a figura não entregar a resposta. O nome de um produto de prateleira só aparece quando ele é visto de frente (não atravessa a gôndola). |
| Fora de casa: restaurante | 91 palavras novas (pratos, sobremesas, bebidas, mesa posta, cadeirinha e giz de cera das crianças, pedir, pagar a conta e a gorjeta, expressões como *split the bill*, *on the house*, *piece of cake* e *I could eat a horse*), 110 objetos e 2 missões ("Pedindo o almoço": porta, cardápio, pedido, guardanapo, jarra, conta e gorjeta; "Hora da sobremesa": cadeirinha, vitrine de doces, chantili, refil e embalagem para viagem). Palavras que já existiam em outro lugar (*chips*, *box*, *sugar*, *chicken*) não foram repetidas. |
| Fora de casa: loja de roupas | 90 palavras novas (roupas de adulto e de bebê, sapatos, acessórios e bijuterias, tecidos e estampas, partes da roupa como *sleeve*, *cuff*, *collar*, *hem* e *zipper*, provador, troca e devolução, verbos como *try on*, *fit* e *go with*, expressões como *fit like a glove*, *tighten your belt* e *dressed to the nines*), 112 objetos e 2 missões ("Provando roupas": porta, tamanho, vestido, cortina e provador, espelho, cartão e sacola; "Pronto para o inverno": touca, luvas, zíper, cordão, cadarço, palmilhas, troca e fita de presente). As partes da jaqueta jeans e da calça de moletom (manga, punho, gola, bolso, botões, cós, cordão) são tocáveis uma a uma. Palavras que já existiam em outro cômodo (*jeans*, *sneakers*, *socks*, *pajamas*, *coat*, *cap*, *hanger*, *out of stock*) não foram repetidas: os objetos da loja levam a elas. |
| Fora de casa: parque | 99 palavras novas (parquinho: balanço, gangorra, gira-gira, escorregador, trepa-trepa, tirolesa, casinha, túnel e muro de escalada; a rua: calçada, meio-fio, faixa e semáforo de pedestres, lombada, buraco, limite de velocidade, ponto de ônibus, ciclovia; o lago: ponte, gazebo, cisnes, ganso, tartaruga, capivaras, pedalinho e colete salva-vidas; piquenique, pipa, quadra com gol e rede, academia ao ar livre; verbos como *push*, *climb*, *take turns*, *look both ways*, *line up* e *share*; expressões como *a walk in the park*, *ups and downs*, *the ball is in your court*, *in the same boat* e *wild goose chase*), 95 objetos e 2 missões ("Um dia no parquinho": portão, amarelinha, balanço, escorregador, gangorra, gira-gira, tirolesa e bebedouro; "Piquenique no lago": toalha, protetor solar, pipa, picolé, colete, pedalinho, lixo, botão do semáforo e travessia). Algumas ações dependem de outra: o pedalinho só sai com o colete, e só dá para atravessar a rua depois de apertar o botão e o boneco verde acender. Palavras que já existiam em outro lugar (*bench*, *tree*, *swing*, *slide*, *sandbox*, *bike*, *helmet*, *sunglasses*, *cap*, *sandwich*) não foram repetidas: os objetos do parque levam a elas. |
| Fora de casa: brinquedoteca | 107 palavras novas (brinquedos: boneca e casinha de boneca, robô de corda, dinossauro, trem, caminhão, carro de corrida, caminhão de bombeiros, carro de polícia, avião, helicóptero, nave espacial, foguete, submarino, cavalinho de balanço, ioiô, pião, bolinhas de gude, argolas de empilhar, dominó, dados e cartas; artes: lápis de cor, livro de colorir, massinha, adesivos, cola, glitter, miçangas, lã e cavalete; música: tambor, piano, xilofone, maracas, trompete, flauta, violino, apito, microfone e palco; faz de conta: cozinha de brinquedo, jogo de chá, kit de médico, fantasia, coroa, varinha mágica, máscara, espada, escudo, baú do tesouro, barraca e forte de almofadas; verbos como *build*, *stack*, *wind up*, *shuffle*, *knock down*, *clean up*, *put away* e *pretend*; expressões como *child's play*, *reinvent the wheel*, *it's not rocket science*, *lose your marbles*, *house of cards*, *domino effect*, *pull strings* e *play second fiddle*), 108 objetos e 2 missões ("Hora de brincar": robô de corda, trem, blocos, torre, roda do caminhão, caminhão, dados, arrumar os brinquedos e adesivo no quadro de estrelas; "Hora do show": fantasia, coroa, varinha, holofote, balão, microfone, piano, maracas e tambor). Algumas ações dependem de outra: a boneca só entra na casinha com a casinha aberta, e o caminhão só anda depois que a roda volta para ele. Palavras que já existiam em outro lugar (*teddy bear*, *building blocks*, *board game*, *puzzle*, *book*, *crayons*, *scissors*, *paint*, *paintbrush*, *guitar*, *mirror*, *cash register*, *table*, *chair*) não foram repetidas: os objetos da brinquedoteca levam a elas. Como a sala é pequena e cheia de peças, os brinquedos juntam as partes de acabamentos diferentes (plástico, madeira, tecido, metal) numa só malha, e só peças maiores que uns 35 cm fazem sombra do sol: assim ela pesa no celular o mesmo que o parque. |
| Nomes sobre os objetos (botão do olho) e caixa de exercícios | Cada nome fica logo acima do seu objeto, como ele aparece na tela; móveis, aparelhos e o que ocupa boa parte da tela levam o nome em cima de si, e o que fica sob a bancada (lava-louças) leva o nome na própria frente. Um nome que precisou se afastar ganha uma linha fina com um ponto no objeto. Nomes não se sobrepõem, não cobrem outro objeto com nome, não aparecem para o que mal aparece (atrás da borda da tela ou sob a caixa), atrás de objetos que os escondem (cortina, porta) nem para o que está guardado (leite com a geladeira fechada); no máximo 12 por vez no celular. **Durante exercícios e missões os nomes ficam escondidos**, porque entregariam a resposta; voltam quando o exercício ou a missão termina (o botão do olho continua valendo). A câmera centraliza a cena na parte da tela que a caixa deixa livre, e ao ensinar uma palavra se posiciona para que o objeto fique visível acima da caixa. |
| Figuras da revisão (fora dos ambientes) e visualizador 3D | Cada figura é desenhada a partir do próprio modelo 3D do objeto, em cores; aquilo de que ele faz parte (o carro em volta do capô, o fogão sob a boca, a cama sob o travesseiro) aparece como um contorno cinza claro, para a peça não ficar solta. Tocar na figura abre o objeto em 3D em tela cheia: um dedo gira, dois dedos ampliam o ponto entre eles e o deslocam, toque duplo centraliza. O objeto é redesenhado na resolução da tela a cada movimento, então não perde nitidez com o zoom. São modelos feitos em código, não fotos nem modelos fotorrealistas. |
| Pronúncia americana (normal e lenta) | Voz neural gravada (Kokoro, código aberto, Apache-2.0; voz `af_heart`, e `am_michael` como segunda voz no ditado) nos 13 ambientes, igual em qualquer aparelho, sem chave nem custo por uso. Cobre palavras, exemplos, colocações, missões, botões de ação, "This is…", o exercício de achar o objeto e o Faça e diga. Cada ambiente baixa os seus áudios ao abrir. O que é montado na hora (tutor, respostas a comandos digitados) usa as vozes en-US do aparelho ou as do Claude; sem voz en-US instalada, essas partes ficam sem áudio. Ajustes → Voz gravada liga e desliga. |
| Exercícios das 4 etapas, dicas, revisão automática de erros, SRS | Funciona offline depois de carregado. |
| Falar com avaliação automática | **Depende do aparelho.** Navegador direto (Chrome, Safari): reconhecimento de fala do navegador mede compreensibilidade, clareza (confiança do reconhecedor) e ritmo. Dentro do Claude: o ditado do Claude só existe no Chrome/desktop e mede só compreensibilidade. **No app do Claude no iPhone não há microfone para páginas**: o app pede para usar a tecla de ditado do teclado e diz que confere só as palavras, não a pronúncia. Como o app não sabe se o texto foi ditado ou digitado, essa frase vale no máximo nota 2 e fica fora da nota de Falar no Progresso (que conta só o que o app ouviu pelo microfone). |
| Entonação | **Não é avaliada automaticamente** (não há como fazer isso de forma confiável no navegador). Há "Gravar e comparar" (só fora do Claude) para comparar de ouvido. |
| Tutor com IA (conversa no ambiente, correções gentis, erros recorrentes) | **Depende de serviço externo.** Dentro do Claude: usa a capacidade `sample` (pede permissão no primeiro uso; consome o uso do Claude de quem abre). Fora do Claude: chave própria da API da Anthropic, guardada só no aparelho, cobrada na conta dela. Modelo padrão Claude Opus 5.5, com opção Haiku 5.5 (mais barato). Com Opus, o *fallback* do servidor fica ativado: se o modelo recusar uma mensagem, a API tenta outro modelo adequado. Sem nenhum dos dois, o tutor aparece como indisponível — nada é simulado. |
| Salvar progresso | Sempre no aparelho (localStorage). Dentro do Claude, também na área privada da conta (`data/users/<id>/`), para continuar em outro aparelho. Ajustes que dependem do aparelho (qualidade gráfica, voz, volume, som, chave da API) não vêm da nuvem; o modo (assistido/imersão) vem, e a interface inteira muda junto. Backup por copiar/colar em Ajustes. |
| Plano de hoje (passos 1 a 4) | O Início mostra um plano diário num cômodo: **1 Explorar** (descobrir 5 objetos novos), **2 Praticar** (1 rodada com as palavras do cômodo), **3 Missão** (1 missão até o fim), **4 Revisar** (1 rodada de revisão; já vem feito se nada venceu). Conversar é extra. As abas do ambiente têm os números dos passos e ganham ✓; no alto de cada aba e no fim de cada rodada há um botão para o próximo passo. Os cômodos seguem a ordem da casa: o plano só passa para o próximo quando todas as palavras do cômodo foram praticadas e todas as missões feitas. Depois dos 8 cômodos, o plano segue para os lugares de "Fora de casa" (o supermercado, depois o restaurante, a loja de roupas e o parque). Dá para trocar o lugar no Início. Regras em `js/plan.js` (testadas). |
| "Já sabia" (palavras marcadas antes) | O teste "Já sei" foi retirado do app: não há mais o botão "Já sei · fazer o teste", o "Selecionar várias" nem a pergunta antes de cada palavra nova (o ajuste "Perguntar se já sei" saiu). Palavras que já tinham sido marcadas continuam como **Já sabia**: fora do treino, sem XP, fora das habilidades no Progresso, e voltam uma única vez, em ~30 dias, na fase Falar. "Voltar a estudar" desfaz. |
| Ajuda dentro do app | Botão **?** no topo de cada tela e dentro dos ambientes: explica cada botão daquela tela e, na aba "Como funciona", as fases de cada palavra, quando ela volta, XP e níveis (os números vêm do próprio código: `game.js` e `srs.js`). O link "Como funciona?" fica sempre no plano do Início; a ajuda do ambiente abre sozinha na primeira visita a um ambiente. Só texto, funciona offline. |
| Missão e painéis no ambiente | A instrução da missão é uma faixa de uma linha, translúcida, com ícones (repetir, mostrar onde está, sair). O painel de baixo pode ser recolhido pela setinha para ver a cena inteira; tocar numa aba ou num objeto traz de volta. |
| Faça e diga (cozinha) | No alto da aba Missões da cozinha. O app pede uma ação em inglês ("Open the fridge."); você faz no 3D; depois responde "What did you just do?" no passado ("I opened the fridge."), escrevendo ou pelo microfone. 83 frases, 35 verbos, 6 ações por rodada, escolhidas entre as que dá para fazer naquele momento, sem repetir objeto nem verbo; as erradas e as nunca vistas voltam primeiro. A correção recusa o presente, o passado regular aplicado a verbo irregular (*taked*) e a partícula contrária (*on*/*off*); aceita erro pequeno de digitação como "Quase". Só aceita as frases da lista, não sinônimos livres. Uma rodada vale como a missão do dia (passo 3 do plano, desafio, +60 XP); não mexe na revisão das palavras. Os outros cômodos ainda não têm. |
| Sons ambientes | Gerados no próprio navegador (Web Audio), sem arquivos. Tocam depois do primeiro toque na tela. |

## Arquitetura

Site estático, módulos ES, sem etapa de build para o código do app.

```
index.html            página + import map do three.js (CDN, r186)
css/app.css           estilos (mobile-first, claro/escuro, áreas seguras do iPhone)
js/app.js             rotas (#home #review #words #progress #prefs #room-<id>), telas, ambiente 3D, comandos, missões, tutor
js/practice.js        sessão de exercícios das 4 etapas
js/srs.js             repetição espaçada (funções puras, com testes)
js/scoring.js         correção de digitação, frases e fala (funções puras, com testes)
js/didsay.js          Faça e diga: frases por cômodo, correção do passado e escolha da rodada (funções puras, com testes)
js/engine.js          motor 3D: câmera em primeira pessoa por toque, seleção, animações, miniaturas
js/models.js          os 13 ambientes e seus objetos (geometria procedural, sem arquivos 3D)
assets/tex/           fotos usadas como textura na cozinha, no quarto, na sala, no escritório e na lavanderia (madeira, mármore da bancada, pisos); créditos abaixo
js/rooms.js           dados dos ambientes e missões
js/tutor.js           tutor (Claude `sample` ou API com chave própria)
js/speech.js          voz gravada, voz do aparelho (TTS) e reconhecimento de fala, com as alternativas
audio/                voz gravada: index.json (texto → clipe), pacotes <ambiente>-<n>.json com MP3 em base64 e common-<n>.json (textos de mais de um ambiente)
tools/voice/          scripts que listam os textos, gravam com a Kokoro e montam audio/
js/sound.js           sons procedurais
js/store.js           progresso: aparelho + nuvem do Claude
js/game.js            XP, níveis, sequência, medalhas, desafios diários e metas semanais
js/i18n.js            textos da interface (pt / en)
js/help.js            ajuda de cada tela e guia "Como funciona" (pt / en)
js/plan.js            plano de hoje: os 4 passos e a ordem dos cômodos (sem DOM, testado)
data/vocab.json       as 959 palavras (gerado de tools/vocab_source.txt e tools/related_forms.txt)
data/objects.json     objeto 3D → palavra (usado fora dos ambientes)
vendor/anthropic.min.js  SDK oficial da Anthropic (@anthropic-ai/sdk 1.21.0, empacotado com esbuild), só para o tutor fora do Claude
```

### Texturas fotográficas

A cozinha, o quarto, a sala, o escritório e a lavanderia usam quatro fotos como textura, todas em domínio público (CC0, sem exigência de crédito; o crédito
fica aqui por transparência). Elas foram reduzidas e comprimidas para o celular:

- `assets/tex/oak.jpg`: carvalho (na sala, no escritório, na lavanderia, na garagem e no jardim, tingido de nogueira), "White Oak Veneer", Poly Haven (polyhaven.com), CC0.
- `assets/tex/marble.jpg`: mármore branco da bancada (e do tanque e dos rodapés da lavanderia), "Marble005", ambientCG (ambientcg.com), CC0.
- `assets/tex/floor.jpg`: piso de mármore cinza, "Marble012", ambientCG (ambientcg.com), CC0, com as juntas desenhadas.
- `assets/tex/woodfloor.jpg`: piso de madeira do quarto, "WoodFloor062", ambientCG (ambientcg.com), CC0.

Enquanto a foto não chega, a superfície aparece na cor média dela (nada fica preto); as miniaturas
esperam as fotos por até 4 segundos.

### Voz gravada

Os textos fixos são gravados antes com a Kokoro, uma voz neural de código aberto que roda localmente.
Nada é gerado no aparelho de quem usa. Para gravar outro ambiente, ou de novo depois de mudar uma frase:

```
python3 -m http.server 8767 &                                   # na pasta do app
ROOMS=kitchen,bathroom PORT=8767 OUT=/tmp/texts.json THREE_DIR=<node_modules/three> node tools/voice/extract.cjs
pip install kokoro "misaki[en]" soundfile                       # e o modelo en_core_web_sm do spaCy; ffmpeg e espeak-ng
python tools/voice/record.py /tmp/texts.json /tmp/clips kitchen bathroom
python tools/voice/pack.py   /tmp/texts.json /tmp/clips audio kitchen bathroom
```

`record.py` grava só o que é novo, porque cada clipe tem o nome do hash da voz e do texto.
Uma palavra pronunciada errado se corrige em `tools/voice/fixes.json`: em `texts`, o texto inteiro com a
pronúncia marcada (por exemplo `[read](/ɹˈid/) a book`); em `words`, uma palavra que a voz não conhece,
corrigida em todos os textos. Depois de corrigir, apague o clipe antigo para ele ser gravado de novo. O teste de unidade avisa quando um texto fixo de
um ambiente gravado ficou sem gravação.

### Repetição espaçada

Cada palavra guarda estabilidade, dificuldade, acertos, erros, dicas, tempo de resposta, confusões
com outras palavras e uma nota de 0 a 100 por etapa. A nota de cada tentativa é calculada (não
escolhida): erro = 1; acerto com dica, erro de digitação ou muito lento = 2; acerto = 3; rápido = 4.
Um acerto limpo numa etapa libera a próxima (a palavra chega à fala na 4ª revisão); depois, cada
revisão sorteia a etapa, puxando para a habilidade mais fraca. Revisões giram entre frases diferentes.

### Adicionar palavras ou ambientes

1. Palavras: edite `tools/vocab_source.txt` (formato descrito no topo do arquivo) e rode
   `python3 tools/build_vocab.py`. Para usar uma lista própria, basta substituir o
   conteúdo mantendo o formato; o resto do app se adapta. Um `*` no fim do objeto (ex.: `ba_floor*`)
   marca superfícies grandes (chão, parede, céu) e conjuntos espalhados (faróis, bancada): elas não
   viram exercício de foto fora do ambiente, porque a miniatura não mostraria nada reconhecível.
   O app também descarta sozinho a miniatura de algo muito grande (mais de 7 m) ou que ocupe menos
   de 2,5% do quadro (ímãs, tachinhas, varal de luzes); nesses casos o exercício usa uma frase.
   As formas parecidas que não contam como acerto (lamp para floor lamp, toast para bread) ficam em
   `tools/related_forms.txt`, com o que cada uma significa: o app explica e pede outra tentativa.
   O id de cada palavra vem do nome em inglês. Ao trocar o nome de uma palavra que já existe
   (refrigerator → fridge), registre o id antigo em `KEEP_ID`, em `tools/build_vocab.py`: assim o
   progresso salvo, o objeto 3D e as formas relacionadas continuam apontando para ela.
   Um `~` no fim do objeto (ex.: `ba_shampoo~`) marca o que só se distingue pelo rótulo (frascos, caixas,
   placas lisas): a figura aparece quando a palavra é ensinada, mas a pergunta "como se chama isto?"
   fora do ambiente usa uma frase. Hoje são 33 palavras.
   Peças cujo "todo" não é um objeto que as contém no modelo (as partes da cama) recebem
   `{ ctx: grupo }` em `R.add`; um objeto cuja palavra nomeia o conjunto (a cama) recebe `{ whole: grupo }`.
2. Ambiente novo: entrada em `js/rooms.js`, função construtora em `js/models.js` e palavras com
   `@ <id>` no arquivo de vocabulário. Depois, regenere `data/objects.json` (o teste e2e confere).

## Testes

```
node --test tests/unit.test.mjs        # SRS, correção de respostas e fala, dados do vocabulário, plano de hoje, "Já sei"
python3 -m http.server 8765 &          # na pasta do projeto
node tests/e2e.cjs                     # Playwright + Chromium com emulação de iPhone SE, 13 e 14 Pro Max
```

O teste e2e entra nos 13 ambientes, toca em todos os objetos e executa todas as ações, completa as
24 missões, testa comandos, roda sessões completas das 4 etapas (com microfone simulado), o modo
imersão, a ajuda de cada tela (e a abertura automática só na primeira visita), a faixa compacta da
missão e o painel recolhível, a persistência após recarregar e o caminho dentro do Claude (tutor, nuvem e ditado pelo
teclado, com as capacidades simuladas). Para rodar sem internet, aponte `THREE_DIR` para uma cópia
local do pacote npm `three@0.186.1`.

Limite honesto dos testes: rodam no Chromium com WebGL por software, emulando o tamanho e o toque
do iPhone. Não substituem um teste no Safari de um iPhone de verdade (WebKit, vozes e desempenho reais).
