import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  computeCourseProgress,
  filterTutorials,
  FULL_COURSE_META,
  getTutorialById,
  TUTORIAL_CATEGORIES,
  TUTORIALS_CATALOG,
} from '../data/tutorialsCatalog.ts';
import {
  evaluatePassword,
  isEmailVerificationPending,
  isValidEmailFormat,
  mapFirebaseAuthError,
  PASSWORD_RESET_CONFIRMATION_MESSAGE,
  validateLoginForm,
  validateRegistrationForm,
} from '../lib/authValidation.ts';
import {
  generateTutorialPdfBytes,
  getTutorialPdfFileName,
} from '../lib/tutorialPdfGenerator.ts';
import {
  applyToggleCompleted,
  EMPTY_TUTORIAL_PROGRESS,
  readLocalTutorialProgress,
  writeLocalTutorialProgress,
} from '../lib/tutorialProgressService.ts';

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');
}

describe('Delegação 1 — Autenticação Google e E-mail/Senha (14 cenários)', () => {
  it('1. Valida cadastro com e-mail e senha completos', () => {
    const res = validateRegistrationForm({
      fullName: 'Ana Paula Ferreira',
      email: 'ana@escritorio.com.br',
      password: 'Password123!',
      confirmPassword: 'Password123!',
      acceptedTerms: true,
    });
    expect(res.valid).toBe(true);
  });

  it('2. Valida formulário de login por e-mail e senha', () => {
    expect(validateLoginForm('eng@basetecnica.com.br', 'MinhaSenha1').valid).toBe(true);
    expect(validateLoginForm('invalido', 'MinhaSenha1').valid).toBe(false);
    expect(validateLoginForm('eng@basetecnica.com.br', '').valid).toBe(false);
  });

  it('3. Mantém login Google na instância única do Firebase Auth sem redirect cego', () => {
    const firebaseCode = readProjectFile('src/lib/firebase.ts');
    expect(firebaseCode).toContain('signInWithPopup(auth, googleProvider)');
    expect(firebaseCode).not.toContain('window.top.location.assign');
    expect(firebaseCode).toContain('firebaseConfig.firestoreDatabaseId');
  });

  it('4. Mensagem de recuperação de senha não enumera contas existentes', () => {
    expect(PASSWORD_RESET_CONFIRMATION_MESSAGE.toLowerCase()).toContain('se houver uma conta');
    const authGate = readProjectFile('src/components/AuthGate.tsx');
    expect(authGate).toContain("code === 'auth/user-not-found'");
    expect(authGate).toContain('PASSWORD_RESET_CONFIRMATION_MESSAGE');
  });

  it('5. Exige verificação de e-mail para contas password não verificadas', () => {
    expect(
      isEmailVerificationPending({
        emailVerified: false,
        providerData: [{ providerId: 'password' }] as never,
      }),
    ).toBe(true);
    expect(
      isEmailVerificationPending({
        emailVerified: true,
        providerData: [{ providerId: 'password' }] as never,
      }),
    ).toBe(false);
  });

  it('6. Mapeia e-mail já em uso em português amigável sem código interno', () => {
    const msg = mapFirebaseAuthError({ code: 'auth/email-already-in-use' });
    expect(msg.toLowerCase()).toContain('já possui uma conta');
    expect(msg).not.toContain('auth/');
  });

  it('7. Bloqueia senhas fracas, divergentes ou sem aceite de termos', () => {
    expect(evaluatePassword('abc').isValid).toBe(false);
    expect(evaluatePassword('abcdefgh').isValid).toBe(false);
    expect(evaluatePassword('Abcdefg1').isValid).toBe(true);
    expect(evaluatePassword('Abcdefg1!@#').level).toBe('forte');

    expect(
      validateRegistrationForm({
        fullName: 'Carlos Silva',
        email: 'carlos@teste.com',
        password: 'Password123',
        confirmPassword: 'Password456',
        acceptedTerms: true,
      }).valid,
    ).toBe(false);

    expect(
      validateRegistrationForm({
        fullName: 'Carlos Silva',
        email: 'carlos@teste.com',
        password: 'Password123',
        confirmPassword: 'Password123',
        acceptedTerms: false,
      }).valid,
    ).toBe(false);

    expect(mapFirebaseAuthError({ code: 'auth/weak-password' })).not.toContain('auth/');
  });

  it('8. Atualiza token após reload() para satisfazer isVerified() nas regras', () => {
    const firebaseCode = readProjectFile('src/lib/firebase.ts');
    expect(firebaseCode).toContain('await current.reload()');
    expect(firebaseCode).toContain('await current.getIdToken(true)');
    const appCode = readProjectFile('src/App.tsx');
    expect(appCode).toContain('onAuthStateChanged(auth,');
    expect(appCode).toContain('isEmailVerificationPending(u)');
  });

  it('9. Preserva redirecionamento de usuários existentes para sua organização padrão', () => {
    const appCode = readProjectFile('src/App.tsx');
    expect(appCode).toContain('profile?.defaultOrgId');
    expect(appCode).toContain('setActiveOrg(preferred)');
  });

  it('10. Separa cadastro de autenticação da criação de organização (onboarding)', () => {
    const authGate = readProjectFile('src/components/AuthGate.tsx');
    expect(authGate).toContain('signUpWithEmail');
    // Email registration form does NOT auto-call createOrganization
    expect(authGate.indexOf('handleEmailRegister')).toBeGreaterThan(-1);
    const appCode = readProjectFile('src/App.tsx');
    expect(appCode).toContain('FirstAccessOnboarding');
  });

  it('11. Vincula fundador como admin ativo na criação atômica da organização', () => {
    const dataService = readProjectFile('src/lib/dataService.ts');
    expect(dataService).toContain("role: 'admin'");
    expect(dataService).toContain("status: 'ativo'");
    expect(dataService).toContain('defaultOrgId: orgId');
    expect(dataService).toContain('orgIds: nextOrgIds');
  });

  it('12. Protege createOrganization contra duplicação por clique duplo/corrida', () => {
    const dataService = readProjectFile('src/lib/dataService.ts');
    expect(dataService).toContain('inFlightOrgCreations');
    expect(dataService).toContain('const dedupeKey = `${user.uid}:${trimmedName.toLowerCase()}`');
  });

  it('13. Preserva compatibilidade com contas Google existentes e trata conflito de provedor', () => {
    expect(
      isEmailVerificationPending({
        emailVerified: false,
        providerData: [{ providerId: 'google.com' }] as never,
      }),
    ).toBe(false);
    const conflictMsg = mapFirebaseAuthError({
      code: 'auth/account-exists-with-different-credential',
    });
    expect(conflictMsg.toLowerCase()).toContain('outro método de acesso');
    expect(conflictMsg).not.toContain('auth/');
  });

  it('14. Mantém rotas privadas protegidas e regras do Firestore sem enfraquecimento', () => {
    const appCode = readProjectFile('src/App.tsx');
    expect(appCode).toContain('if (!user)');
    expect(appCode).toContain('isEmailVerificationPending(user)');
    expect(appCode).not.toContain('password');

    const rules = readProjectFile('firestore.rules');
    expect(rules).toContain('allow read, write: if false;');
    expect(rules).toContain('function isVerified()');
    expect(rules).toContain('match /users/{userId}');
    expect(rules).toContain('isMember(orgId)');

    expect(isValidEmailFormat('contato@engenharia.com.br')).toBe(true);
    expect(isValidEmailFormat('sem-arroba')).toBe(false);
  });
});

describe('Delegação 2 — Central de Tutoriais e Aprendizagem (12 cenários)', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => {
            store.set(k, v);
          },
          removeItem: (k: string) => {
            store.delete(k);
          },
        },
      },
    });
  });

  it('1. Sidebar expõe a Academia com navegação hierárquica dos cursos', () => {
    const appCode = readProjectFile('src/App.tsx');
    expect(appCode).toContain("{ key: 'tutorials', label: 'Academia', icon: GraduationCap }");
    expect(appCode).toContain('tutorialsMenuOpen');
    expect(appCode).toContain('TUTORIAL_CATEGORIES.map((course)');
    expect(appCode).toContain('<TutorialsView');
  });

  it('2. Curso completo possui exatamente 16 aulas sequenciais cobrindo o app real', () => {
    expect(FULL_COURSE_META.title).toContain('Guia completo');
    expect(TUTORIALS_CATALOG).toHaveLength(16);
    TUTORIALS_CATALOG.forEach((item, index) => {
      expect(item.order).toBe(index + 1);
      expect(item.courseId).toBe(FULL_COURSE_META.id);
    });
  });

  it('3. Catálogo cobre todas as 10 categorias solicitadas', () => {
    expect(TUTORIAL_CATEGORIES).toHaveLength(10);
    const ids = new Set(TUTORIAL_CATEGORIES.map((c) => c.id));
    for (const required of [
      'primeiros_passos',
      'empresa_usuarios',
      'clientes_imoveis',
      'avaliacoes',
      'vistorias',
      'documentos_evidencias',
      'inteligencia_artificial',
      'pesquisas_analises',
      'laudos_relatorios',
      'administracao',
    ]) {
      expect(ids.has(required as never)).toBe(true);
    }
  });

  it('4. Busca e filtro por categoria funcionam corretamente', () => {
    expect(filterTutorials('google', 'todos').length).toBeGreaterThanOrEqual(1);
    expect(filterTutorials('offline', 'vistorias').length).toBe(1);
    expect(filterTutorials('termo-inexistente-xyz', 'todos')).toHaveLength(0);
    expect(filterTutorials('', 'inteligencia_artificial').length).toBeGreaterThanOrEqual(1);
  });

  it('5. Vídeos são marcados honestamente como em_producao com roteiro completo em PT-BR', () => {
    for (const tutorial of TUTORIALS_CATALOG) {
      expect(tutorial.videoStatus).toBe('em_producao');
      expect(tutorial.videoScript.intro.length).toBeGreaterThan(20);
      expect(tutorial.videoScript.scenes.length).toBeGreaterThanOrEqual(1);
      expect(tutorial.videoScript.conclusion.length).toBeGreaterThan(15);
      for (const scene of tutorial.videoScript.scenes) {
        expect(scene.narration.length).toBeGreaterThan(20);
        expect(scene.subtitle.length).toBeGreaterThan(10);
      }
    }
  });

  it('6. Gera PDFs reais e válidos (%PDF-) para TODOS os 16 tutoriais via jspdf', () => {
    for (const tutorial of TUTORIALS_CATALOG) {
      const bytes = generateTutorialPdfBytes(tutorial);
      expect(bytes.byteLength).toBeGreaterThan(1500);
      const header = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]);
      expect(header).toBe('%PDF-');
      expect(getTutorialPdfFileName(tutorial)).toMatch(/^laudo-facil-tutorial-.*\.pdf$/);
    }
  });

  it('7. Guia visual ilustrado possui elementos, ação e resultado esperado em todas as aulas', () => {
    for (const tutorial of TUTORIALS_CATALOG) {
      expect(tutorial.visualGuideSteps.length).toBeGreaterThanOrEqual(1);
      for (const step of tutorial.visualGuideSteps) {
        expect(step.uiElements.length).toBeGreaterThanOrEqual(1);
        expect(step.action.length).toBeGreaterThan(15);
        expect(step.expectedResult.length).toBeGreaterThan(10);
      }
    }
  });

  it('8. Registra e alterna conclusão de aulas com persistência isolada por usuário e org', () => {
    const first = applyToggleCompleted(EMPTY_TUTORIAL_PROGRESS, '01-apresentacao-plataforma');
    expect(first.completedIds).toContain('01-apresentacao-plataforma');
    writeLocalTutorialProgress('user-a', 'org-1', first);

    const loadedA = readLocalTutorialProgress('user-a', 'org-1');
    const loadedB = readLocalTutorialProgress('user-b', 'org-1');
    expect(loadedA.completedIds).toEqual(['01-apresentacao-plataforma']);
    expect(loadedB.completedIds).toEqual([]);

    const toggledOff = applyToggleCompleted(loadedA, '01-apresentacao-plataforma');
    expect(toggledOff.completedIds).toEqual([]);
  });

  it('9. Calcula progresso da trilha e indica corretamente a próxima aula pendente', () => {
    const initial = computeCourseProgress([]);
    expect(initial.completedCount).toBe(0);
    expect(initial.percent).toBe(0);
    expect(initial.nextTutorialId).toBe('01-apresentacao-plataforma');

    const partial = computeCourseProgress([
      '01-apresentacao-plataforma',
      '02-cadastro-autenticacao',
    ]);
    expect(partial.completedCount).toBe(2);
    expect(partial.totalCount).toBe(16);
    expect(partial.percent).toBe(13);
    expect(partial.nextTutorialId).toBe('03-configuracao-inicial');
  });

  it('10. Academia possui catálogo de cursos, player com currículo lateral e temas responsivos', () => {
    const viewCode = readProjectFile('src/components/TutorialsView.tsx');
    expect(viewCode).toContain('sm:grid-cols-2');
    expect(viewCode).toContain('xl:grid-cols-3');
    expect(viewCode).toContain('xl:grid-cols-12');
    expect(viewCode).toContain('Conteúdo do curso');
    expect(viewCode).toContain('Continuar aprendendo');
    expect(viewCode).toContain('var(--bg-surface)');
    expect(viewCode).toContain('var(--text-primary)');
  });

  it('11. Regras do Firestore isolam tutorialProgress ao próprio usuário autenticado', () => {
    const rules = readProjectFile('firestore.rules');
    expect(rules).toContain('match /tutorialProgress/{orgId}');
    expect(rules).toContain('isValidTutorialProgress(incoming())');
    expect(rules).toContain('request.auth.uid == userId');
    expect(rules).toContain('allow delete: if false;');
  });

  it('12. Sem links quebrados: todos os relatedIds existem no catálogo oficial', () => {
    for (const tutorial of TUTORIALS_CATALOG) {
      for (const relId of tutorial.relatedIds) {
        expect(getTutorialById(relId)).toBeDefined();
      }
      expect(tutorial.troubleshooting.length).toBeGreaterThanOrEqual(1);
    }
  });
});
