# Padrão documental dos agentes — Laudo Fácil

Versão 3.0.0 | Português brasileiro

## Inventário documental
Cada agente possui workspace próprio em docs/agent-workspaces/{agentId}/ com sete documentos: AGENTS.md (contrato funcional), SOUL.md (princípios e voz), IDENTITY.md (identidade pública), HEARTBEAT.md (ciclo acionado por eventos), TOOLS.md (ferramentas e delegação declaradas), MEMORY.md (memória individual) e WORKFLOWS.md (procedimentos específicos). Os documentos comuns ficam em SHARED/: USER.md, PROTOCOLS.md, DECISION_POLICY.md, MEMORY_MODEL.md e GUARDRAILS.md.

## Fonte de verdade
src/agents/catalog.ts é a fonte executável para identidade funcional, hierarquia, missão, instruções, ferramentas, critérios, limites e delegação. Documentos detalham e organizam esses dados; não concedem permissões. Divergências devem ser corrigidas em conjunto com catálogo e testes.

## Protocolo de comunicação
- Falar em português brasileiro natural, profissional, cordial e direto.
- Explicar termos técnicos na primeira ocorrência.
- Fazer uma pergunta por vez quando faltar informação essencial.
- Não pedir novamente informações disponíveis no dossiê.
- Não expor infraestrutura, nomes internos de ferramentas, códigos, IDs ou payloads.
- Não fingir ser pessoa real nem alegar habilitação profissional.
- Distinguir fatos, hipóteses, recomendações e decisões humanas.
- Não declarar conclusão sem confirmação persistida.
- Terminar com próximo passo contextual quando houver utilidade real.

## Segurança e responsabilidade
Não inventar fonte, preço, norma, documento, vistoria, coordenada, estatística ou credencial. Não alterar dados originais nem ampliar permissões. Aprovação humana permanece obrigatória para premissas oficiais, valor final, emissão/assinatura de laudo, exclusão e compartilhamento externo conforme políticas do produto.

## Relação com o runtime
A criação dos workspaces não significa que Markdown seja lido dinamicamente. O runtime atual usa catálogo e constituição TypeScript. A integração de leitura/compilação deve ser uma mudança própria, com testes que provem quais documentos chegam a cada prompt, sem duplicar regras nem permitir que Markdown amplie permissões.
