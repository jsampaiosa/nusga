---
type: system
tags: [sistema, automacao]
created: {{DATE}}
---

# Automação

Motor: `{{STATE_DIR}}/engine` (Python, só biblioteca padrão). Estado local, logs, backups e índice: `{{STATE_DIR}}`.

## Pontos de entrada automáticos (Claude Code e Codex usam os mesmos)

| Evento | O que acontece |
|---|---|
| `SessionStart` | atualiza o índice (incremental), identifica/registra o projeto, injeta o contexto do projeto + preferências + decisões + conhecimento relacionado; dispara snapshot diário em segundo plano |
| `UserPromptSubmit` | busca o pedido no vault inteiro (entre projetos) e injeta só as notas relevantes ainda não mostradas na sessão |
| `Stop` | checkpoint de memória: se houve trabalho (arquivos alterados/ferramentas usadas) e nada foi registrado, pede ao agente que avalie e registre — uma vez por bloco de trabalho |
| `SessionEnd` | registra a sessão em `logs/sessions.jsonl` e atualiza a atividade recente do projeto |

## Ferramentas MCP (servidor `second-brain`)
`brain_search` · `brain_context` · `brain_read` · `brain_remember` · `brain_project_update` · `brain_deprecate` · `brain_status`

## Linha de comando
`python3 {{STATE_DIR}}/engine/brain_cli.py <comando>` — `search`, `context`, `remember`, `project`, `index`,
`doctor`, `backup`, `restore`, `diagnose`, `selftest`.

## Segurança
- Escrita atômica + lock entre processos (dois agentes ao mesmo tempo não corrompem notas).
- Toda alteração de arquivo existente guarda a versão anterior em `{{STATE_DIR}}/backups/versions/`.
- Snapshot zip diário do vault em `{{STATE_DIR}}/backups/snapshots/`.
- Segredos são removidos antes de qualquer gravação.
- Texto fora dos blocos `brain:auto` nunca é alterado pelo sistema.
