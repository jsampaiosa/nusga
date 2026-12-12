# Operação: scripts, backups, recuperação, solução de problemas e limitações

Os comandos abaixo usam o atalho:

```bash
brain() { python3 ~/.second-brain/engine/brain_cli.py "$@"; }   # Windows: py %USERPROFILE%\.second-brain\engine\brain_cli.py
```

## Scripts / comandos

| Comando | Para quê |
|---|---|
| `brain search "automação de e-mail" [--project X] [--type decision] [--all]` | buscar no vault inteiro |
| `brain context [--cwd DIR] [--task "..."]` | ver exatamente o contexto que um agente receberia |
| `brain remember --type learning --title "…" --content "…"` | registrar manualmente (mesmas regras do MCP) |
| `brain deprecate <nota> --reason "…" [--superseded-by <nota>]` | marcar como desatualizada |
| `brain project scan ~/projetos` | registrar de uma vez todos os repositórios de uma pasta |
| `brain project update --status active --next "…" --issue "…"` | atualizar o estado do projeto atual |
| `brain index [--full]` | reindexar e regenerar os índices Markdown |
| `brain status` | estatísticas |
| `brain doctor [--fix]` | verificação de integridade (e correção) |
| `brain backup` | snapshot zip agora |
| `brain restore <nota> [--list] [--version N]` | voltar uma nota a uma versão anterior |
| `brain diagnose` | diagnóstico do ambiente (somente leitura) |
| `brain selftest` | testa hooks e MCP da instalação atual |

## Backups (três camadas)

1. **Versão por alteração**: antes de qualquer modificação feita pelo sistema numa nota existente, a versão
   anterior é copiada para `~/.second-brain/backups/versions/AAAA-MM-DD/<caminho>.<hora>.bak`.
   Retenção: 90 dias (`backup.keep_versions_days`).
2. **Snapshot diário**: zip do vault inteiro (exceto `.trash`, `.git`, `node_modules`, os arquivos `workspace*` do `.obsidian`, temporários e arquivos acima de 25 MB),
   disparado em segundo plano no primeiro `SessionStart` do dia, em `~/.second-brain/backups/snapshots/`.
   Mantém os 14 mais recentes. O `doctor` testa a integridade do zip mais recente.
3. **Configs dos agentes**: cópia de `settings.json`, `.claude.json`, `config.toml`, `hooks.json`,
   `CLAUDE.md` e `AGENTS.md` antes de cada instalação, em `~/.second-brain/backups/agent-configs/`.

> Os backups ficam na máquina local. Se o vault já é sincronizado (Obsidian Sync, iCloud, Git), essa
> sincronização continua sendo o backup externo; o Segundo Cérebro não envia nada para a rede.

## Recuperação

| Situação | O que acontece / o que fazer |
|---|---|
| Índice SQLite corrompido | detectado no próximo uso (`quick_check`), movido para `index.sqlite.corrupt-<data>` e reconstruído do vault **automaticamente** |
| Agente morreu no meio de uma escrita | a nota original continua íntegra (escrita atômica); o temporário `.<nome>.brain-tmp` é removido por `brain doctor --fix` |
| Lock órfão (processo morto) | detectado pelo PID morto ou pela idade e liberado automaticamente na próxima escrita |
| Nota sobrescrita por engano (pelo sistema ou por você) | `brain restore <nota> --list` e depois `brain restore <nota> [--version N]`; a versão atual também é guardada antes de restaurar |
| Arquivo de sistema apagado (`RULES.md` etc.) | `brain doctor --fix` recria (nunca sobrescreve o que existe) |
| Vault inteiro perdido | descompacte o último zip de `backups/snapshots/` |
| Atualização do motor deu errado | a versão anterior está em `~/.second-brain/engine.prev` |
| Quer desligar tudo agora | `export SECOND_BRAIN_DISABLE=1`, ou `python3 install.py --uninstall` (o vault fica intacto) |

## Logs

| Arquivo | Conteúdo |
|---|---|
| `~/.second-brain/logs/brain.log` | um JSON por evento: hooks, chamadas MCP, registros, fusões e tempos |
| `~/.second-brain/logs/errors.log` | exceções com traceback (o `doctor` avisa se houver erros recentes) |
| `~/.second-brain/logs/memory-ledger.jsonl` | todo registro de memória: quem, quando, projeto, nota |
| `~/.second-brain/logs/sessions.jsonl` | sessões encerradas: agente, projeto, duração, checkpoints |
| `<vault>/SECOND-BRAIN/00-SYSTEM/CHANGELOG.md` | histórico legível de tudo que o sistema criou ou alterou no vault |

## Solução de problemas

| Sintoma | Causa provável | Solução |
|---|---|---|
| Claude não mostra contexto do Segundo Cérebro | hooks não instalados ou Python mudou de lugar | `brain diagnose`; reinstale com `python3 install.py` |
| Codex não mostra contexto, mas as ferramentas `brain_*` existem | hooks ainda não aprovados na revisão de confiança | abra o Codex, aceite a revisão de hooks (ou `/hooks`) |
| `diagnose` avisa "Codex: recurso 'hooks' desativado" | recurso `hooks` desligado no Codex | `codex features enable hooks` ou `[features] hooks = true` no `config.toml` |
| Ferramentas `brain_*` ausentes | servidor MCP não registrado | `claude mcp list` / `codex mcp list`; reinstale |
| Agente pede checkpoint em toda resposta | não deveria acontecer (uma vez por bloco de trabalho) | veja `hook.stop` em `brain.log` (campos `changed`, `tools`, `wrote`) e abra um issue com o trecho |
| Resultados irrelevantes na busca | sinônimo ausente ou termo genérico | acrescente sinônimos em `00-SYSTEM/ALIASES.md`; marque notas velhas com `brain deprecate` |
| Contexto relevante não aparece | a nota não cobre termos suficientes do pedido | `brain search "<pedido>"` mostra pontuação e cobertura; acrescente tags e resumo à nota |
| Erro de permissão no vault | vault em pasta protegida ou sincronizador travando o arquivo | `brain doctor`; os erros ficam em `errors.log` e o agente segue funcionando |
| Hook lento | vault muito grande na primeira indexação | a primeira indexação é completa, as seguintes são incrementais; ajuste `index.exclude_dirs` em `~/.second-brain/config.json` |

## Limitações

Estas são limitações reais, documentadas para não haver surpresa:

1. **A execução no seu computador não foi feita por mim.** Esta sessão roda num container na nuvem, sem acesso
   ao seu disco nem ao seu vault, e nenhum computador estava conectado via Remote Control. O diagnóstico do
   seu ambiente real é o `python3 install.py --diagnose`, a primeira coisa a rodar. Todo o resto foi testado
   num ambiente isolado que simula o seu: HOME separado, registro do Obsidian, vault com notas pessoais e
   quatro projetos git.
2. **Codex testado com um modelo roteirizado.** O binário do Codex (0.174.0), os hooks, o MCP, o `tool_search`,
   o bloqueio do `Stop` e a execução de comandos são reais. O "modelo" é um servidor local que fala a API
   Responses, porque não havia chave da OpenAI disponível. Fica provado que o **encanamento** funciona; quão
   bem o GPT decide *o que* registrar só se verifica com o modelo real.
3. **Revisão de confiança dos hooks no Codex** é manual e única, uma regra de segurança do próprio Codex.
4. **Busca léxica, não semântica.** FTS5 + sinônimos + IDF. Sinônimos que não estão em `ALIASES.md` e
   paráfrases sem palavras em comum não são encontrados. Embeddings exigiriam dependências pesadas ou envio
   do vault a uma API; ficam como evolução opcional.
5. **O registro depende do modelo.** O sistema garante que o agente seja *lembrado* de registrar (checkpoint) e
   que o registro seja seguro (dedup, redação, backup). O que vale registrar é julgamento do modelo, e ele
   pode responder "nada novo".
6. **O checkpoint só detecta trabalho** que muda o repositório git ou usa ferramentas de edição ou shell.
   Uma conversa longa de planejamento sem arquivos alterados não gera checkpoint; as instruções globais
   pedem o registro nesses casos, mas sem garantia mecânica.
7. **Redação de segredos por padrões.** Pega formatos conhecidos (chaves de provedores, JWT, `password=`,
   URLs com senha, chaves privadas). Um segredo em formato livre ("a senha é banana123") pode passar; o
   `doctor` faz uma segunda varredura.
8. **Windows e macOS não foram executados.** O código usa `pathlib`, caminhos com `/`, aspas nos comandos e
   conhece o registro do Obsidian no macOS (`~/Library/Application Support/obsidian`) e no Windows
   (`%APPDATA%\obsidian`), mas os testes rodaram em Linux. No Windows, confira com `install.py --diagnose`
   e `brain selftest` logo após instalar.
9. **Notas com frontmatter complexo** (listas aninhadas, YAML multilinha) não são reescritas: o sistema só
   acrescenta ao corpo delas, para não arriscar corromper o YAML.
