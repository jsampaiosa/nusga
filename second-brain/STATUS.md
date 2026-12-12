# STATUS: o que foi implementado e o que foi comprovado

Data: 2026-12-12 · motor 1.0.0 · branch `claude/obsidian-autonomous-second-brain-86fhcm`

Legenda:
- ✅ **comprovado**: executado com evidência (teste automatizado e/ou execução real).
- 🟡 **implementado, sem prova completa**: o código existe, mas faltou executar no ambiente real.
- ❌ **não feito**.

## Contexto honesto da execução

Esta sessão roda num **container na nuvem**, não no seu computador. Não havia acesso ao seu disco, ao seu
vault nem às suas configs do Claude e do Codex, e nenhum computador estava conectado via Remote Control
(`list_computer_folders` vazio). Por isso:

- A **Fase 1 (diagnóstico)** do seu ambiente real virou uma ferramenta: `python3 install.py --diagnose`.
  Ela é somente leitura e lista os vaults registrados no Obsidian, o tamanho e a estrutura do vault, o
  Claude Code e o Codex (versões, configs, hooks, MCP, recurso de hooks), o Python, o FTS5 e os avisos.
  No container, o diagnóstico confirmou Python 3.13, SQLite com FTS5, Claude Code 2.1.337/2.1.346 e Codex 0.174.0,
  e nenhum vault.
- Toda a validação foi feita num **ambiente isolado que reproduz o seu**:
  - HOME separado, com o registro do Obsidian (`obsidian.json`);
  - um vault com notas pessoais pré-existentes (`Diário/…`, `Ideias/…`);
  - quatro repositórios git (Next.js com Resend, Astro, Python e Streamlit);
  - instalação feita pelo mesmo `install.py` que você vai rodar.
- **Claude Code**: binário real, modelo real (`claude -p`).
- **Codex**: binário real 0.174.0, com hooks reais, MCP real, `tool_search` real, bloqueio de `Stop` real e
  execução de comando real. O **modelo** é um servidor local roteirizado que fala a API Responses, porque não
  havia chave da OpenAI aqui. Isso prova o encanamento do Codex; não prova a qualidade de julgamento do GPT.

## Resultado dos testes

| Suíte | Resultado |
|---|---|
| Unitários e de componentes (`tests/test_brain.py`) | ✅ **36/36** |
| Ponta a ponta, 10 cenários exigidos (`tests/integration/run_integration.py`) | ✅ **10/10** (3 execuções completas; a 1ª teve 9/10 por um defeito no próprio teste de concorrência, corrigido abaixo; a 2ª e a 3ª deram 10/10) · relatório: [tests/integration/REPORT.md](tests/integration/REPORT.md) |
| Self-test pós-instalação (`brain selftest`) | ✅ hooks (4 eventos + entrada inválida) e MCP (7 ferramentas) |
| Desempenho: vault sintético de 3.000 notas (12 MB) | ✅ indexação completa 4,8 s · `SessionStart` 0,34 s · `UserPromptSubmit` 0,24 s · `Stop` 0,07 s · busca 0,24 s |

### Os 10 cenários exigidos

| # | Cenário | Como foi provado | Resultado |
|---|---|---|---|
| 1 | Claude inicia tarefa e recupera do Obsidian | `claude -p` no projeto `novo-site` pergunta qual serviço e domínio de e-mail usar. A resposta trouxe **Resend + envios.nusga.com.br** (decisão registrada em **outro** projeto), o que **evitar** (SMTP do Gmail, SendGrid) e o alerta de que a decisão é de outro projeto | ✅ |
| 2 | Codex recupera as mesmas informações | requisições capturadas mostram que o modelo do Codex recebeu `AGENTS.md`, o contexto de `SessionStart` e o contexto do pedido com a mesma decisão | ✅ |
| 3 | Claude conclui tarefa e registra aprendizado | `claude -p` corrige um bug real (Resend 422 com `reply_to` vazio) e os testes do projeto passam. A nota `08-LEARNINGS/…resend-retorna-422-com-reply-to-vazio.md` foi criada via MCP, com `source: claude-code` e `project: site-cliente-a`. Nas execuções, o Claude registrou tanto depois do checkpoint do `Stop` quanto por iniciativa própria (o `Stop` detectou e não pediu de novo) | ✅ |
| 4 | Codex recupera o aprendizado do Claude | sessão do Codex em **outro** projeto recebe essa nota no contexto do pedido | ✅ |
| 5 | Codex registra e Claude recupera | Codex executa um comando real, o `Stop` bloqueia com o checkpoint, o Codex chama `tool_search` e depois `second-brain/brain_remember`, e o segundo `Stop` libera. Em seguida, `claude -p` no projeto `dashboard-vendas` responde usando esse aprendizado | ✅ |
| 6 | Atualização de índices | os índices Markdown (`DECISIONS`, `KNOWLEDGE`, `PROJECT`) contêm as notas novas. Uma nota criada **à mão** no Obsidian aparece na busca seguinte (índice incremental). A busca do exemplo "novo site + automação de e-mail" encontra a decisão de outro projeto, a nota pessoal do Diário e a nota manual | ✅ |
| 7 | Deduplicação | dois `brain_remember` equivalentes via MCP resultam em fusão (`merged`, evidência +1) e nenhuma nota nova | ✅ |
| 8 | Tratamento de erros | hook com JSON inválido sai com código 0 e sem saída; MCP com tipo inválido, caminho fora do vault ou ferramenta inexistente retorna `isError` e o servidor segue; vault inacessível não quebra o agente; 6 escritas concorrentes são todas gravadas, sem temporários | ✅ |
| 9 | Recuperação após falha | índice corrompido é isolado e reconstruído, e o contexto é entregue na mesma chamada; lock de processo morto é liberado; temporário de escrita interrompida é removido pelo `doctor --fix`; nota sobrescrita é restaurada da versão; o snapshot zip é verificado e contém o vault | ✅ |
| 10 | Dados sensíveis excluídos | chave Anthropic, token GitHub e `password=` são redigidos na nota. Um prompt contendo uma chave não vaza para o vault, os logs nem o estado da sessão. O `doctor` não encontra segredos | ✅ |

## Funcionalidades

| Requisito | Status | Onde |
|---|---|---|
| Estrutura `SECOND-BRAIN` 00–99, adaptada sem mover nada existente | ✅ | `brain/vault.py`, `brain/skeleton/`; teste: nota pessoal intacta após instalar |
| Frontmatter YAML, IDs, tags, wikilinks, templates | ✅ | `brain/frontmatter.py`, `brain/memory.py`, `09-TEMPLATES/` |
| Índices Markdown atualizados automaticamente (MASTER, PROJECT, DECISIONS, KNOWLEDGE, PREFERENCES; bloco "memoria" por projeto) | ✅ | `brain/mdindex.py`; cenário 6 |
| Identificação e registro automático de projeto (git remote, raiz, stack) | ✅ | `brain/projects.py`; cenários 1, 3 e 5 (4 projetos registrados sozinhos) |
| Recuperação automática no início da sessão e a cada pedido, entre projetos | ✅ | `brain/hooks.py`, `brain/search.py`; cenários 1, 2, 4 e 5 |
| Relevância: termos raros (IDF), cobertura, projeto, status forte, evidência, recência; sem notas inativas | ✅ | `brain/search.py`; testes unitários |
| Alerta de decisão ativa (conflito) e o que foi descartado | ✅ | `prompt_context`; cenário 1 |
| Registro automático ao final (checkpoint no `Stop`, uma vez por bloco, sem loop) | ✅ | `brain/hooks.py`; cenários 3 e 5 + testes unitários |
| Distinção fato/decisão/hipótese/sugestão/experimento/desatualizado | ✅ | `brain/memory.py` (status + termos em PT) |
| Decisão com justificativa, alternativas e consequências; `supersedes` sem apagar | ✅ | testes unitários |
| Preferência só confirmada com declaração ou 2 evidências | ✅ | teste unitário de promoção |
| Atualizar em vez de duplicar | ✅ | cenário 7 + testes unitários |
| Estado do projeto (objetivo, status, stack, próximos passos, pendências, atividade) | ✅ | `brain_project_update`, bloco "atividade" do `SessionEnd`; testes unitários |
| Sem segredos (redação antes de gravar, prompts redigidos, varredura no doctor) | ✅ | `brain/safety.py`; cenário 10 |
| Nunca sobrescrever silenciosamente (blocos gerenciados, frontmatter complexo intocado, backup de versão) | ✅ | testes unitários + cenário 9 |
| Logs, backups (versão, snapshot diário, configs), integridade, recuperação | ✅ | `brain/maintenance.py`; cenário 9 |
| Integração Claude Code: hooks, MCP, CLAUDE.md, permissão | ✅ | cenários 1 e 3 |
| Integração Codex: hooks, MCP (`tool_search`), AGENTS.md | ✅ encanamento · 🟡 com o GPT real | cenários 2, 4 e 5 |
| Instalador idempotente, `--dry-run`, `--uninstall` que preserva configs do usuário | ✅ | testes unitários do instalador |
| Diagnóstico do ambiente real do usuário | 🟡 | ferramenta pronta (`--diagnose`); precisa rodar no seu computador |
| Windows / macOS | 🟡 | código portável, não executado |
| Busca semântica por embeddings | ❌ (decisão) | léxica + sinônimos + IDF; ver limitações |

## Correções feitas durante os testes (não declaradas como sucesso antes de provar)

- Teste de concorrência (1ª execução): as 6 escritas paralelas tinham títulos quase iguais e foram
  **fundidas pela deduplicação**, o comportamento correto. O teste passou a usar 6 aprendizados distintos e
  a verificar que cada um existe exatamente uma vez.

- Falso checkpoint numa conversa só de perguntas (anexos do transcript contados como ferramentas): passou a
  usar análise estrutural do transcript.
- Deduplicação falhava em "e-mails/emails" e "estrito/strict": radicais, coeficiente de sobreposição e
  sinônimos.
- Recuperação perdia a decisão do Resend em "envio de e-mail do formulário": cobertura ponderada por IDF e
  variantes com e sem hífen.
- O resumo removia `_` de identificadores (`reply_to` → `replyto`): a ênfase Markdown agora é removida sem
  quebrar identificadores.
- O contexto mostrava só o resumo da decisão, e o Claude respondia "nada sobre o que evitar": agora as 3
  primeiras notas trazem uma linha de detalhe com o "por quê" e as alternativas descartadas.
- O instalador gravava o caminho real do Python (`python3.13`), que quebra ao atualizar: passou a gravar o
  caminho absoluto sem resolver symlink.

## Limitações (detalhes em [docs/OPERACAO.md](docs/OPERACAO.md#limitações))

1. Não executado no seu computador; rode `--diagnose`, `--dry-run`, a instalação e o `selftest`.
2. Codex validado com modelo roteirizado; o julgamento do GPT real sobre *o que* registrar não foi medido.
3. O Codex exige aprovar os hooks uma única vez (`/hooks`).
4. Busca léxica com sinônimos; não é semântica.
5. O conteúdo registrado depende do julgamento do modelo. O sistema garante o lembrete e a segurança, não a escolha.
6. O checkpoint detecta trabalho por git e ferramentas; conversas longas sem alterações não o disparam.
7. A redação de segredos é por padrões; segredos em texto livre podem escapar (o `doctor` faz segunda varredura).

## Próximos passos recomendados (no seu computador)

1. `python3 install.py --diagnose` → `--dry-run` → instalar → `brain selftest` → `brain doctor`.
2. Abrir o Codex uma vez e aprovar os hooks.
3. `brain project scan ~/seus-projetos` para registrar os projetos existentes de uma vez.
4. Opcional: conectar este computador via Remote Control para que uma próxima sessão valide no ambiente real.
