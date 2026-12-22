/**
 * Health checks do Laudo Fácil V2.
 *
 * Requisitos de seguranca:
 * - Nenhum endpoint expõe credenciais, tokens, chaves ou dados sensiveis.
 * - Erros apresentam codigos internos identificaveis, sem revelar segredos.
 * - Uma integracao indisponivel nao derruba todo o servidor.
 * - Liveness (/api/health) nao depende de Firebase nem NVIDIA.
 *
 * As funcoes de verificacao de dependencia aceitam funcoes injetaveis para
 * testes, evitando depender de vi.mock interceptar require CommonJS.
 */

import type { AgentDocumentScope } from '../types/agents.ts';

/** Estado de uma dependencia individual. */
export interface DependencyHealth {
  name: string;
  status: 'ok' | 'degraded' | 'unavailable';
  code: string;
  detail?: string;
}

/** Resultado da verificacao de integracao. */
export interface IntegrationHealth {
  firebase: DependencyHealth;
  nvidia: DependencyHealth;
}

/** Resultado de readiness. */
export interface ReadinessHealth {
  status: 'ok' | 'degraded';
  dependencies: DependencyHealth[];
}

/** Tipo para a funcao de configuracao do Firebase. */
export type FirebaseConfigFn = () => {
  projectId?: string;
  firestoreDatabaseId?: string;
} | Promise<{
  projectId?: string;
  firestoreDatabaseId?: string;
}>;

/** Tipo para a funcao de informacao do provedor NVIDIA. */
export type NvidiaInfoFn = () => {
  configured?: boolean;
  primaryModel?: string;
} | Promise<{
  configured?: boolean;
  primaryModel?: string;
}>;

/** Liveness: nunca depende de servicos externos. Sempre responde ok. */
export function livenessHealth(): { status: string; service: string; timestamp: string } {
  return {
    status: 'ok',
    service: 'basetecnica',
    timestamp: new Date().toISOString(),
  };
}

/**
 * Readiness: verifica dependencias essenciais sem lançar excecao.
 * Cada dependencia e avaliada de forma isolada; uma falha nao afeta as outras.
 */
export async function readinessHealth(
  firebaseConfig?: FirebaseConfigFn,
  nvidiaInfo?: NvidiaInfoFn,
): Promise<ReadinessHealth> {
  const dependencies: DependencyHealth[] = [];

  dependencies.push(await checkFirebaseHealth(firebaseConfig));
  dependencies.push(await checkNvidiaHealth(nvidiaInfo));

  const degraded = dependencies.some((d) => d.status === 'degraded');
  const unavailable = dependencies.some((d) => d.status === 'unavailable');

  return {
    status: unavailable || degraded ? 'degraded' : 'ok',
    dependencies,
  };
}

/** Integracoes: estado individual de Firebase e NVIDIA. */
export async function integrationsHealth(
  firebaseConfig?: FirebaseConfigFn,
  nvidiaInfo?: NvidiaInfoFn,
): Promise<IntegrationHealth> {
  return {
    firebase: await checkFirebaseHealth(firebaseConfig),
    nvidia: await checkNvidiaHealth(nvidiaInfo),
  };
}

// ---------------------------------------------------------------------------
// Verificacoes isoladas de dependencia (sem excecoes propagadas)
// ---------------------------------------------------------------------------

async function checkFirebaseHealth(
  firebaseConfig?: FirebaseConfigFn,
): Promise<DependencyHealth> {
  try {
    const config = await (firebaseConfig ?? getDefaultFirebaseConfig)();
    const hasProjectId = Boolean(config.projectId && config.projectId.length > 0);
    const databaseId = config.firestoreDatabaseId || '(default)';
    const usesNonDefault = databaseId !== '(default)';
    if (!hasProjectId) {
      return {
        name: 'firebase',
        status: 'unavailable',
        code: 'FIREBASE_CONFIG_MISSING',
        detail: 'projectId nao configurado.',
      };
    }
    if (!usesNonDefault) {
      return {
        name: 'firebase',
        status: 'degraded',
        code: 'FIREBASE_DEFAULT_DATABASE',
        detail: 'Banco (default) em uso; banco nao-(default) e obrigatorio.',
      };
    }
    return {
      name: 'firebase',
      status: 'ok',
      code: 'FIREBASE_CONFIGURED',
      detail: `Banco ${databaseId} configurado.`,
    };
  } catch (err) {
    return {
      name: 'firebase',
      status: 'unavailable',
      code: 'FIREBASE_HEALTH_CHECK_FAILED',
      detail: err instanceof Error ? err.message.slice(0, 200) : 'Falha desconhecida.',
    };
  }
}

async function checkNvidiaHealth(nvidiaInfo?: NvidiaInfoFn): Promise<DependencyHealth> {
  try {
    const info = await (nvidiaInfo ?? getDefaultNvidiaInfo)();
    if (!info.configured) {
      return {
        name: 'nvidia_nim',
        status: 'degraded',
        code: 'NVIDIA_CREDENTIAL_MISSING',
        detail: 'Credencial do provedor NVIDIA nao configurada; sintese de texto indisponível.',
      };
    }
    return {
      name: 'nvidia_nim',
      status: 'ok',
      code: 'NVIDIA_CONFIGURED',
      detail: `Modelo ${info.primaryModel} configurado.`,
    };
  } catch (err) {
    return {
      name: 'nvidia_nim',
      status: 'unavailable',
      code: 'NVIDIA_HEALTH_CHECK_FAILED',
      detail: err instanceof Error ? err.message.slice(0, 200) : 'Falha desconhecida.',
    };
  }
}

export interface FirebaseConfigSummary {
  projectId?: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
}

async function getDefaultFirebaseConfig(): Promise<FirebaseConfigSummary> {
  const mod = await import('../server/aiSecurity.ts');
  const cfg = mod.getFirebaseServerConfig();
  let storageBucket = process.env.FIREBASE_STORAGE_BUCKET || '';
  if (!storageBucket) {
    try {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      if (fs.existsSync(configPath)) {
        const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { storageBucket?: string };
        storageBucket = parsed.storageBucket || '';
      }
    } catch {
      // ignore missing file
    }
  }
  return { ...cfg, storageBucket };
}

async function getDefaultNvidiaInfo(): Promise<{
  configured?: boolean;
  primaryModel?: string;
}> {
  const mod = await import('../server/agentNvidiaClient.ts');
  return mod.getNvidiaProviderInfo();
}

export type { AgentDocumentScope };
