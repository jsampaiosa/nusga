# 06 — Reconstruções por IA e prompts

## Sumário
1. Quando reconstruir (e quando não)
2. Ficha de precisão: pesquisar antes de gerar
3. Estrutura de prompt em 10 camadas
4. Bloco de estilo fixo ("style lock")
5. Modelos de prompt por tema
6. "Mesmo lugar através do tempo"
7. Continuidade entre planos
8. Fluxo de geração e orçamento
9. Checklist de artefatos
10. Rotulagem

---

## 1. Quando reconstruir (e quando não)

**Usos legítimos:**
- vida extinta e tempo profundo (dinossauros, Terra primitiva, megafauna);
- eventos históricos sem registro visual (cidades antigas, batalhas, cotidiano de outras épocas);
- lugares inacessíveis (núcleo da Terra, superfície de outro planeta, interior de uma célula);
- processos invisíveis (fotossíntese, sinapses, formação de estrelas);
- cenários hipotéticos ou futuros, assumidos como tal;
- situações humanas genéricas e anônimas em que filmar pessoas reais não é viável (sempre rotuladas).

**Não reconstruir:**
- pessoas reais identificáveis, vivas ou recentes;
- eventos reais recentes ou noticiosos (qualquer coisa que possa ser tomada como evidência);
- comportamento de espécies vivas que **existe filmado** e pode ser licenciado;
- qualquer imagem que, se capturada e compartilhada sem contexto, se passaria por registro autêntico de algo que não aconteceu (teste do print).

---

## 2. Ficha de precisão: pesquisar antes de gerar

Uma reconstrução bonita e errada é pior do que nenhuma. Para cada assunto reconstruído, preencha antes de escrever o prompt:

```
Assunto: Velociraptor mongoliensis
Sabemos (evidência direta): tamanho aproximado de um peru grande; penas (saliências de inserção de penas na ulna, Turner et al., 2007); garra em foice no segundo dedo do pé; ambiente desértico do Cretáceo Superior na atual Mongólia.
Inferimos (evidência indireta): postura; comportamento; padrão geral das penas por comparação com parentes.
Especulamos (sem evidência): cores, padrões, sons, comportamento social.
Erros populares a evitar: tamanho humano (o "raptor" dos filmes), pele escamosa sem penas, mãos com palmas viradas para baixo ("pronadas").
Fontes: [fact log F12–F15]
Rótulo: "Reconstrução artística. Cores e padrões são especulativos."
```

Para **reconstruções históricas**, a ficha cobre:
- período e região exatos (não "Roma antiga", e sim "Roma, c. 120 d.C.");
- roupas, cabelos, calçados e adornos por classe social;
- armas, armaduras e equipamentos do período (o legionário de 50 a.C. ≠ o de 300 d.C.);
- arquitetura, materiais e cores (templos antigos eram pintados; o mármore branco "limpo" é uma ideia moderna);
- tecnologia disponível (nada de estribos, papel, pólvora ou óculos onde ainda não existiam);
- diversidade real da população (impérios eram multiétnicos);
- fontes (arqueologia, iconografia de época, especialistas).

---

## 3. Estrutura de prompt em 10 camadas

Escreva os prompts em inglês (os modelos de geração respondem melhor) e em camadas, sempre na mesma ordem. Isso facilita revisar, comparar e manter a continuidade.

| # | Camada | O que especificar | Exemplo |
|---|---|---|---|
| 1 | **Gênero** | Tipo de filme e registro | `Natural history documentary footage, observational` |
| 2 | **Sujeito** | Espécie ou pessoa anônima, idade, traços precisos | `an adult common octopus (Octopus vulgaris), mottled brown skin` |
| 3 | **Ação** | **Uma** ação observável, verbo no presente, fisicamente plausível | `slowly crawls across a sandy seabed, then flattens and changes skin texture to match a rock` |
| 4 | **Ambiente** | Bioma, região, profundidade/altitude, estação, clima | `Mediterranean reef at 8 m depth, scattered rocks and seagrass` |
| 5 | **Câmera** | Plano, lente, altura, movimento, velocidade | `medium shot, 100mm macro lens feel, locked-off tripod, eye level with the animal` |
| 6 | **Luz** | Direção, qualidade, temperatura | `natural sunlight filtered through water, soft caustics, blue-green ambient light` |
| 7 | **Textura de captura** | Aspecto de câmera real | `shot on a cinema camera, natural motion blur, shallow depth of field, fine sensor noise` |
| 8 | **Cor** | Tratamento | `naturalistic color grade, true-to-life colors` |
| 9 | **Áudio** (modelos com som) | Só ambiente | `ambient underwater sound, soft bubbles, no music, no speech` |
| 10 | **Restrições** | O que não pode aparecer | `no text, no logos, no cartoon, no CGI look, no extra limbs, no fantasy elements` |

**Regras de ouro:**
- Uma ação por clipe; clipes curtos (4–8 s) são mais estáveis e mais fáceis de montar.
- Nomeie a espécie com nome científico e descreva os traços que a distinguem.
- Peça o "comportamento típico", nunca algo que a espécie não faz.
- Descreva a câmera como um diretor de fotografia descreveria.
- Não peça texto dentro da imagem; letterings entram na edição.
- Não use palavras que puxem estética de cinema de ação ou fantasia ("epic", "magical", "ultra-detailed 8K masterpiece").

---

## 4. Bloco de estilo fixo ("style lock")

Crie um parágrafo de estilo por projeto e **cole-o literalmente** em todos os prompts. Isso dá unidade visual ao vídeo.

**BBC (natureza):**
```
Style: premium natural history documentary, observational camera, authentic textures, physically accurate motion and scale, natural light, restrained naturalistic color grade, cinema camera look with natural motion blur. Not illustrated, not animated, no CGI look.
```

**Nat Geo (exploração e lugar):**
```
Style: high-end exploration documentary, crisp detail, strong natural contrast, sense of place and scale, physically accurate light and atmosphere, cinematic but realistic. Not illustrated, no CGI look.
```

**Cronológico (reconstrução histórica):**
```
Style: realistic historical reconstruction for a documentary, period-accurate clothing, architecture and materials, natural light, grounded and unglamorous, cinema camera look, naturalistic color. No film scratches, no sepia, no fake archival look, no text.
```

---

## 5. Modelos de prompt por tema

Substitua os campos entre colchetes. Acrescente o bloco de estilo do projeto ao final.

### 5.1 Comportamento animal (teleobjetiva)
```
Natural history documentary footage. A [age/sex] [species common name] ([scientific name]), [distinctive features], [single observable behavior typical of the species]. [Habitat, region, season, time of day]. Long-lens telephoto shot, 400mm feel, strong background compression, locked-off tripod at the animal's eye level, the animal stays in frame. [Light description]. Natural motion blur, shallow depth of field. Ambient sound of [habitat sounds], no music, no speech. No text, no extra limbs, no other species in frame.
```

### 5.2 Subaquático
```
Underwater documentary footage at [depth] m in [ocean/region]. [Species] [behavior]. Natural light fading with depth, blue-green water, suspended particles, soft caustics near the surface [or: artificial ROV lights, dark surroundings, below 1000 m]. Slow, steady camera drifting forward. Physically accurate fins/tentacle motion. No text, no fantasy creatures.
```

### 5.3 Macro
```
Macro documentary footage, 1:1 magnification. [Insect/plant/material] [action]. Extremely shallow depth of field, focus on [part], soft diffused light, natural background bokeh in [colors]. Locked-off. Accurate anatomy: [number of legs, wings, antennae etc.]. No text.
```

### 5.4 Abertura de mundo aérea
```
Aerial documentary establishing shot over [landscape, region], [time of day], [weather]. Drone slowly rising over [foreground obstacle] to reveal [main subject], smooth motion, 24mm wide feel. Atmospheric haze for depth, realistic scale. No text, no people unless [specified].
```

### 5.5 Time-lapse
```
Time-lapse documentary shot of [process: clouds over mountains / tide / stars rotating / fungus growing], locked-off camera, [duration compressed: hours/days]. Physically accurate motion, natural light changes from [x] to [y]. No text.
```

### 5.6 Cosmos (concepção artística, P6)
```
Scientific artist's concept for an astronomy documentary. [Object: exoplanet / nebula / black hole accretion disk], based on [mission/paper]. Single light source from [star], hard shadows, no atmosphere glow unless the planet has one, accurate relative scale noted as illustrative. Slow camera drift. Silent. No text, no lens flares unless physically motivated.
```

### 5.7 Paleoarte (P5)
```
Realistic paleontological reconstruction for a natural history documentary. [Species], [size relative to known object], [scientifically supported features: feathers/scales/posture], in [paleoenvironment, period, flora consistent with the era — e.g., no grass before it evolved]. [Behavior], observational long-lens camera, natural light. Style lock: premium natural history documentary. No modern animals, no text.
```
Atenção a anacronismos ecológicos: por exemplo, gramíneas só se tornaram comuns muito depois do auge de muitos dinossauros; confira a flora da era na ficha de precisão.

### 5.8 Cidade ou cena histórica (P5)
```
Realistic historical reconstruction of [place] in [exact year/period]. [Wide street scene / market / harbor], anonymous [social groups] in period-accurate clothing [details], [architecture and materials, painted surfaces if applicable], [time of day, weather]. Camera: slow gimbal walk at eye level, 35mm feel. Grounded, lived-in, not glamorous. No identifiable historical figures, no modern objects, no text, no fake archival look.
```

### 5.9 Corpo humano por dentro (P3/P5)
```
Scientific visualization for a documentary about the human body. [Structure: neuron / red blood cells in a capillary / alveoli], [process], styled like colorized electron microscopy [or: realistic endoscopic view], accurate relative scale, soft volumetric light, slow drift. Labeled in edit as visualization. No text, no gore.
```

### 5.10 Geologia e Terra primitiva (P5/P6)
```
Realistic reconstruction of early Earth, about [age] years ago: [volcanic landscape / young ocean / impact], [atmosphere color justified by research], [Moon appearing larger in the sky — closer at the time], wide shot, slow push-in. Physically plausible lava, smoke and water. Silent or deep ambient rumble. No text.
```

---

## 6. "Mesmo lugar através do tempo"

Dispositivo poderoso para o formato "do início até hoje": a câmera fica no mesmo ponto e o local muda de era a cada corte.

Método:
1. Defina um **enquadramento-mestre** fixo: `Locked-off wide shot from a low hill looking east over the river bend, 24mm, horizon at upper third.`
2. Repita esse texto **idêntico** em todos os prompts da série.
3. Mude apenas o bloco de época: `c. 1000 BCE: marshland, reed huts` → `c. 500 BCE: small walled town` → `c. 120 CE: dense imperial city, aqueduct in the distance` → `today: modern city`.
4. Se a ferramenta aceitar imagem de referência ou quadro inicial, use o quadro da era anterior como referência de composição.
5. Use o plano real de hoje (P1) como último quadro, de preferência filmado ou licenciado do mesmo ponto de vista.
6. Rotule a sequência como "Reconstrução artística" com a data de cada era na tela.

---

## 7. Continuidade entre planos

- **Ficha de personagem:** espécie, sexo, idade aparente, marcas, cicatrizes, cor; cole em todos os prompts daquele personagem.
- **Imagem de referência:** gere ou escolha um quadro-chave aprovado e use-o como referência (imagem para vídeo) nos planos seguintes.
- **Quadro inicial e final:** quando a ferramenta permitir, defina o primeiro e o último quadro para ligar planos.
- **Mesma luz, mesma hora:** não mude de manhã para entardecer dentro da mesma ação.
- **Mesma direção de tela:** se o animal sai pela direita, entra pela esquerda no plano seguinte.
- **Corte na ação:** termine o clipe no meio de um movimento e comece o próximo continuando-o; o olho perdoa pequenas diferenças.
- **Misture com real:** intercalar planos reais P2 de apoio (ambiente, detalhes) disfarça menos e informa mais do que uma sequência inteira sintética.
- Se a IA não mantiver a consistência, **reduza a exposição** do personagem sintético (planos mais curtos, mais distantes) em vez de insistir.

---

## 8. Fluxo de geração e orçamento

1. **Planeje antes de gastar:** liste todos os planos P5/P6 do storyboard, a duração de cada um e o modelo pretendido.
2. **Orce:** consulte o preço de cada geração na ferramenta e apresente o total ao usuário **antes** de gerar. Peça autorização explícita.
3. **Quadro-chave primeiro:** gere uma imagem fixa do plano, aprove composição e precisão, e só então gere o vídeo a partir dela (mais barato e controlável).
4. **Variações limitadas:** 2 a 4 tentativas por plano; se não funcionar, reescreva o prompt ou troque a estratégia (outro plano, imagem real, gráfico).
5. **Registre tudo** no cartão de prompt (`templates/prompt-card.md`): prompt final, modelo, configurações, semente (se houver), custo, tentativas, aprovação.
6. **Nunca entre em loop** de gerações sem limite. Pare, mostre ao usuário e decida junto.

---

## 9. Checklist de artefatos

Revise **cada clipe gerado quadro a quadro** nos trechos de movimento:

**Anatomia**
- [ ] Número correto de patas, dedos, nadadeiras, asas, olhos, tentáculos
- [ ] Marcha correta (a sequência de patas de quadrúpedes costuma sair errada)
- [ ] Olhos, dentes e mãos sem deformação
- [ ] Proporções da espécie corretas; sem "quimeras" (mistura de espécies)

**Física**
- [ ] Água, fogo, fumaça, poeira e areia se comportam de forma natural
- [ ] Peso e gravidade coerentes (nada flutua sem motivo)
- [ ] Sombras na direção da luz; reflexos coerentes
- [ ] Escala coerente entre elementos

**Estabilidade**
- [ ] Nada se transforma (objetos que viram outros, membros que surgem e somem)
- [ ] Fundo sem "derreter" ou deformar
- [ ] Sem cintilação (flicker) nem saltos de cor
- [ ] Sem loops visíveis de movimento

**Precisão**
- [ ] Espécie, habitat e região corretos (pinguins não vivem no Ártico com ursos-polares)
- [ ] Época correta (roupas, armas, arquitetura, tecnologia, flora)
- [ ] Nenhum texto ilegível, logotipo ou marca d'água inventada
- [ ] Nenhum rosto que lembre uma pessoa real específica

Qualquer falha visível = regenerar, cortar o trecho ou substituir. Não "torça para ninguém perceber".

---

## 10. Rotulagem

- **Texto:** "Reconstrução artística", "Cena recriada com IA", "Simulação baseada em [fonte]", "Concepção artística", "Cenário hipotético", "Visualização científica", "Colorizado digitalmente".
- **Posição:** canto inferior (esquerdo ou direito, fora das áreas de interface no vertical), tipografia discreta e legível, 2–3 s na primeira aparência de cada sequência sintética, e de novo se a sequência voltar após material real.
- **Narração:** em reconstruções extensas ou especulativas, diga também na voz ("É assim que os paleontólogos imaginam...").
- **Descrição do vídeo:** lista do que é reconstrução e em que se baseia.
- **Plataforma:** ative a declaração de conteúdo alterado ou sintético quando a plataforma exigir (veja `10-embalagem-publicacao-e-analise.md`).
- **Thumbnail:** se a thumbnail usar reconstrução, ela deve ser coerente com o vídeo e com a descrição; nunca uma imagem sintética apresentada como "foto real rara".
