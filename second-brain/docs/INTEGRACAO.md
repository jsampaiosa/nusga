# Integração com Claude Code e Codex

Os dois agentes recebem as mesmas três camadas, todas apontando para o **mesmo motor** e o **mesmo vault**:

| Camada | Claude Code | Codex | Função |
|---|---|---|---|
| Hooks | `~/.claude/settings.json` → `hooks` | `~/.codex/hooks.json` | recuperação e checkpoint automáticos |
| MCP | `~/.claude.json` → `mcpServers.second-brain` (escopo usuário) | `~/.codex/config.toml` → `[mcp_servers.second-brain]` | ferramentas `brain_*` |
| Instruções globais | `~/.claude/CLAUDE.md` (bloco marcado) | `~/.codex/AGENTS.md` (bloco marcado) | protocolo: quando consultar e quando registrar |

Tudo é instalado no **nível do usuário** e vale para qualquer projeto em qualquer pasta. Os arquivos dos
projetos não são alterados.

## Hooks

O comando de cada hook é o mesmo para os dois agentes; só muda `--agent`:

```
"<python>" "~/.second-brain/engine/brain_cli.py" hook <Evento> --agent claude-code|codex
```

| Evento | Timeout (Claude / Codex) | Entrada usada | Saída |
|---|---|---|---|
| `SessionStart` | 30 s / 30 s | `session_id`, `cwd`, `source` | `hookSpecificOutput.additionalContext` com o contexto do projeto |
| `UserPromptSubmit` | 20 s / 20 s | `prompt`, `cwd` | `additionalContext` com as notas relevantes ao pedido |
| `Stop` | 20 s / 20 s | `transcript_path`, `stop_hook_active`, `cwd` | `{"decision":"block","reason":"<checkpoint>"}` uma vez por bloco de trabalho; vazio nos outros casos |
| `SessionEnd` | 15 s / 3 s | `reason` | nada (grava log e atividade) |

Garantias do executor de hooks (`brain/hooks.py::run`):
- **Nunca quebra o agente**: qualquer exceção é registrada em `logs/errors.log` e o hook sai com código 0 e
  sem saída. JSON inválido é tratado da mesma forma.
- `SECOND_BRAIN_DISABLE=1` desliga tudo na hora, sem desinstalar.
- O estado por sessão (`~/.second-brain/sessions/<id>.json`) guarda as notas já injetadas, a impressão digital
  do git e os checkpoints feitos. Estados com mais de 7 dias são limpos.

### Checkpoint do `Stop`: quando ele dispara

1. `stop_hook_active = true` → não faz nada (evita loop).
2. Não houve trabalho (git igual à base e menos de 3 ferramentas que alteram arquivos no transcript) →
   não faz nada. Uma conversa só de perguntas não gera checkpoint.
3. Houve trabalho, mas o agente já chamou `brain_remember`/`brain_project_update` para este projeto desde a
   base → não faz nada.
4. Senão → bloqueia **uma vez** com a instrução de avaliar e registrar, e atualiza a base. O próximo bloco de
   trabalho na mesma sessão pode gerar outro checkpoint.

O modelo pode concluir que não há nada a registrar e responder "🧠 Memória: nada novo". Isso é esperado e
evita lixo no vault.

### Diferenças do Codex

- **Revisão de confiança, feita uma única vez**: o Codex só executa hooks novos depois que você os aprova.
  Na primeira sessão do Codex depois da instalação, aceite a revisão de hooks (ou abra `/hooks`). Até lá,
  o MCP e o `AGENTS.md` funcionam, mas a recuperação e o checkpoint automáticos não. Nos testes usamos
  `--dangerously-bypass-hook-trust`, que **não** é recomendado no uso normal.
- O Codex limita o `SessionEnd` a poucos segundos; por isso o timeout é 3 s e o lock é tentado só por 1,5 s.
- O Codex adia ferramentas MCP atrás de `tool_search`. O modelo encontra `brain_remember` buscando
  "brain_remember"/"segundo cérebro", e o texto do checkpoint cita os nomes exatos para facilitar isso.
- `default_tools_approval_mode = "approve"` no bloco do `config.toml` evita que cada chamada `brain_*` peça
  aprovação. As ferramentas só leem e escrevem no vault, com as proteções descritas em ARQUITETURA.md.

## Servidor MCP `second-brain`

Transporte stdio, JSON-RPC 2.0, protocolos 2024-11-05 a 2025-11-25. Ferramentas:

| Ferramenta | Faz | Escreve? |
|---|---|---|
| `brain_search(query, project?, type?, limit?, include_inactive?)` | busca em todo o vault | não |
| `brain_context(cwd?, task?)` | contexto completo do projeto (+ tarefa) | não |
| `brain_read(path)` | lê uma nota; **recusa caminhos fora do vault** | não |
| `brain_remember(type, title, content, …)` | registra com dedup e redação de segredos | sim |
| `brain_project_update(status?, summary?, next_steps?, issues?, done?, stack?)` | atualiza o README e o TASKS do projeto | sim |
| `brain_deprecate(path, reason, superseded_by?)` | marca como desatualizada (não apaga) | sim |
| `brain_status()` | estatísticas e saúde | não |

A origem (`source`) de cada registro vem da variável `SECOND_BRAIN_AGENT`, definida na configuração de cada
agente (`claude-code` ou `codex`). Assim, cada nota informa quem a registrou.

## O que o instalador altera, exatamente

| Arquivo | Alteração | Como reverter |
|---|---|---|
| `~/.claude/settings.json` | acrescenta 4 handlers de hook (identificados por `brain_cli.py`) e `permissions.allow: mcp__second-brain` | `install.py --uninstall` remove só esses itens |
| `~/.claude.json` | `claude mcp add-json --scope user second-brain …`, ou edição JSON se o CLI não existir | idem |
| `~/.claude/CLAUDE.md` | bloco entre `<!-- second-brain:start -->` e `<!-- second-brain:end -->` | idem; o texto fora do bloco é preservado |
| `~/.codex/hooks.json` | 4 handlers | idem |
| `~/.codex/config.toml` | bloco entre `# >>> second-brain` e `# <<< second-brain <<<`, validado com `tomllib` antes de gravar | idem |
| `~/.codex/AGENTS.md` | bloco marcado | idem |
| `<vault>/SECOND-BRAIN/` | estrutura, templates e arquivos de sistema (não sobrescreve os que já existem) | é seu; apague se quiser |
| `~/.second-brain/` | motor, config, índice, logs, backups | `--uninstall --purge` remove o motor |

Antes de alterar qualquer um desses arquivos, uma cópia é salva em `~/.second-brain/backups/agent-configs/`.
A instalação é idempotente, então reinstalar atualiza sem duplicar. O motor é trocado de forma atômica
(`engine.new` → `engine`, com a versão anterior em `engine.prev`).

## Variáveis de ambiente

| Variável | Efeito |
|---|---|
| `SECOND_BRAIN_DISABLE=1` | desliga hooks e checkpoint (o MCP continua disponível) |
| `SECOND_BRAIN_VAULT=/caminho` | usa outro vault sem reinstalar |
| `SECOND_BRAIN_HOME=/caminho` | outra pasta de estado (padrão `~/.second-brain`) |
| `CLAUDE_CONFIG_DIR`, `CODEX_HOME` | respeitadas pelo instalador |

## Dependências

- Python 3.9 ou mais novo, **apenas biblioteca padrão**, com `sqlite3` e FTS5 (presente nas distribuições
  oficiais; sem FTS5, a busca usa um fallback mais lento). O `tomllib` do 3.11+ é usado só para validar o
  TOML do Codex e é opcional.
- Claude Code com suporte a hooks `SessionStart`, `UserPromptSubmit`, `Stop` e `SessionEnd` (testado: 2.1.337 e 2.1.346).
- Codex CLI com hooks (testado: 0.174.0).
- `git` (opcional; melhora a detecção de projeto e de trabalho feito).
- Obsidian não precisa estar aberto: o vault é lido direto do disco.
