# 11 — Controle de qualidade: gates e checklists

## Sumário
1. Severidade
2. As três passadas (e a passada no celular)
3. Gate 1 — Pesquisa
4. Gate 2 — Roteiro e narração
5. Gate 3 — Plano visual e procedência
6. Gate 4 — Reconstruções e IA
7. Gate 5 — Áudio
8. Gate 6 — Montagem, gráficos e legendas
9. Gate 7 — Direitos
10. Gate 8 — Ética
11. Gate 9 — Técnico e exportação
12. Gate 10 — Pacote de publicação
13. Formato do relatório de QA

---

## 1. Severidade

| Nível | Definição | Ação |
|---|---|---|
| **Bloqueante** | Erro factual central, imagem falsa ou enganosa, reconstrução sem rótulo, licença ausente, risco ético ou legal, áudio ininteligível | Não publica até corrigir |
| **Importante** | Erro factual secundário, artefato visível de IA, imagem que não corresponde bem à narração, legenda errada, mixagem desequilibrada | Corrigir antes de publicar, salvo decisão explícita do responsável |
| **Ajuste** | Ritmo, preferências estéticas, pequenas melhorias | Corrigir se houver tempo |

---

## 2. As três passadas (e a passada no celular)

Assista ao vídeo **inteiro**, do primeiro ao último quadro, não apenas ao storyboard.

1. **Passada do espectador** (sem pausar): onde fiquei entediado? onde fiquei confuso? o gancho funciona? o final fica na cabeça? anote os tempos.
2. **Passada do checador** (pausando a cada afirmação): cada frase factual bate com o fact log? cada imagem corresponde ao que é dito? cada número, data e nome está igual no áudio, na tela e na descrição?
3. **Passada do técnico:** artefatos, cortes, cor, áudio (cliques, níveis, ruído), legendas, rótulos, áreas seguras.
4. **Passada no celular:** tela pequena, alto-falante do celular, brilho médio. Os textos são legíveis? A voz é compreensível? A thumbnail funciona nesse tamanho?

**Teste do print:** pause em 10 quadros aleatórios. Algum deles, capturado e compartilhado sem contexto, poderia passar por registro autêntico de algo que não aconteceu? Se sim, rotule ou retire.

---

## 3. Gate 1 — Pesquisa
- [ ] Pergunta central definida em uma frase
- [ ] Toda afirmação factual tem linha no fact log com fonte aberta e lida
- [ ] Afirmações centrais com segunda fonte independente (ou ausência justificada)
- [ ] Classificação de evidência aplicada (estabelecido / recente / hipótese / controvérsia / desconhecido / lenda)
- [ ] Datas conferidas em tabela única de controle; convenção (a.C./d.C. ou AEC/EC) consistente
- [ ] Números conferidos; comparações de escala calculadas
- [ ] Superlativos com escopo e fonte
- [ ] Mitos comuns do tema verificados
- [ ] Nenhuma citação, especialista ou estatística inventada
- [ ] Afirmações não verificadas marcadas e comunicadas ao usuário

## 4. Gate 2 — Roteiro e narração
- [ ] O gancho é verdadeiro, está no fact log e é pago no vídeo
- [ ] Todos os laços abertos têm pagamento
- [ ] Cada bloco acrescenta informação nova
- [ ] Incerteza representada com honestidade
- [ ] Compreensível sem conhecimento prévio; termos técnicos explicados
- [ ] Densidade adequada à escola (rodar `scripts/narration_timing.py`)
- [ ] Nenhuma frase apenas descreve o que a imagem mostra
- [ ] Sem clichês da lista de `03-narracao-e-voz.md`
- [ ] Guia de pronúncia pronto e aplicado
- [ ] Final responde, amplia e fecha com imagem e linha fortes

## 5. Gate 3 — Plano visual e procedência
- [ ] Todo plano tem nível de procedência P1–P6 (rodar `scripts/storyboard_check.py`)
- [ ] Nenhum plano mostra espécie, lugar ou época diferente do narrado
- [ ] Quatro planos obrigatórios presentes (abertura de mundo, escala, assinatura, final)
- [ ] Cobertura de sequência suficiente (onde, quem, o quê, detalhe, reação, saída)
- [ ] Planos P5/P6 só onde não havia alternativa real razoável
- [ ] Imagens noturnas infravermelhas, telescópio em cores representativas e microscopia colorizada identificadas

## 6. Gate 4 — Reconstruções e IA
- [ ] Ficha de precisão preenchida para cada assunto reconstruído
- [ ] Checklist de artefatos (`06`, seção 9) aprovado plano a plano
- [ ] Precisão de época, espécie e habitat conferida
- [ ] Nenhuma pessoa real identificável gerada
- [ ] Nenhuma imagem sintética com aspecto falso de arquivo
- [ ] Rótulo na tela em todas as sequências P5/P6
- [ ] Cartões de prompt arquivados, com custo registrado

## 7. Gate 5 — Áudio
- [ ] Voz inteligível em todo o vídeo, inclusive no celular
- [ ] Pronúncias corretas
- [ ] Nenhum som sugere acontecimento inexistente
- [ ] Ambiente contínuo, sem buracos nos cortes
- [ ] Música abaixo da voz quando há narração; sem letra sob narração
- [ ] Loudness no alvo (≈ −14 LUFS integrado, pico ≤ −1 dBTP para plataformas online)
- [ ] Sem cliques, estouros ou ruídos

## 8. Gate 6 — Montagem, gráficos e legendas
- [ ] Imagem comprova ou explica a narração o tempo todo
- [ ] Nenhum plano repetido para fatos diferentes
- [ ] Ritmo adequado ao formato; respiros após informação densa
- [ ] Mapas com fonte, nomes de época corretos e sem espelhamento
- [ ] Linha do tempo coerente com a tabela de datas
- [ ] Gráficos com unidades, período e fonte; eixos honestos
- [ ] Letterings com grafia correta (nomes científicos em itálico)
- [ ] Legendas sincronizadas, revisadas, dentro do padrão (42 caracteres por linha, 2 linhas, ~17 cps)
- [ ] Textos fora das áreas de interface no vertical
- [ ] Cor consistente entre planos

## 9. Gate 7 — Direitos
- [ ] Todo ativo (imagem, vídeo, música, efeito, fonte tipográfica) no `licencas.csv`
- [ ] Licenças compatíveis com uso comercial, se o canal é monetizado (sem NC ou ND indevidos)
- [ ] Nenhuma marca d'água
- [ ] Créditos prontos no formato exigido
- [ ] Termos comerciais das ferramentas de IA conferidos (vídeo, voz, música)
- [ ] Nenhum elemento de marca de terceiros (logotipos, molduras, vinhetas)

## 10. Gate 8 — Ética
- [ ] Teste do print aprovado
- [ ] Bem-estar animal respeitado na origem do material
- [ ] Pessoas, povos e culturas retratados com dignidade e termos adequados
- [ ] Violência tratada com contenção; aviso de conteúdo sensível, se necessário
- [ ] Saúde sem orientação individual nem alarmismo
- [ ] Condições controladas ou cativeiro revelados quando importam

## 11. Gate 9 — Técnico e exportação
- [ ] Resolução, proporção, taxa de quadros e codec corretos para cada destino
- [ ] Sem trepidação por conversão de taxa de quadros
- [ ] Sem quadros pretos ou brancos indesejados no início e no fim
- [ ] Exportação de teste revisada
- [ ] Masters e stems arquivados
- [ ] Nomes de arquivo no padrão

## 12. Gate 10 — Pacote de publicação
- [ ] 3–5 títulos com promessa explicada; título escolhido cumpre a promessa
- [ ] Thumbnail honesta, legível no celular, sem marcas alheias
- [ ] Descrição com resumo, capítulos válidos, fontes, créditos e aviso de IA
- [ ] Declaração de conteúdo sintético na plataforma, quando aplicável
- [ ] Legendas enviadas
- [ ] Autorização explícita para publicar

---

## 13. Formato do relatório de QA

```
# QA — [título] — v[nn] — [data]

Resumo: [aprovado / aprovado com ressalvas / reprovado] — [n] bloqueantes, [n] importantes, [n] ajustes

| # | Tempo | Gate | Severidade | Problema | Correção proposta | Status |
|---|---|---|---|---|---|---|
| 1 | 02:14 | Pesquisa | Bloqueante | Narração diz "o maior polvo"; fonte fala "um dos maiores" | Reescrever: "um dos maiores" | aberto |
| 2 | 05:40 | IA | Importante | Lobo com cinco patas visíveis por 3 quadros | Regenerar ou cortar 0,2 s | corrigido |

Teste do print: [ok / problemas em ...]
Passada no celular: [observações]
```
