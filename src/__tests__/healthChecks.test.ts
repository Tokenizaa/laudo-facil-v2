import { describe, expect, it } from 'vitest';
import type { DependencyHealth } from '../lib/healthChecks';
import {
  integrationsHealth,
  livenessHealth,
  readinessHealth,
} from '../lib/healthChecks';

const defaultFirebaseConfig = {
  projectId: 'gen-lang-client-0146335551',
  firestoreDatabaseId: 'ai-studio-laudofcilavaliae-29f73241-2cd4-47d0-9bc5-9a1f13106e46',
};

const defaultNvidiaInfo = {
  provider: 'nvidia_nim',
  configured: false,
  primaryModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  fastModel: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  endpointHost: 'integrate.api.nvidia.com',
  geminiFallbackEnabled: false,
};

function findDep(
  deps: DependencyHealth[],
  name: string,
): DependencyHealth | undefined {
  return deps.find((d) => d.name === name);
}

describe('Health check — liveness (sem Firebase e NVIDIA)', () => {
  it('responde ok independente de dependencias externas', () => {
    const h = livenessHealth();
    expect(h.status).toBe('ok');
    expect(h.service).toBe('basetecnica');
    expect(h.timestamp).toBeDefined();
    expect(new Date(h.timestamp).getTime()).toBeGreaterThan(0);
  });

  it('nao expoe credenciais', () => {
    const h = livenessHealth();
    const json = JSON.stringify(h);
    expect(json).not.toContain('API_KEY');
    expect(json).not.toContain('credential');
    expect(json).not.toContain('serviceAccount');
  });
});

describe('Health check — readiness com dependencias indisponíveis', () => {
  it('firebase indisponível quando projectId ausente', async () => {
    const ready = await readinessHealth(() => ({ projectId: '', firestoreDatabaseId: '(default)' }));
    const firebase = findDep(ready.dependencies, 'firebase');
    expect(firebase?.status).toBe('unavailable');
    expect(firebase?.code).toBe('FIREBASE_CONFIG_MISSING');
  });

  it('nvidia indisponível quando chave ausente', async () => {
    const ready = await readinessHealth(
      undefined,
      () => ({ configured: false, primaryModel: 'model-x' }),
    );
    const nvidia = findDep(ready.dependencies, 'nvidia_nim');
    expect(nvidia?.status).toBe('degraded');
    expect(nvidia?.code).toBe('NVIDIA_CREDENTIAL_MISSING');
  });

  it('nao expoe segredos nas dependencias', async () => {
    const ready = await readinessHealth();
    const json = JSON.stringify(ready);
    expect(json).not.toContain('API_KEY');
    expect(json).not.toContain('credential');
    expect(json).not.toContain('serviceAccount');
  });
});

describe('Health check — readiness com dependencias disponíveis', () => {
  it('status ok quando firebase e nvidia estao configurados', async () => {
    const ready = await readinessHealth(
      () => defaultFirebaseConfig,
      () => ({ ...defaultNvidiaInfo, configured: true }),
    );
    expect(ready.status).toBe('ok');
    const firebase = findDep(ready.dependencies, 'firebase');
    const nvidia = findDep(ready.dependencies, 'nvidia_nim');
    expect(firebase?.status).toBe('ok');
    expect(nvidia?.status).toBe('ok');
  });
});

describe('Health check — integracaoes individuais', () => {
  it('informa estado individual de firebase e nvidia sem segredos', async () => {
    const int = await integrationsHealth();
    expect(int.firebase.name).toBe('firebase');
    expect(int.nvidia.name).toBe('nvidia_nim');
    expect(['ok', 'degraded', 'unavailable']).toContain(int.firebase.status);
    expect(['ok', 'degraded', 'unavailable']).toContain(int.nvidia.status);
    const json = JSON.stringify(int);
    expect(json).not.toContain('API_KEY');
    expect(json).not.toContain('credential');
  });
});
