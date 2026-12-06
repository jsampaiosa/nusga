# Exemplo completo — Short em estilo BBC: "O animal que não vê cores"

> Exemplo didático do Modo A (dossiê) para um Short de ~57 s. As fontes citadas existem, mas **refaça a checagem antes de publicar**: abra cada uma e confirme o trecho. O storyboard deste exemplo está em `exemplo-short-bbc-polvo_storyboard.csv`.

---

## 1. Briefing
- **Pergunta central:** como um animal que não enxerga cores consegue se camuflar tão bem?
- **Promessa:** mostrar o "como" (pele que funciona como tela) e o enigma que a ciência ainda discute.
- **Pagamento:** dois mecanismos confirmados (cromatóforos/papilas e células refletoras) + duas hipóteses + incerteza honesta.
- **Plataforma:** Shorts/Reels/TikTok, 9:16, ~57 s, pt-BR, legendas queimadas.
- **Escola:** BBC (personagem, imagem-assinatura, contenção). Apoio: Nat Geo (um diagrama com dado).
- **Narrador:** voz calorosa e pausada, presente, sem tom de "curiosidade de internet".
- **Planos obrigatórios:** abertura de mundo = recife visto de cima (logo depois do gancho, como é comum em Shorts); escala = polvo diante de um peixe predador; assinatura = mudança de cor e textura em close; final = olho do polvo em close.
- **Teto de reconstrução:** 0% (o tema tem filmagem real abundante; só diagramas P4).

## 2. Fact log (resumo)

| ID | Afirmação no roteiro | Fonte | Classificação |
|---|---|---|---|
| F01 | Os olhos do polvo têm um único tipo de fotorreceptor; por isso é considerado incapaz de distinguir cores | Marshall, N. J. & Messenger, J. B. (1996). *Colour-blind camouflage*. Nature 382: 408–409 | estabelecido |
| F02 | Cromatóforos (bolsas de pigmento controladas por músculos e nervos) mudam a cor da pele em menos de um segundo | Hanlon, R. T. & Messenger, J. B. *Cephalopod Behaviour*, 2ª ed., Cambridge University Press, 2018 | estabelecido |
| F03 | Papilas na pele alteram a textura | Hanlon & Messenger (2018) | estabelecido |
| F04 | Células refletoras (como leucóforos) refletem a luz do ambiente, ajudando a "copiar" tons sem enxergá-los | Hanlon & Messenger (2018) | estabelecido |
| F05 | A pele de *Octopus bimaculoides* responde à luz mesmo sem os olhos e expressa genes de fototransdução | Ramirez, M. D. & Oakley, T. H. (2015). J. Exp. Biol. 218: 1513–1520 | evidência recente / hipótese sobre o papel na camuflagem |
| F06 | Pupilas de formato incomum (em U, W ou haltere, nos cefalópodes) poderiam permitir discriminar cores pela aberração cromática | Stubbs, A. L. & Stubbs, C. W. (2016). PNAS 113(29): 8206–8211 | hipótese, debatida |
| F07 | O mecanismo completo de como polvos acertam as cores ainda não está resolvido | Síntese de F01–F06 | desconhecido |

**Armadilhas evitadas:** não dizer que a pele "enxerga" (F05 mostra resposta à luz, não visão); não afirmar F06 como fato; usar "polvo" de forma genérica e citar a espécie quando a imagem for específica.

## 3. Roteiro A/V

Estilo `short` (160 ppm). Verificação: `python3 scripts/narration_timing.py examples/exemplo-short-bbc-polvo_storyboard.csv --estilo short`.

| Bloco | Tempo | Imagem (o que se vê) | Procedência | Narração / som | Fato |
|---|---|---|---|---|---|
| 1 | 00:00–00:03 | Close: uma rocha coberta de algas... que pisca e vira um polvo | P2 | (tom: íntimo) Este animal não enxerga cores. | [F01] |
| 2 | 00:03–00:07 | O polvo muda de cor e textura de novo, em segundos | P2 | E, mesmo assim, faz *isto*. [pausa 1s] | — |
| 3 | 00:07–00:14 | Recife visto de cima → polvo atravessando areia aberta → peixe predador se aproxima | P2 | [SOM: bolhas, água] Em campo aberto, um polvo é uma refeição fácil. A defesa dele é desaparecer. | — |
| 4 | 00:14–00:21 | Macro: cromatóforos abrindo e fechando; polvo inteiro piscando | P2 | Milhares de bolsas de pigmento abrem e fecham em menos de um segundo. Como pixels. | [F02] |
| 5 | 00:21–00:27 | Macro: a pele se erguendo em relevo; o polvo vira "rocha com algas" | P2 | Músculos minúsculos erguem a pele em relevo. Não é só cor. *É textura.* | [F03] |
| 6 | 00:27–00:35 | Close do olho → diagrama: um único tipo de fotorreceptor | P2 + P4 | Mas o olho dele tem um único tipo de célula que capta luz. Ou seja: não vê cores. | [F01] |
| 7 | 00:35–00:42 | Close: pele clara refletindo os tons da rocha ao redor | P2 | Parte do truque são células que funcionam como espelhos e refletem as cores do próprio ambiente. | [F04] |
| 8 | 00:42–00:51 | Diagrama da pele (marcado "hipótese") → pupila real → diagrama da aberração cromática (marcado "hipótese") | P4 + P2 | Há duas hipóteses em debate. A pele dele reage à luz. E a pupila, de formato incomum, poderia separar as cores. | [F05] [F06] |
| 9 | 00:51–00:57 | O polvo recolhe-se numa fenda → close final do olho, imóvel; corte seco para preto | P2 | Ninguém sabe ao certo. [pausa 1s] Talvez ele não veja as cores. *Talvez sinta.* [TRILHA SAI] | [F07] |

**O que os scripts apontaram na primeira versão deste roteiro (e foi corrigido):** o bloco 6 tinha 22 palavras em 7 s (estourava 18%); o bloco 5 ocupava 100% do tempo; e o storyboard tinha uma linha por bloco, com média de 6,3 s por linha, o que escondia a decupagem real. A versão atual tem 20 planos (média de 2,9 s) e nenhum bloco estourando. A narração cobre ~78% do tempo, abaixo da faixa típica de Shorts (85–95%), **de propósito**: o estilo BBC deixa o gancho e o final respirarem.

**Registro de promessas:** "não enxerga cores, mas faz isto" (aberto em 00:03) → pago em 00:35–00:57 (mecanismos + hipóteses + incerteza).

**Por que funciona como BBC:** a imagem-assinatura vem primeiro, sem explicação; a narração só diz o que a imagem não diz; o final é uma incerteza honesta que amplia, não um resumo.

## 4. Plano de imagens reais
- Blocos 1–5, 7 e 9: filmagens reais (P2) de *Octopus vulgaris* ou espécie identificada, em bancos pagos ou acervos de institutos de biologia marinha. Conferir a espécie no metadado e com guia; registrar no `licencas.csv`.
- Se não houver macro de cromatóforos com licença acessível: contatar laboratórios de cefalópodes (muitos publicam vídeos de pesquisa) pedindo autorização para uso com crédito.
- Diagramas (blocos 6 e 8): produção própria, com base em F01, F05 e F06; fonte na descrição.
- **Nenhuma reconstrução por IA necessária.** Se um plano faltar, trocar por outro plano real, não por IA.

## 5. Som e trilha
- **Spotting:** 00:00–00:07 sem música, só água e um grave sutil (assombro); entra uma ideia musical delicada (piano e cordas em pizzicato) em 00:07; tensão leve em 00:07–00:14; abre em 00:34; some em 00:50 para o silêncio antes da última frase.
- **Ambiente:** submarino contínuo (rumor, bolhas, estalos de crustáceos).
- **Foley honesto:** deslizar de tentáculos na areia, apenas quando visível.
- **Mixagem:** voz em primeiro plano; música 18–22 dB abaixo; ≈ −14 LUFS, pico ≤ −1 dBTP.

## 6. Montagem e gráficos
- 20 planos, média de 2,9 s (dois ou três planos por bloco de narração); planos de 3 s no gancho e no final.
- Lettering no bloco 3: *Octopus vulgaris* · Mar Mediterrâneo (se for a espécie e o local reais da filmagem).
- Diagramas: traço branco simples sobre fundo azul profundo, animação em 1–2 s.
- Legendas queimadas no terço central, fora da zona inferior de interface.

## 7. Pacote de publicação
- **Títulos:**
  1. "O animal que não vê cores (e se camufla melhor que qualquer um)" — promessa: paradoxo + explicação.
  2. "Como o polvo copia cores que não consegue ver?" — promessa: mecanismo.
  3. "A ciência ainda não sabe como ele faz isso" — promessa: enigma (cumprida pelo final).
- **Capa:** close do polvo no meio da transformação (metade rocha, metade animal).
- **Descrição:** resumo + fontes F01–F06 + créditos das filmagens + "Diagramas elaborados pela produção".
- **Declaração de IA:** não se aplica (nenhum material sintético). Se a voz for sintética, informar na descrição.

## 8. Checklist (resumo)
- [x] Gancho verdadeiro e pago · [x] Hipóteses marcadas como hipóteses · [x] Sem P5/P6 · [x] Espécie conferida nos clipes (a fazer na aquisição) · [ ] Licenças registradas (pendente de aquisição) · [ ] Legendas revisadas
