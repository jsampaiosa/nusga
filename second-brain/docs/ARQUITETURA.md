# Arquitetura do Segundo Cérebro

> Uma única memória persistente, em Markdown no seu vault do Obsidian, compartilhada pelo Claude Code e
> pelo Codex. Os dois agentes leem e escrevem nas **mesmas notas**, pelo **mesmo motor**.

## 1. Visão geral

```
                    ┌──────────────── seu computador ─────────────────────────────────────┐
                    │                                                                     │
  Claude Code ──────┤ hooks (~/.claude/settings.json) ──┐                                 │
   + MCP second-brain (~/.claude.json)                  │                                 │
   + ~/.claude/CLAUDE.md (protocolo)                    ▼                                 │
                    │                       ~/.second-brain/engine/brain_cli.py            │
  Codex ────────────┤ hooks (~/.codex/hooks.json) ─────▶  (Python, só biblioteca padrão)   │
   + MCP second-brain (~/.codex/config.toml)            │                                 │
   + ~/.codex/AGENTS.md (protocolo)                     │                                 │
                    │              ┌────────────────────┼──────────────────────┐          │
                    │              ▼                    ▼                      ▼          │
                    │   índice SQLite FTS5     vault Obsidian (verdade)   estado local     │
                    │   ~/.second-brain/index  <vault>/SECOND-BRAIN/...   logs, backups,   │
                    │   (descartável,          + todas as suas notas      sessões, locks   │
                    │    reconstruível)          (lidas, nunca alteradas)                  │
                    └─────────────────────────────────────────────────────────────────────┘
```

Princípios:

1. **O vault é a fonte da verdade.** Tudo o que é conhecimento fica em Markdown legível, com frontmatter
   YAML, wikilinks e tags, e você pode editar à mão. O índice SQLite é um cache. Se for apagado ou
   corromper, é reconstruído sozinho.
2. **Um único motor, dois agentes.** Claude Code e Codex chamam o mesmo `brain_cli.py`, tanto nos hooks
   quanto no servidor MCP. A memória não é sincronizada entre os dois: é a mesma memória.
3. **Automação nos pontos de entrada e saída.** Os hooks recuperam o contexto antes de cada tarefa e pedem o
   registro depois dela, então você não precisa dizer "consulte" nem "registre".
4. **O modelo decide o que vale registrar; o motor garante como.** Deduplicação, redação de segredos,
   escrita atômica, backup de versão, índices e changelog ficam no código, não no prompt.
5. **Nada é destruído.** Suas notas existentes são só lidas. O sistema altera apenas as próprias notas e,
   nelas, apenas os blocos `<!-- brain:auto:... -->`. Toda alteração guarda a versão anterior.

## 2. Estrutura no vault

O instalador cria a pasta `SECOND-BRAIN/` dentro do vault (configurável com `--root`). Ele não move nem
renomeia nada que já exista. Suas pastas atuais continuam onde estão e são **indexadas e pesquisáveis**
do mesmo jeito.

```
<vault>/
├── (suas pastas e notas atuais — intocadas, mas indexadas)
└── SECOND-BRAIN/
    ├── 00-SYSTEM/        CORE, RULES, AUTOMATION, ALIASES, CHANGELOG
    │                     MASTER-INDEX, PROJECT-INDEX, DECISIONS-INDEX, KNOWLEDGE-INDEX, PREFERENCES (gerados)
    ├── 01-PROJECTS/<slug>/README.md, TASKS.md     (um por projeto, criado automaticamente)
    ├── 02-KNOWLEDGE/<DOMÍNIO>/                     DEVELOPMENT, AI-AGENTS, AUTOMATION, DATA, MARKETING, DESIGN, BUSINESS
    ├── 03-DECISIONS/AAAA-MM-DD-<slug>.md
    ├── 04-PREFERENCES/
    ├── 05-TOOLS/   06-SKILLS/   07-WORKFLOWS/
    ├── 08-LEARNINGS/AAAA-MM-DD-<slug>.md
    ├── 09-TEMPLATES/     modelos para uso manual (decisão, aprendizado, preferência, conhecimento, projeto)
    ├── 10-INBOX/         ideias e itens sem classificação
    └── 99-ARCHIVE/
```

### Frontmatter de uma nota de memória

```yaml
---
id: dec-20261207-usar-resend-para-e-mails-transacionais
type: decision
title: Usar Resend para e-mails transacionais
summary: Envio de e-mails transacionais via Resend com o domínio envios.nusga.com.br.
status: active            # ver taxonomia abaixo
confidence: high
domain: DEVELOPMENT
project: site-cliente-a
tags: [email, automacao]
created: 2026-12-07
updated: 2026-12-07
source: claude-code       # quem registrou: claude-code | codex | cli | você
evidence: 1               # quantas vezes foi confirmado de forma independente
supersedes: ""            # decisão anterior que esta substitui
---
```

### Taxonomia (fato × decisão × hipótese × sugestão × experimento × desatualizado)

| Tipo | Status | Significado |
|---|---|---|
| `learning` | `confirmed` · `hypothesis` · `experimental` · `outdated` | fato verificado · hipótese · experimento · desatualizado |
| `decision` | `active` · `proposed` · `superseded` · `reverted` | definitiva · sugestão · substituída · revertida |
| `preference` | `confirmed` · `candidate` · `retired` | declarada ou vista 2+ vezes · vista 1 vez · abandonada |
| `knowledge`, `tool`, `skill`, `workflow` | `confirmed`/`active` · `draft`/`evaluating` · `outdated`/`deprecated` | |

Os termos em português também são aceitos e convertidos: "hipótese", "sugestão", "experimento",
"definitiva", "obsoleta" e outros.

## 3. Recuperação (antes de cada tarefa)

| Momento | Mecanismo | O que entra no contexto do agente |
|---|---|---|
| Início da sessão | hook `SessionStart` | cartão do projeto (objetivo, status, stack, próximos passos, pendências), tarefas abertas, decisões e aprendizados do projeto, preferências confirmadas, decisões globais, **conhecimento relacionado de outros projetos** e itens na inbox; limite de 9.000 caracteres |
| Cada pedido | hook `UserPromptSubmit` | busca do próprio pedido no vault inteiro, com até 5 notas relevantes que ainda não foram mostradas na sessão, mais um alerta quando existe decisão ativa sobre o assunto; limite de 3.500 caracteres |
| Sob demanda | MCP `brain_search` / `brain_read` / `brain_context` | o agente aprofunda quando precisa |

### Como a relevância é calculada (`brain/search.py`)

1. **Termos**: o pedido é normalizado (sem acento, minúsculas, sem stopwords PT/EN) e as palavras-chave são extraídas.
2. **Expansão**: cada termo ganha variantes. Entram plurais, formas com e sem hífen ("e-mail" ↔ "email") e os
   sinônimos de `00-SYSTEM/ALIASES.md` (por exemplo "email ↔ smtp, resend, newsletter, mailchimp"), um arquivo que
   você pode editar.
3. **Candidatos**: SQLite FTS5 com BM25, ponderado por campo (título 6, tags 4, resumo 3, corpo 1).
4. **Cobertura ponderada por IDF**: uma nota só é aceita se cobrir uma fração mínima (34%) do *peso* do pedido.
   Termos raros no vault, como "resend", pesam mais que termos comuns, como "site". Isso evita trazer notas
   que só compartilham palavras genéricas.
5. **Pontuação**: `0,40·BM25 + 0,45·cobertura + 0,15·cobertura no título/tags`, multiplicada por reforços:
   - mesmo projeto: ×1,5;
   - decisão `active`, aprendizado ou preferência `confirmed`: ×1,2;
   - evidência ≥ 2: ×1,1;
   - recência: até ×1,25, com decaimento de ~4 meses.

   E por penalidades:
   - `99-ARCHIVE`: ×0,5;
   - confiança `low`: ×0,85;
   - inativas (`superseded`, `outdated`, `reverted`, `deprecated`, `retired`): ficam de fora, salvo se pedidas, e então ×0,4;
   - notas de sistema e templates: excluídas.
6. **Detalhe útil**: para as 3 primeiras notas, o contexto traz uma linha extra com o resto do conteúdo e, nas
   decisões, o "por quê" e as alternativas descartadas. Assim o agente sabe também o que **evitar**.
7. **Sem duplicar contexto**: notas já injetadas na sessão não são repetidas.

Exemplo real dos testes. O pedido "Estou desenvolvendo um novo site e preciso implementar uma automação de
e-mail", feito no projeto `novo-site`, retorna:
- a decisão "Usar Resend" do projeto `site-cliente-a`;
- a nota pessoal pré-existente `Diário/2026-11-30` (newsletter com n8n + Mailchimp);
- a nota `Ideias/automacao-email-brevo`, criada à mão no Obsidian.

> Limitação honesta: a busca é **léxica com expansão** (FTS5 + sinônimos + IDF), não semântica por
> embeddings. Ela funciona bem para termos técnicos e nomes de ferramentas, mas sinônimos que não estão em
> `ALIASES.md` não são inferidos. Ver [OPERACAO.md](OPERACAO.md#limitações).

## 4. Registro (depois de cada tarefa relevante)

### Quem decide o quê

| Etapa | Responsável |
|---|---|
| Perceber que houve trabalho | hook `Stop` (código): impressão digital do git (status, HEAD e mtimes) **ou** contagem estrutural de ferramentas que alteram arquivos no transcript |
| Perceber que já houve registro | `logs/memory-ledger.jsonl`: qualquer `brain_remember` ou `brain_project_update` do mesmo projeto desde o início do bloco |
| Pedir a avaliação | hook `Stop` bloqueia **uma vez por bloco de trabalho** com o "checkpoint automático"; respeita `stop_hook_active`, então não há loop |
| Decidir o que vale registrar e como classificar | o modelo (Claude ou Codex), seguindo `RULES.md` |
| Redação de segredos, deduplicação, fusão, IDs, links, índices, backup, changelog | o motor (código determinístico) |

### O que o `brain_remember` faz, nesta ordem

1. **Redige segredos** (padrões de chaves Anthropic, OpenAI, GitHub, AWS, Stripe, Slack, Google e HF; JWT;
   `Bearer`; chaves privadas; URLs com senha; atribuições `password=`, `api_key:` etc.). Se não sobrar nada
   além do segredo, recusa.
2. Detecta o projeto pelo diretório atual (git remote, raiz e marcadores).
3. **Procura duplicata**: título igual, ou similaridade de título e conteúdo por Jaccard e sobreposição
   com radicais. Decisões de projetos diferentes não são fundidas.
4. Se encontrar, **funde**:
   - `evidence +1`, `updated`, nova fonte;
   - uma seção "Atualização" só quando há conteúdo realmente novo (≥ 35% de novidade);
   - preferência `candidate` vira `confirmed` na 2ª evidência independente.
5. Senão, **cria** a nota na pasta do tipo, com frontmatter completo, wikilink para o projeto e as seções
   do tipo (decisão: Contexto / Decisão / Por quê / Alternativas descartadas / Consequências).
6. `supersedes`: a decisão antiga vira `superseded` com `superseded_by` (o histórico é preservado).
7. Atualiza o índice SQLite, os índices Markdown, o bloco "memoria" do README do projeto, o
   `CHANGELOG.md` e o ledger.

Tudo isso acontece sob lock de vault entre processos, com escrita atômica (arquivo temporário, `fsync` e
`os.replace`) e cópia da versão anterior em `~/.second-brain/backups/versions/`.

### Estado do projeto

`brain_project_update` atualiza o README do projeto: frontmatter (`status`, `summary`, `stack`) e o bloco
`estado` (objetivo, status, próximos passos, pendências). Também atualiza o `TASKS.md`, com checklist sem
duplicatas, em que itens concluídos são marcados. O hook `SessionEnd` mantém o bloco "atividade"
(sessões recentes por agente).

### Evolução contínua

- Preferências começam `candidate` e só viram `confirmed` com declaração explícita sua
  (`user_confirmed`) ou com 2 evidências independentes.
- Tentativas que falharam vão como `learning` com status `experimental`/`hypothesis`, nunca como `decision`.
- Mudança de decisão: nova decisão com `supersedes`. Informação velha: `brain_deprecate`. Nada é apagado.
- `CHANGELOG.md` e `logs/brain.log` registram toda alteração feita pelo sistema.

## 5. Por que esta arquitetura

| Alternativa avaliada | Por que não foi usada |
|---|---|
| Apenas instruções em CLAUDE.md/AGENTS.md ("sempre consulte o vault") | depende do modelo lembrar; sem garantia de recuperação nem de formato; não deduplica |
| Plugin do Obsidian / Local REST API | exige o Obsidian aberto; o vault é Markdown e pode ser lido direto, com mais robustez |
| Duas memórias sincronizadas (uma por agente) | conflitos e divergência; o pedido explícito era "uma única memória" |
| Banco vetorial / embeddings | dependências pesadas ou envio do vault a uma API externa (dado privado); fica como evolução opcional |
| Servidores MCP de terceiros para Obsidian | não fazem dedup, redação de segredos, backup nem checkpoint; mais superfície de risco |

Por isso o motor usa só a biblioteca padrão do Python 3.9+, sem `pip install`, sem rede e sem serviços
externos.
