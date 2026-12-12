# Relatório de testes de integração — Segundo Cérebro

- Data: 2026-12-12 15:07 · duração: 50s
- Claude Code: 2.1.346 (Claude Code) (modelo real) · Codex: codex-cli 0.174.0 (binário real; modelo roteirizado local)
- Python: 3.13.18 · ambiente isolado: HOME falso em `<WORK>`
- Resultado: **10/10 cenários passaram**

## 1. ✅ Claude Code inicia tarefa e recupera conhecimento do Obsidian (decisão de outro projeto)

```text
projeto: novo-site · resposta do Claude: 1. **Serviço:** Resend, que você escolheu para e-mails transacionais pela boa entregabilidade e pela API simples.
2. **Domínio:** a decisão registrada usa `envios.nusga.com.br`, mas ela é do projeto **site-cliente-a**, não do novo-site. Confirme se esse domínio vale aqui ou se este site precisa de um domínio próprio verificado no Resend.
3. **Evitar:** o SMTP do Gmail, que estourou o limite diário no Cliente A. O SendGrid também foi descartado porque o painel é confuso.
hooks registrados: ['hook.session_end', 'hook.session_start', 'hook.stop', 'hook.user_prompt', 'mcp.initialize', 'mcp.start', 'mcp.tools/list']
```

## 2. ✅ Codex inicia tarefa e recupera as mesmas informações

```text
saída do Codex: CONTEXTO RECEBIDO PELO MODELO (1 linha(s) com 'envios.nusga'):
- [[SECOND-BRAIN/03-DECISIONS/2026-12-12-usar-resend-para-e-mails-transacionais|Usar Resend para e-mails transacionais]] (decisão · active · projeto site-cliente-a) — Envio de e-mails transacionais (formulários, confirmações) via Resend com o domínio verificado envios.nusga.com.br.
hooks executados pelo Codex: [('SessionStart', 'Completed'), ('UserPromptSubmit', 'Completed'), ('Stop', 'Completed')]
contexto SessionStart entregue ao modelo: True · contexto do pedido: True · AGENTS.md: True
```

## 3. ✅ Claude Code conclui tarefa e registra aprendizado (modelo real, via MCP)

```text
testes do projeto após a correção: ok
notas novas do Claude: ['SECOND-BRAIN/08-LEARNINGS/2026-12-12-resend-retorna-422-com-reply-to-vazio.md']
hooks Stop: [{'changed': False, 'tools': 0, 'wrote': 0}, {'changed': True, 'tools': 3, 'wrote': 0}]
resposta final: 🧠 Memória: registrado o aprendizado "Resend retorna 422 com reply_to vazio" (só enviar `reply_to` quando houver endereço).
conteúdo:
---
id: lrn-20261212-resend-retorna-422-com-reply-to-vazio
type: learning
title: Resend retorna 422 com reply_to vazio
summary: A API do Resend responde 422 quando o campo reply_to é enviado como lista vazia.
status: confirmed
confidence: high
project: site-cliente-a
projects: [site-cliente-a]
tags: [resend, email, bugfix]
created: 2026-12-12
updated: 2026-12-12
source: claude-code
evidence: 1
---

# Resend retorna 422 com reply_to vazio

A API do Resend responde 422 quando o campo reply_to é enviado como lista vazia.
Só incluir reply_to no payload quando houver endereço (omitir a chave caso contrário).
Corrigido em email_service.py (build_payload) do site-cliente-a; testes em test_email_service.py cobrem os dois casos.

## Relacionado
- Projeto: [[SECOND-BRAIN/01-PROJECTS/site-cliente-a/README|site-cliente-a]]

## Evidências
- 2026-12-12 · claude-code · site-cliente-a: A API do Resend responde 422 quando o campo reply_to é enviado como lista vazia.

```

## 4. ✅ Codex recupera o aprendizado registrado pelo Claude

```text
nota do Claude: SECOND-BRAIN/08-LEARNINGS/2026-12-12-resend-retorna-422-com-reply-to-vazio (Resend retorna 422 com reply_to vazio)
saída do Codex (o que o modelo recebeu): CONTEXTO RECEBIDO PELO MODELO (1 linha(s) com 'second-brain/08-learnings/2026-12-12-resend-retorna-422-com-reply-to-vazio'):
- [[SECOND-BRAIN/08-LEARNINGS/2026-12-12-resend-retorna-422-com-reply-to-vazio|Resend retorna 422 com reply_to vazio]] (aprendizado · confirmed · projeto site-cliente-a) — A API do Resend responde 422 quando o campo reply_to é enviado como lista vazia.
```

## 5. ✅ Codex conclui tarefa (Stop → checkpoint → MCP) e o Claude Code recupera o registro

```text
fluxo no Codex: ['hook: Stop Blocked', 'mcp: second-brain/brain_remember (completed)', 'hook: Stop Completed']
nota criada pelo Codex: ['SECOND-BRAIN/08-LEARNINGS/2026-12-12-codex-gerar-relatorio-csv-com-cabecalho-fixo-evita-colunas.md']
resposta do Claude em outro projeto (dashboard-vendas): Grave um cabeçalho fixo (`data,valor,cliente`) antes das linhas. Sem ele, a planilha importava as colunas trocadas.
Esse aprendizado vem do projeto **relatorios**, não do dashboard-vendas, então confira se as colunas de vendas são as mesmas antes de reaproveitar.
```

## 6. ✅ Atualização de índices (Markdown + busca incremental)

```text
✔ decisão semeada no DECISIONS-INDEX
✔ aprendizado do Codex no KNOWLEDGE-INDEX
✔ aprendizado do Claude no KNOWLEDGE-INDEX
✔ 4 projetos no PROJECT-INDEX
✔ nota escrita à mão no Obsidian encontrada (índice incremental)
✔ busca do exemplo encontra decisão de outro projeto
✔ busca do exemplo encontra nota pessoal pré-existente (Diário)
busca do exemplo:
- [[SECOND-BRAIN/01-PROJECTS/novo-site/README|novo-site]] (projeto · active · projeto novo-site) — Landing page nova com formulário de contato.  [0.6339]
- [[SECOND-BRAIN/03-DECISIONS/2026-12-12-usar-resend-para-e-mails-transacionais|Usar Resend para e-mails transacionais]] (decisão · active · projeto site-cliente-a) — Envio de e-mails transacionais (formulários, confirmações) via Resend com o domínio verificado envios.nusga.com.br.  [0.5338]
- [[SECOND-BRAIN/01-PROJECTS/site-cliente-a/README|site-cliente-a]] (projeto · active · projeto site-cliente-a) — Site institucional com formulário de contato que envia e-mails.  [0.3767]
- [[Diário/2026-11-30|30/11]] (nota) — Ideia: newsletter semanal automatizada com n8n + Mailchimp para o canal do YouTube.  [0.2822]
- [[SECOND-BRAIN/08-LEARNINGS/2026-12-12-resend-retorna-422-com-reply-to-vazio|Resend retorna 422 com reply_to vazio]] (aprendizado · confirmed · projeto site-cliente-a) — A API do Resend responde 422 quando o campo reply_to é enviado como lista vazia.  [0.2605]
- [[Ideias/automacao-email-brevo|Automação de e-mail com Brevo]] (nota) — Testei o Brevo para sequências de boas-vindas; o plano grátis limita 300 e-mails/dia.  [0.2453]
```

## 7. ✅ Prevenção de duplicações

```text
notas em 08-LEARNINGS antes/depois: 2/2
resultados: [{"action": "merged", "path": "SECOND-BRAIN/08-LEARNINGS/2026-12-12-codex-gerar-relatorio-csv-com-cabecalho-fixo-evita-colunas.md", "title": "Codex: gerar relatório CSV com cabeçalho fixo evita colunas trocadas", "type": "learning", "status": "confirmed", "evidence": 2, "promoted": false, "novel_content_added": false}, {"action": "merged", "path": "SECOND-BRAIN/08-LEARNINGS/2026-12-12-codex-gerar-relatorio-csv-com-cabecalho-fixo-evita-colunas.md", "title": "Codex: gerar relatório CSV com cabeçalho fixo evita colunas trocadas", "type": "learning", "status": "confirmed", "evidence": 2, "promoted": false, "novel_content_added": false}]
```

## 8. ✅ Tratamento de erros

```text
✔ hook com JSON inválido: exit 0 e sem saída
✔ MCP: tipo inválido → isError (servidor continua)
✔ MCP: leitura fora do vault bloqueada
✔ MCP: ferramenta desconhecida → erro tratado
✔ vault inacessível: hook não quebra o agente
✔ 6 escritas concorrentes: todas gravadas, sem temporários
```

## 9. ✅ Recuperação após falha

```text
✔ índice corrompido: isolado e reconstruído, contexto entregue
✔ lock órfão (processo morto) não trava escritas
✔ doctor --fix remove temporário de escrita interrompida
✔ doctor valida snapshot zip
✔ restauração de nota sobrescrita por engano
✔ snapshot contém o vault (inclui notas pessoais)

restore: restaurado a partir de <WORK>/home/.second-brain/backups/versions/2026-12-12/SECOND-BRAIN/03-DECISIONS/2026-12-12-usar-resend-para-e-mails-transacionais.md.150749-187768.bak

doctor --fix:
[OK] vault: <WORK>/home/Obsidian/Cerebro
[OK] estrutura do Segundo Cérebro completa
[CORRIGIDO] 1 arquivo(s) temporário(s) de escrita interrompida removidos
[OK] índice: 26 notas (FTS5: sim; {'added': 0, 'updated': 26, 'removed': 0, 'total': 26})
[OK] nenhuma duplicata por título
[INFO] links internos não resolvidos: 1 (podem ser notas ainda não criadas)
[OK] nenhum segredo detectado nas notas
[OK] último snapshot: vault-20261212-150659.zip (0.0 dias)
[OK] snapshot íntegro
[AVISO] 1 erro(s) registrados em <WORK>/home/.second-brain/logs/errors.log nos últimos 7 dias
[OK] motor instalado: <WORK>/home/.second-brain/engine/brain_cli.py (ok)
[OK] Claude Code: hooks do Segundo Cérebro em ['SessionEnd', 'SessionStart', 'Stop', 'UserPromptSubmit']
[OK] Claude Code: MCP 'second-brain' registrado em <WORK>/home/.claude.json
[OK] Codex: hooks do Segundo Cérebro em ['SessionEnd', 'SessionStart', 'Stop', 'UserPromptSubmit']
[OK] Codex: MCP 'second-brain' configurado em <WORK>/home/.codex/config.toml
[CORRIGIDO] índices em Markdown regenerados
```

## 10. ✅ Informações sensíveis excluídas do registro

```text
✔ nota gravada sem nenhum dos 3 segredos
✔ marcadores [REDACTED] presentes
✔ prompt com chave não vazou para o vault/logs/estado
✔ doctor não encontra segredos no vault
vazamentos: nenhum
trecho da nota:
# Configuração do deploy do dashboard

Deploy configurado. ANTHROPIC_API_KEY=[REDACTED:anthropic_key] token do GitHub [REDACTED:github_token] e password=[REDACTED] no servidor. O importante: variáveis ficam no painel do host, não no repo.

## Relacionado
- Projeto: [[SECOND-BRAIN/01-PROJECTS/dashboard-vendas/README|dashboard-vendas]]

## Evidências
- 2026-12-12 · claude-code · dashboard-vendas: Deploy configurado. ANTHROPIC_API_KEY=[REDACTED:anthropic_key] token do GitHub [REDACTED:github_token]
```
