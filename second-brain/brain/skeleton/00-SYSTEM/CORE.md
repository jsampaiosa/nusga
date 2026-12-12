---
type: system
tags: [sistema, segundo-cerebro]
created: {{DATE}}
---

# Segundo Cérebro — núcleo

Este vault é a **memória externa permanente** compartilhada entre mim, o Claude Code e o OpenAI Codex.
O Obsidian é a fonte única da verdade; os agentes são executores e colaboradores; a automação conecta tudo.

## Como funciona (resumo)

1. **Ao abrir uma sessão** (Claude Code ou Codex) um hook identifica o projeto pelo diretório/repositório,
   registra o projeto se for novo e injeta no agente: estado do projeto, decisões ativas, preferências
   confirmadas e conhecimento relacionado de outros projetos.
2. **A cada pedido** um hook pesquisa o vault inteiro (todos os projetos) com o texto do pedido e injeta
   apenas as notas relevantes.
3. **Ao terminar um trabalho relevante** um hook de checkpoint pede ao agente que avalie o que tem valor
   futuro e registre via ferramenta MCP `brain_remember` / `brain_project_update`.
4. Índices, histórico e projetos são atualizados automaticamente. O índice de busca (SQLite) fica fora do
   vault e é reconstruível.

## Mapa do vault

| Pasta | Conteúdo |
|---|---|
| `00-SYSTEM` | Núcleo, regras, índices gerados, aliases de busca, histórico |
| `01-PROJECTS/<projeto>` | `README.md` (hub do projeto) e `TASKS.md` (próximas etapas/pendências) |
| `02-KNOWLEDGE/<DOMÍNIO>` | Conhecimento reutilizável: técnicas, padrões, prompts, scripts, configs |
| `03-DECISIONS` | Uma nota por decisão (com justificativa, alternativas e consequências) |
| `04-PREFERENCES` | Preferências (candidatas → confirmadas por evidência) |
| `05-TOOLS` · `06-SKILLS` · `07-WORKFLOWS` | Ferramentas, skills/SKILL.md, fluxos de trabalho aprovados |
| `08-LEARNINGS` | Aprendizados datados: soluções, bugs, erros a não repetir |
| `09-TEMPLATES` | Modelos para criar notas manualmente (não indexados) |
| `10-INBOX` | Capturas ainda não classificadas |
| `99-ARCHIVE` | Material antigo (pesquisável, com peso menor) |

Notas que já existiam no vault fora desta estrutura **não são movidas**: são indexadas e pesquisáveis onde estão.

## Índices
- [[{{BRAIN_PREFIX}}00-SYSTEM/MASTER-INDEX|Índice mestre]]
- [[{{BRAIN_PREFIX}}00-SYSTEM/PROJECT-INDEX|Projetos]] · [[{{BRAIN_PREFIX}}00-SYSTEM/DECISIONS-INDEX|Decisões]] · [[{{BRAIN_PREFIX}}00-SYSTEM/KNOWLEDGE-INDEX|Conhecimento]] · [[{{BRAIN_PREFIX}}00-SYSTEM/PREFERENCES|Preferências]]
- [[{{BRAIN_PREFIX}}00-SYSTEM/RULES|Regras de registro]] · [[{{BRAIN_PREFIX}}00-SYSTEM/AUTOMATION|Automação]] · [[{{BRAIN_PREFIX}}00-SYSTEM/ALIASES|Aliases de busca]] · [[{{BRAIN_PREFIX}}00-SYSTEM/CHANGELOG|Histórico]]
