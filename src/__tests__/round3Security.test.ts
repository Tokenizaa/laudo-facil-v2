import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateSafeOutboundHttpsUrl } from '../server/marketResearch';

describe('Round 3 security & SSRF checks', () => {
  const firestoreRules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const storageRules = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');

  it('splits storage.rules operations cleanly with immutable originals and active admin delete', () => {
    expect(storageRules).not.toMatch(/allow\s+write\s*:/);
    expect(storageRules).toMatch(/allow read:[\s\S]*?isActiveMember\(orgId\)/);
    expect(storageRules).toMatch(/allow create:[\s\S]*?resource == null/);
    expect(storageRules).toContain('allow update: if false;');
    expect(storageRules).toMatch(/allow delete:[\s\S]*?isActiveAdmin\(orgId\)/);
    expect(storageRules).toContain('canUploadOriginal(orgId)');
    expect(storageRules).toContain('ai-studio-laudofcilavaliae-29f73241-2cd4-47d0-9bc5-9a1f13106e46');
  });

  it('enforces deterministic version/snapshot IDs and getAfter atomic linkage in firestore.rules', () => {
    expect(firestoreRules).toContain("match /meta/{metaId}");
    expect(firestoreRules).toContain("metaId == 'dossierCounter'");
    expect(firestoreRules).toContain("snapId == 'v' + string(incoming().versionNumber)");
    expect(firestoreRules).toContain("dossierCounter).data.lastVersion == incoming().versionNumber");
    expect(firestoreRules).toContain("versionId == 'v' + string(incoming().versionNumber)");
    expect(firestoreRules).toContain("getAfter(/databases/$(database)/documents/organizations/$(orgId)/jobs/$(jobId)/reports/$(reportId)).data");
    expect(firestoreRules).toContain("match /marketSearches/{searchId}");
    expect(firestoreRules).toContain("match /marketCandidates/{candidateId}");
    expect(firestoreRules).toContain("match /reconciliationQueue/{itemId}");
  });

  it('blocks SSRF targets, non-HTTPS protocols, and hosts outside allowlist', () => {
    expect(validateSafeOutboundHttpsUrl('http://dadosabertos.poa.br/api')).toBeNull();
    expect(validateSafeOutboundHttpsUrl('https://localhost/api')).toBeNull();
    expect(validateSafeOutboundHttpsUrl('https://127.0.0.1/api')).toBeNull();
    expect(validateSafeOutboundHttpsUrl('https://169.254.169.254/latest/meta-data')).toBeNull();
    expect(validateSafeOutboundHttpsUrl('https://10.0.0.5/internal')).toBeNull();
    expect(validateSafeOutboundHttpsUrl('https://192.168.1.10/admin')).toBeNull();
    expect(validateSafeOutboundHttpsUrl('https://172.16.0.1/internal')).toBeNull();
    expect(validateSafeOutboundHttpsUrl('https://[::1]/loopback')).toBeNull();
    expect(validateSafeOutboundHttpsUrl('https://evil.example.com/api', ['dadosabertos.poa.br'])).toBeNull();

    const valid = validateSafeOutboundHttpsUrl(
      'https://dadosabertos.poa.br/api/3/action/datastore_search',
      ['dadosabertos.poa.br'],
    );
    expect(valid).not.toBeNull();
    expect(valid!.hostname).toBe('dadosabertos.poa.br');
  });
});
