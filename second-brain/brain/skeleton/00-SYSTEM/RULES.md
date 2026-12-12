---
type: system
tags: [sistema, regras]
created: {{DATE}}
---

# Regras de registro

Estas regras valem para mim e para qualquer agente. Elas também são enviadas aos agentes nas
instruções globais (`~/.claude/CLAUDE.md` e `~/.codex/AGENTS.md`).

## O que registrar (somente o que tem valor futuro)
- **Aprendizado** (`learning`): solução encontrada, causa de um bug, técnica que funcionou, erro a não repetir.
- **Decisão** (`decision`): escolha técnica/arquitetural/de ferramenta **com justificativa**, alternativas descartadas e consequências.
- **Preferência** (`preference`): como eu gosto de trabalhar (código, design, ferramentas, critérios de qualidade).
- **Conhecimento/recurso** (`knowledge`, `tool`, `skill`, `workflow`): prompts, scripts, templates, configs, componentes, documentação importante.
- **Estado do projeto** (`brain_project_update`): status, objetivo, próximas etapas, pendências, stack.

## O que NÃO registrar
- Senhas, tokens, chaves de API, credenciais, dados pessoais sensíveis (o sistema também remove automaticamente).
- Passo a passo trivial, logs, saídas de comandos, conversas sem conclusão.
- Tentativas que falharam como se fossem decisões — registre como `learning` com status `experimental`/`hypothesis` ou como erro a evitar.
- Suposições do agente sobre minhas preferências sem evidência.

## Status (diferencie sempre)
| Tipo | Status possíveis | Significado |
|---|---|---|
| learning | `confirmed` · `hypothesis` · `experimental` · `outdated` | fato verificado · hipótese · experimento em andamento · desatualizado |
| decision | `active` · `proposed` · `superseded` · `reverted` | definitiva · sugestão/proposta · substituída · revertida |
| preference | `confirmed` · `candidate` · `retired` | declarada por mim ou vista 2+ vezes · observada 1 vez · abandonada |
| knowledge/tool/skill/workflow | `confirmed`/`active` · `draft`/`evaluating` · `outdated`/`deprecated` | |

- Preferência só vira `confirmed` se eu a declarei explicitamente (`user_confirmed=true`) ou se aparecer
  em **2 sessões independentes** (promoção automática).
- Para mudar uma decisão: registre a nova com `supersedes` apontando para a antiga (a antiga vira `superseded`, nada é apagado).
- Informação que ficou velha: `brain_deprecate` (marca e mantém o histórico).

## Deduplicação
O `brain_remember` procura uma nota equivalente antes de criar. Se existir, **funde**: acrescenta evidência
(e uma seção "Atualização" se houver conteúdo novo) em vez de duplicar.

## Formato
- Título curto e específico. Conteúdo de 3 a 10 linhas, em português, autoexplicativo fora de contexto.
- Tags em minúsculas sem acento (`email`, `automacao`, `nextjs`).
- Nunca editar texto fora dos blocos `<!-- brain:auto:... -->` em notas geradas; o resto do vault é meu.
