# Realistic Documentary Video — v2

Skill de produção de vídeos documentais realistas no padrão de três grandes escolas:

- **BBC (Natural History Unit):** história com protagonista, paciência observacional, narração contida, trilha temática, som íntimo, "a imagem que ninguém viu".
- **National Geographic:** explorador e cientista como personagens, mapa e lugar como narrativa, fotografia icônica, dados, "por que isso importa".
- **Cronológico longo, estilo Beginning To Now ("do início até hoje"):** espinha cronológica da origem ao presente, personagens históricos, mapas que mudam, fontes primárias com ressalvas, narração estável para sessões longas.

Serve para Shorts/Reels, vídeos de YouTube, mini-documentários e documentários longos sobre natureza, vida selvagem, oceanos, espaço, corpo humano, ciência, Terra, história, civilizações e evolução.

## O que mudou em relação à v1

| v1 | v2 |
|---|---|
| Regras gerais de realismo | **Escala de Procedência P1–P6** por plano, com rótulos e "teste do print" |
| Sem referência de estilo | **Três escolas** detalhadas (assinaturas, matriz de decisão, híbridos, engenharia reversa de referências, o que nunca copiar) |
| Fluxo em 11 passos | Fluxo com **gates** de aprovação, **4 modos de entrega** (dossiê, produção assistida, diagnóstico, série/canal) |
| Pesquisa básica | Hierarquia de fontes por área, fact log, classificação de evidência com linguagem correspondente, datas e cronologias, superlativos, vieses de fontes antigas, **tabela de mitos zumbis** |
| Estrutura narrativa genérica | **6 motores narrativos**, ficha de sequência, **beat sheets** (Short, YouTube, mini-doc, longo de 60–120 min), ganchos honestos, registro de promessas, ritmo em tempo profundo |
| Narração em 7 linhas | Persona e densidade por escola (ppm, % de tempo com voz), 12 regras de escrita para o ouvido com exemplos, marcação de roteiro, pronúncia, TTS, ética da voz |
| Direção visual resumida | Gramática de planos, lentes, movimento, luz, time-lapse/slow motion, **cobertura de 6 planos**, direção por tema, cor por escola, vertical |
| "Verificar licenças" | **Tabela de acervos** (NASA, ESA, ESO, NOAA, museus, bancos) com licença típica, conceitos de direito autoral (BR e EUA), verificação de procedência, tratamento de arquivo |
| Um prompt-base | **Ficha de precisão**, prompt em **10 camadas**, *style lock* por escola, **10 modelos de prompt** por tema, "mesmo lugar através do tempo", continuidade, orçamento, **checklist de artefatos** |
| Áudio básico | Foley honesto, ambientes por bioma e época, spotting de trilha, estilo musical por escola, alvos de loudness, stems |
| Montagem básica | Fluxo de montagem, princípios de corte, ritmo por formato, sistema gráfico (mapas, linha do tempo, dados), rótulos, padrões de legenda, exportação |
| — | **Ética** com casos reais que viraram lição (lemingues da Disney, pirâmides da Nat Geo, ursos de *Frozen Planet*, mocumentários) |
| Métricas genéricas | Fórmulas de título por escola, thumbnail honesta, capítulos, declaração de IA, **diagnóstico pela curva de retenção** |
| Checklist curto | **10 gates** de QA com severidade, três passadas + passada no celular |
| — | Ferramentas e pipeline (inclui mapa para o MCP do vidIQ, se disponível) + **10 receitas de ffmpeg testadas** |
| — | **9 modelos** de documento, **2 exemplos completos**, **2 scripts** de verificação |

## Estrutura

```
realistic-documentary-video/
├── SKILL.md                      # orquestrador: regras, procedência, fluxo com gates, modos, defaults
├── references/                   # lidas sob demanda, por etapa
│   ├── 00-escolas-de-estilo.md
│   ├── 01-pesquisa-e-verificacao.md
│   ├── 02-narrativa-e-estruturas.md
│   ├── 03-narracao-e-voz.md
│   ├── 04-direcao-visual-e-cinematografia.md
│   ├── 05-imagens-reais-arquivos-e-licencas.md
│   ├── 06-reconstrucoes-ia-e-prompts.md
│   ├── 07-som-trilha-e-mixagem.md
│   ├── 08-montagem-graficos-e-finalizacao.md
│   ├── 09-etica-e-padroes-editoriais.md
│   ├── 10-embalagem-publicacao-e-analise.md
│   ├── 11-qa-checklists.md
│   └── 12-ferramentas-e-pipeline.md
├── templates/                    # briefing, fact log, roteiro A/V, storyboard, licenças, cartão de prompt,
│                                 # bíblia do canal, descrição do YouTube, relatório pós-publicação
├── examples/
│   ├── exemplo-short-bbc-polvo.md (+ storyboard .csv)
│   └── exemplo-longo-cronologico-roma.md
└── scripts/
    ├── narration_timing.py       # duração da narração por bloco, cobertura de voz por estilo
    └── storyboard_check.py       # timecodes, procedência P1–P6, rótulos, licenças, % de reconstrução
```

## Instalação

- **Claude (app/web):** Configurações → Capacidades → Skills → enviar o arquivo `.zip`/`.skill` desta pasta.
- **Claude Code:** copie a pasta `realistic-documentary-video/` para `~/.claude/skills/` (pessoal) ou `.claude/skills/` (projeto).
- Outras plataformas: mantenha a pasta inteira; se o manifesto for diferente, adapte só os metadados, sem remover as regras de procedência, rotulagem e checagem.

## Como pedir

- "Faça um Short estilo BBC sobre como o camaleão muda de cor."
- "Quero um documentário de 90 minutos sobre o Império Asteca, do início até hoje, estilo Beginning To Now."
- "Roteiro de 12 minutos estilo National Geographic sobre o que existe no fundo da Fossa das Marianas."
- "Revise este roteiro e diga o que falta para parecer um documentário de verdade." (Modo C)
- "Monte a bíblia de um canal dark de história antiga." (Modo D)

## Scripts

```bash
python3 scripts/narration_timing.py roteiro-av.md --estilo bbc          # ou storyboard.csv; estilos: bbc, natgeo, cronologico, short
python3 scripts/storyboard_check.py storyboard.csv --formato short --teto-ia 0.3
```
Ambos usam só a biblioteca padrão do Python 3. Retornam código 1 quando há problema bloqueante (bloco que estoura o tempo; plano sem procedência, sem rótulo ou sem licença).

## Princípio central

Priorizar registros autênticos, rotular toda reconstrução, nunca inventar e nunca enganar o espectador em nada que importe. A confiança do público é o ativo mais valioso de um canal documental.
