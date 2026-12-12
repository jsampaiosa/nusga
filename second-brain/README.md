# 🧠 Segundo Cérebro: memória única para Claude Code + Codex no Obsidian

Um vault do Obsidian como **memória persistente compartilhada** entre o Claude Code e o OpenAI Codex. Ele
cobre todos os seus projetos: sites, apps, agentes, skills, automações, marketing, conteúdo, produtos
digitais, pesquisas, decisões e bugs.

- **Antes de cada tarefa**, sem você pedir: identifica o projeto e injeta no agente o que importa. Isso inclui
  decisões ativas, preferências confirmadas, aprendizados, tarefas abertas e soluções parecidas **de outros
  projetos**.
- **Depois de cada bloco de trabalho**, sem você pedir: um checkpoint faz o agente avaliar e registrar
  aprendizados, decisões (com justificativa e alternativas), preferências, recursos reutilizáveis e o estado
  do projeto.
- **Uma memória só**: os dois agentes leem e escrevem as mesmas notas Markdown, pelo mesmo motor.
- **Seguro**: não toca nas suas notas existentes. Remove segredos antes de gravar, deduplica, faz escrita
  atômica, guarda versão anterior de tudo e tira snapshot diário. Não usa rede nem serviços externos.

## Instalação (no seu computador)

Requisitos: Python 3.9+ (só biblioteca padrão), Obsidian com um vault, Claude Code e/ou Codex CLI.

```bash
git clone -b claude/obsidian-autonomous-second-brain-86fhcm https://github.com/jsampaiosa/nusga.git
cd nusga/second-brain

# 1) Diagnóstico (somente leitura): encontra seus vaults, o Claude Code, o Codex e as configs atuais
python3 install.py --diagnose

# 2) Simulação: mostra tudo o que seria criado ou alterado, sem gravar nada
python3 install.py --vault "/caminho/do/seu/vault" --dry-run

# 3) Instalação (idempotente; pode rodar de novo para atualizar)
python3 install.py --vault "/caminho/do/seu/vault"

# 4) Verificação
python3 ~/.second-brain/engine/brain_cli.py selftest
python3 ~/.second-brain/engine/brain_cli.py doctor
```

No Windows, use `py` no lugar de `python3`.

Depois de instalar:

1. **Reinicie** o Claude Code e o Codex.
2. **Codex, uma única vez:** na primeira sessão, aceite a revisão dos hooks novos (ou use `/hooks`). É uma
   proteção do próprio Codex; sem essa aprovação, a recuperação automática não roda no Codex.
3. (Opcional) Registre seus repositórios de uma vez: `python3 ~/.second-brain/engine/brain_cli.py project scan ~/projetos`.
   Se você não fizer isso, cada projeto é registrado sozinho na primeira sessão aberta nele.

Opções: `--root SECOND-BRAIN` (pasta dentro do vault; `--root ""` usa a raiz) · `--agents auto|claude|codex|claude,codex`.
Para desinstalar: `python3 install.py --uninstall` (o vault não é alterado).

## Como usar

Você não precisa fazer nada. Abra o Claude Code ou o Codex em qualquer projeto e trabalhe normalmente:

- Na abertura da sessão aparece o bloco "🧠 Segundo Cérebro — contexto automático" (é ele que o agente lê).
- A cada pedido, as notas relevantes do vault inteiro entram no contexto.
- Ao terminar um trabalho, o agente fecha com uma linha "🧠 Memória: …" dizendo o que registrou, ou que
  não havia nada novo.

No Obsidian, comece por `SECOND-BRAIN/00-SYSTEM/MASTER-INDEX.md`. Para corrigir a memória, edite as notas
à vontade: o sistema só reescreve o que está dentro dos blocos `<!-- brain:auto:... -->`.

## Documentação

| Documento | Conteúdo |
|---|---|
| [docs/ARQUITETURA.md](docs/ARQUITETURA.md) | arquitetura, estrutura do vault, frontmatter, taxonomia de status, recuperação e registro |
| [docs/INTEGRACAO.md](docs/INTEGRACAO.md) | hooks, MCP, instruções globais, o que o instalador altera, variáveis, dependências |
| [docs/OPERACAO.md](docs/OPERACAO.md) | comandos, backups, recuperação, logs, solução de problemas, **limitações** |
| [STATUS.md](STATUS.md) | o que foi implementado e **o que foi efetivamente testado**, com evidências |
| [tests/integration/REPORT.md](tests/integration/REPORT.md) | relatório da última execução dos testes de ponta a ponta |

## Testes

```bash
python3 -m unittest discover -s tests -p "test_*.py"     # 36 testes unitários / de componentes
python3 tests/integration/run_integration.py              # 10 cenários reais (precisa de claude e codex no PATH)
```

A suíte de integração cria um HOME isolado, que não toca no seu `~/.claude` nem no seu `~/.codex`.
