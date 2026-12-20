# Pesquisa Automatizada Nacional Gratuita, Cadastro Progressivo e Dossiê Inteligente

Este documento registra a arquitetura vigente do **BaseTécnica** para:

1. **Cadastro progressivo de imóveis em 5 etapas** (`PropertyOnboardingModal.tsx`).
2. **Dossiê técnico dinâmico e evolutivo com 12 seções** (`PropertyDossierView.tsx` + `src/engine/dossierIntelligence.ts`).
3. **Pesquisa imobiliária automática, gratuita e de abrangência nacional** (`src/server/geocodeService.ts`, `src/server/marketResearch.ts`, `src/lib/autoResearchClient.ts`, `PropertyMarketResearchSection.tsx`).

> **Princípio adotado:** nenhuma API comercial paga obrigatória (zero DataZAP+/Casafari), nenhuma raspagem (*scraping*) não autorizada, nenhuma evasão de anti-bot e nenhum anúncio fictício apresentado como dado real de mercado.

## 1. Fontes Públicas Gratuitas Integradas

| Fonte | Tipo / Natureza | Credenciais | Abrangência / Limitação Real |
|---|---|---|---|
| **ViaCEP** | Normalização de CEP | Nenhuma | Brasil inteiro (quando CEP é válido) |
| **BrasilAPI (CEP v2)** | Fallback de CEP + coordenadas | Nenhuma | Brasil inteiro (sujeito à disponibilidade do portal) |
| **IBGE Localidades** | Identificação territorial (`estatistica_agregada`) | Nenhuma | **Todos os 5.570 municípios brasileiros** (não fornece preços unitários) |
| **OpenStreetMap Nominatim** | Geocodificação por endereço | Nenhuma (requer `User-Agent`) | Brasil inteiro; precisão varia entre logradouro, bairro e município |
| **Portal Brasileiro de Dados Abertos (`dados.gov.br` CKAN)** | Descoberta dinâmica (`outra_referencia` / `cadastro_imobiliario` / `estatistica_agregada`) | Nenhuma | Nacional; depende de cada município/órgão publicar conjuntos abertos |
| **Catálogos CKAN Municipais (SP, Curitiba, Rio)** | Descoberta dinâmica (`cadastro_imobiliario` / `outra_referencia`) | Nenhuma | São Paulo/SP, Curitiba/PR e Rio de Janeiro/RJ; retorna metadados de datasets oficiais |
| **Dados Abertos Porto Alegre — ITBI (CKAN)** | Transação realizada (`transacao`) | Nenhuma (`ITBI_POA_RESOURCE_ID` opcional) | Transações públicas declaradas de **Porto Alegre/RS** |
| **Dados Abertos Recife — ITBI (CKAN)** | Transação realizada (`transacao`) | `ITBI_RECIFE_RESOURCE_ID` opcional | Transações públicas declaradas de **Recife/PE** (exige ID vigente) |

## 2. Separação Obrigatória das 5 Naturezas de Dado

O sistema nunca mistura registros de naturezas diferentes:

- `anuncio`: oferta individual (ex.: entrada manual/CSV futura).
- `transacao`: transmissão imobiliária realizada (ex.: ITBI público).
- `cadastro_imobiliario`: referência cadastral / IPTU / Planta Genérica de Valores.
- `estatistica_agregada`: índices, médias ou estatísticas oficiais.
- `outra_referencia`: metadados de conjuntos públicos descobertos em catálogos CKAN.

Apenas registros `anuncio` ou `transacao` com `totalPrice > 0` e `area > 0` podem ser incorporados diretamente como `MarketSample` em uma avaliação (`candidateToMarketSampleInput` recusa as demais naturezas explicitamente).

## 3. Fluxo Assíncrono em Segundo Plano

- Rotas autenticadas, com RBAC e *rate limiting*:
  - `POST /api/geocode/lookup`
  - `POST /api/market/auto-search` (responde **`202 Accepted`** com `runId` imediatamente, idempotente por `orgId:propertyId:fingerprint`)
  - `POST /api/market/auto-search/status` (consulta isolada por organização)
- O usuário pode salvar o imóvel apenas com **identificação, município e UF**; o dossiê abre imediatamente e o acompanhamento da pesquisa ocorre por polling não bloqueante com estados reais: `aguardando_pesquisa`, `pesquisando`, `parcial`, `concluida`, `sem_referencias`, `falha_temporaria`, `desatualizada`.
- A execução em memória no servidor é resumível na interface via botão **Retomar pesquisa** (útil se o processo reiniciar ou houver instabilidade temporária em portal público).

## 4. Extensões de Esquema (Compatíveis e Não Destrutivas)

- **`Property`**: novos campos opcionais (`purpose`, `defaultModality`, `requesterName`, `street`, `streetNumber`, `complement`, `locationReference`, `normalizedAddress`, `ibgeCode`, `geocodeSource`, `geocodePrecision`, `geocodedAt`, `usefulArea`, `ruralAreaHa`, `onboardingCompleted`, `onboardingStep`, `marketResearchStatus`, `marketResearchLastRunAt`, `marketResearchLastRunId`, `marketResearchFingerprint`, `marketResearchCount`, `marketResearchError`, `marketResearchCoverageNote`). Nenhuma migração destrutiva necessária.
- **Novas subcoleções sob `properties/{propertyId}`**:
  - `researchRuns/{runId}` (histórico e estado resumível das execuções).
  - `researchCandidates/{candidateId}` (referências públicas coletadas antes de vincular a um trabalho específico).
- Todas as regras em `firestore.rules` foram sincronizadas com isolamento estrito por organização e validação `hasOnly(...)`.

## 5. Limitações Conhecidas e Ambiente

- **Cobertura territorial × disponibilidade de transações**: todos os 5.570 municípios do Brasil são aceitos e validados, porém a disponibilidade gratuita de transações unitárias estruturadas varia por município (atualmente extração direta ITBI ativa em Porto Alegre/RS e opcional em Recife/PE; demais municípios utilizam descoberta via catálogos públicos + registro manual/CSV).
- **Completude ≠ aprovação normativa**: o percentual exibido na Visão Geral mede apenas preenchimento informacional; a emissão exige validação técnica explícita (`validateReportReadinessForEmission`, sem amostras `[DEMO]`, com área, cálculo salvo e ao menos 3 amostras no método comparativo).
- **Ambiente local**: sem repositório `.git` (não foi possível inspecionar branch/commits nem criar commits), sem `java` (sem emulador local de Firestore/Storage) e sem Playwright/Chromium (sem E2E headless).
- Nenhum deploy (`deploy_firebase` ou push remoto) foi executado.

