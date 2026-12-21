import eduardoBarrosPortrait from '../assets/images/agent_eduardo_barros_1797811462338.jpg';
import fernandaRibeiroPortrait from '../assets/images/agent_fernanda_ribeiro_1797811460981.jpg';
import helenaCostaPortrait from '../assets/images/agent_helena_costa_1797811460285.jpg';
import marceloNogueiraPortrait from '../assets/images/agent_marcelo_nogueira_1797811461542.jpg';
import marianaSouzaPortrait from '../assets/images/agent_mariana_souza_1797811461639.jpg';
import ricardoAlmeidaPortrait from '../assets/images/agent_ricardo_almeida_1797811459720.jpg';

/**
 * Retratos fotográficos locais da equipe principal (exclusivo para o frontend via Vite).
 * Separado de `identities.ts` para que o backend Node.js/Vercel (`server.ts`) possa
 * importar identidades e catálogo sem tentar resolver arquivos `.jpg`.
 */
export const AGENT_PORTRAITS: Readonly<Record<string, string>> = {
  technical_director: ricardoAlmeidaPortrait,
  chief_of_staff: helenaCostaPortrait,
  market_research_lead: marceloNogueiraPortrait,
  valuation_engineering_lead: fernandaRibeiroPortrait,
  documentation_lead: marianaSouzaPortrait,
  quality_audit_lead: eduardoBarrosPortrait,
};

export const CORE_PORTRAIT_AGENT_IDS: ReadonlyArray<string> = Object.keys(AGENT_PORTRAITS);

export function getAgentPortrait(agentId: string): string | undefined {
  return AGENT_PORTRAITS[agentId];
}
