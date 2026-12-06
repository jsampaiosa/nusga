# 03 — Narração e voz

## Sumário
1. A narração serve à imagem
2. Persona do narrador por escola
3. Densidade: quanto falar
4. Escrever para o ouvido: regras com exemplos
5. Clichês a eliminar
6. Tempo verbal e ponto de vista
7. Marcação do roteiro de narração
8. Guia de pronúncia
9. Gravação humana
10. Voz sintética (TTS)
11. Narração para vídeos longos
12. Ética da voz

---

## 1. A narração serve à imagem

A pergunta para cada frase: **o que esta frase acrescenta que a imagem e o som não conseguem dizer sozinhos?** Contexto, risco, tempo, um número, uma causa, uma consequência, uma virada. Se a frase só descreve o que está na tela, corte.

- Ruim: "Aqui vemos um polvo se movendo pelo fundo do mar."
- Bom: "Em campo aberto, ela é uma refeição fácil."

A boa narração também sabe **calar**. O silêncio antes de uma revelação aumenta o impacto dela.

---

## 2. Persona do narrador por escola

| Escola | Persona | Exemplo de tom |
|---|---|---|
| **BBC** | Observador caloroso, sábio, discreto. Não se coloca no centro. Humor seco ocasional | "Para um polvo, a melhor forma de se esconder é virar outra coisa." |
| **Nat Geo** | Guia curioso, quase um companheiro de expedição. Faz perguntas, convida | "Para entender o que aconteceu aqui, precisamos descer quatro mil metros." |
| **Cronológico** | Historiador contador de histórias. Sereno, seguro, cadência estável | "No inverno de 410, os portões da cidade se abriram. E Roma descobriu que não era eterna." |

Escreva um parágrafo de persona no briefing ou na bíblia do canal: idade aparente da voz, timbre, ritmo, nível de formalidade, se usa "você" ou "nós", se usa humor. Descreva qualidades da voz, nunca "igual ao narrador X".

---

## 3. Densidade: quanto falar

Heurísticas iniciais (calibre com leitura de teste):

| Formato / escola | Palavras por minuto quando fala | % do tempo com narração |
|---|---|---|
| BBC observacional | 100–120 | 40–65% |
| Nat Geo explicativo | 130–150 | 65–85% |
| Cronológico longo | 130–145 | 80–90% |
| Short / Reel | 150–170 | ~90% |

Como calcular a duração de um texto: `palavras ÷ ppm = minutos`. Um bloco de 120 palavras a 130 ppm ocupa cerca de 55 segundos de fala. Some as pausas marcadas.

Use `scripts/narration_timing.py` para conferir se cada bloco cabe no tempo de imagem planejado.

**Sinal de excesso:** se a narração ocupa mais de 90% do tempo num vídeo de natureza, a imagem não tem espaço para emocionar. Corte texto, não acelere a voz.

---

## 4. Escrever para o ouvido: regras com exemplos

1. **Uma ideia por frase.**
   - Ruim: "O polvo, que é um molusco cefalópode da ordem Octopoda, tem três corações e sangue azul devido à hemocianina."
   - Bom: "O polvo tem três corações. E sangue azul."

2. **Palavra forte no fim da frase.** O ouvido guarda o final.
   - Ruim: "A extinção dos dinossauros foi causada, segundo a maioria dos cientistas, por um asteroide."
   - Bom: "Para a maioria dos cientistas, o culpado veio do espaço: um asteroide."

3. **Concreto antes do abstrato.**
   - Ruim: "A pressão exercida no fundo oceânico é extrema."
   - Bom: "A quatro mil metros, a água aperta cada centímetro quadrado do corpo com uns quatrocentos quilos. É como equilibrar um piano de cauda na ponta do dedo."  *(conta registrada no fact log antes de usar: ~400 atm ≈ 413 kgf/cm²)*

4. **Termo técnico com tradução imediata.**
   - "Ela usa os cromatóforos, pequenas bolsas de pigmento na pele, como pixels."

5. **Números para falar, não para ler.**
   - "Quatro vírgula cinco bilhões de anos" escrito como "cerca de 4,5 bilhões de anos"; nunca "4.500.000.000".
   - Evite mais de um número por frase.

6. **Varie o comprimento das frases.** Duas médias, uma curta. A curta bate.

7. **Ritmo de três** para listas e clímax: "Sem luz. Sem calor. Sem pressa."

8. **Pergunta retórica com moderação.** Uma por bloco, no máximo, e sempre respondida.

9. **Diga o que se sabe, não o que se supõe.** Em imagem P2 ou P5, não afirme fatos individuais ("ela não come há quatro dias") que você não sabe sobre aquele animal. Fale da espécie ("Nesta época do ano, as fêmeas podem passar dias sem comer").

10. **Atribuição natural.** "Segundo arqueólogos que escavaram o local..." em vez de "de acordo com estudos".

11. **Nomes difíceis:** apresente uma vez com contexto e depois use uma forma curta ("o imperador Diocleciano"... "Diocleciano").

12. **Não leia a tela.** Se um lettering mostra "117 d.C.", a narração pode dizer "no auge do império", não repetir a data.

---

## 5. Clichês a eliminar

- "Desde os primórdios da humanidade..."
- "Neste vídeo, vamos falar sobre..."
- "Prepare-se para se surpreender."
- "Você não vai acreditar..."
- "Um dos maiores mistérios da ciência" (a menos que seja verdade e haja fonte)
- "A natureza é incrível."
- "Uma verdadeira obra-prima da evolução" (a evolução não planeja)
- "Até os dias de hoje" repetido ao fim de cada bloco
- "Será?" como ponte
- "Literalmente" sem sentido literal
- Superlativos em série

---

## 6. Tempo verbal e ponto de vista

- **BBC:** presente contínuo da observação ("Ela avança. O peixe ainda não a viu.").
- **Nat Geo:** presente para o que está na tela, passado para a história da descoberta.
- **Cronológico:** passado como base; **presente histórico** nos momentos de virada para dar imediatismo ("É agosto de 410. Os godos estão nos portões.").
- **"Você"** funciona em escala e corpo humano ("Neste momento, seu coração..."); **"nós"** funciona em descoberta coletiva ("O que encontramos mudou tudo"). Mantenha a escolha consistente.

---

## 7. Marcação do roteiro de narração

Use estas marcas no roteiro A/V e no texto entregue ao narrador ou à ferramenta de voz:

| Marca | Significado |
|---|---|
| `[pausa 1s]`, `[pausa 3s]` | Silêncio de narração (a imagem e a trilha continuam) |
| `*palavra*` | Ênfase |
| `/pro-NÚN-cia/` | Pronúncia com sílaba tônica em maiúsculas |
| `(tom: íntimo)` | Direção de interpretação |
| `[SOBE TRILHA]`, `[TRILHA SAI]` | Pontos de música (para o editor) |
| `[SOM: ondas]` | Som de destaque sem narração |
| `[F07]` | Referência ao fact log |

Exemplo:
```
(tom: íntimo, devagar)
Em campo aberto, ela é uma refeição fácil. [pausa 2s]
[SOM: peixe se aproximando]
Então ela faz o que nenhum outro animal deste recife consegue. [pausa 1s]
*Vira pedra.* [F03]
[SOBE TRILHA]
```

---

## 8. Guia de pronúncia

Monte um guia por vídeo (ou uma bíblia de pronúncia por canal) antes de gravar:

| Termo | Pronúncia (pt-BR) | Observação |
|---|---|---|
| *Octopus vulgaris* | /oc-to-PUS vul-GA-ris/ | Nome científico: falar uma vez; em tela, itálico |
| Fernandina | /fer-nan-DI-na/ | Ilha de Galápagos |
| Diocleciano | /di-o-cle-ci-A-no/ | |
| Chicxulub | /tchic-shu-LUB/ | Cratera no México, de origem maia |

Regras:
- Nomes científicos em latim: pronúncia aportuguesada consistente, sílaba tônica conferida.
- Lugares estrangeiros: forma usada em português, se existir (Pequim, Londres); senão, aproxime da pronúncia local.
- Nomes indígenas e de povos: pesquise a pronúncia correta; quando possível, use a autodenominação do povo.
- Teste os termos difíceis isoladamente na ferramenta de voz antes de gerar o texto inteiro.

---

## 9. Gravação humana

- Ambiente silencioso e "morto" (sem eco): armário de roupas funciona melhor que sala vazia.
- Microfone a 15–25 cm, levemente fora do eixo para evitar estalos de "p" e "b"; use pop filter.
- Picos em torno de −12 a −6 dBFS na gravação; nunca clipar.
- Grave 3 segundos de silêncio do ambiente (room tone) para a edição.
- Grave por parágrafos, com 2 tomadas dos trechos importantes.
- Beba água; evite laticínios antes de gravar; leia o texto em voz alta antes.
- Direção: "fale para uma pessoa, não para uma plateia".

---

## 10. Voz sintética (TTS)

- **Escolha de voz:** teste 3 vozes com o mesmo parágrafo (um trecho calmo e um trecho de tensão) e escolha pela naturalidade, não pela "voz de trailer".
- **Estabilidade versus expressividade:** narração documental pede estabilidade alta e expressividade moderada; ajuste os controles da ferramenta.
- **Gere por parágrafos ou blocos**, não o roteiro inteiro de uma vez; fica mais fácil regenerar só o trecho problemático.
- **Pontuação dirige a voz:** vírgulas e pontos criam pausas; reticências podem soar artificiais; travessões variam por ferramenta.
- **Pausas longas** são melhores na edição (cortar e espaçar) do que no texto.
- **Consistência:** mesma voz, mesmas configurações e mesmo modelo no vídeo inteiro; ao regenerar um trecho dias depois, compare o timbre.
- **Revisão auditiva obrigatória:** palavras engolidas, entonação de pergunta errada, números lidos de forma estranha, nomes estrangeiros. Corrija reescrevendo foneticamente o termo no texto enviado à ferramenta, se necessário.
- **Declaração:** quando a plataforma exigir, declare voz sintética. Na descrição, uma linha basta: "Narração gerada com voz sintética."

---

## 11. Narração para vídeos longos

- **Energia por capítulo:** varie levemente a intensidade (capítulo de batalha mais tenso, capítulo de cotidiano mais leve), mantendo o timbre e o volume estáveis.
- **Recapitulações** de 1 a 3 frases no início de capítulos.
- **Reapresente personagens** que sumiram há mais de 10 minutos ("Constantino, o jovem general que vimos no capítulo anterior...").
- **Datas faladas com âncora:** "em 476, quase mil anos depois da fundação lendária".
- **Evite tiques repetidos** ("Mas isso não era tudo", "E foi assim que...") ao longo de uma hora; faça uma busca no texto por frases repetidas.
- **Fadiga do ouvinte:** a cada 8–12 minutos, um momento sem voz (mapa animado, música, paisagem) dá descanso.

---

## 12. Ética da voz

- Nunca clone a voz de uma pessoa real sem consentimento expresso e documentado, e nunca clone narradores famosos.
- Nunca coloque palavras na boca de pessoas reais, vivas ou mortas, com voz sintética que imite a delas. Para citar uma figura histórica, use a voz do narrador com atribuição clara ("Augusto escreveu, em suas *Res Gestae*: ...").
- Leituras dramatizadas de documentos históricos com outra voz são aceitáveis se ficar claro que é uma leitura (rótulo "leitura dramatizada" ou indicação na narração) e se a voz não imitar a pessoa.
