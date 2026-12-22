import { Building2, LogIn, Mail, Plus, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { createOrganization } from '../lib/dataService';
import { signInWithGoogle } from '../lib/firebase';
import type { Organization } from '../types/domain';
import { EmailRegistrationForm } from './EmailVerificationScreen';
import { PWAInstallButton } from './PWAInstallButton';
import { AlertBanner, Button, Field, Input, ThemeSwitcher } from './ui/DesignSystem';

interface AuthGateProps {
  mode: 'login' | 'onboarding';
  onOrgReady: (org: Organization) => void;
  availableOrgs?: Organization[];
  onSelectOrg?: (org: Organization) => void;
}

export function AuthGate({ mode, onOrgReady, availableOrgs = [], onSelectOrg }: AuthGateProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [orgName, setOrgName] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [city, setCity] = useState('São Paulo');
  const [stateCode, setStateCode] = useState('SP');
  const [creating, setCreating] = useState(false);
  const [showRegistration, setShowRegistration] = useState(false);

  const handleLogin = async () => {
    setError(null);
    setSigningIn(true);
    try {
      const result = await signInWithGoogle();
      if (result.requiresStandalone) {
        setError('A prévia do AI Studio não permite concluir o login incorporado. Uma nova aba foi aberta: conclua o acesso nela.');
      }
    } catch (err) {
      const authError = err as { code?: string; message?: string };
      const code = typeof authError?.code === 'string' ? authError.code : 'auth/unknown';
      const detail = typeof authError?.message === 'string' ? authError.message : 'Erro sem mensagem retornada pelo Firebase.';
      console.error('[Google Authentication] Falha no login Google:', { code, message: detail, origin: window.location.origin });
      const friendlyErrors: Record<string, string> = {
        'auth/operation-not-allowed': 'O provedor Google não está habilitado no Firebase Authentication.',
        'auth/unauthorized-domain': 'O domínio atual não está autorizado no Firebase Authentication.',
        'auth/popup-blocked': 'O navegador bloqueou a janela de autenticação. Abra o sistema em uma aba independente e tente novamente.',
        'auth/standalone-required': 'O navegador bloqueou a nova aba. Abra o endereço publicado do sistema em uma aba independente e entre com Google.',
        'auth/popup-closed-by-user': 'A janela de autenticação foi fechada antes da conclusão.',
        'auth/cancelled-popup-request': 'Outra janela de autenticação foi iniciada. Tente novamente.',
        'auth/network-request-failed': 'Falha de rede ao comunicar com o Google/Firebase.',
        'auth/invalid-oauth-client-id': 'O Client ID OAuth configurado é inválido.',
      };
      setError(friendlyErrors[code] || 'Não foi possível concluir a autenticação. Verifique sua conexão e tente novamente.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (orgName.trim().length < 2) {
      setError('Informe o nome da empresa ou escritório técnico.');
      return;
    }
    setError(null);
    setCreating(true);
    try {
      const org = await createOrganization({
        name: orgName.trim(),
        cnpj: cnpj.trim() || undefined,
        city: city.trim() || undefined,
        state: stateCode.trim() || undefined,
      });
      onOrgReady(org);
    } catch (err) {
      console.error(err);
      setError('Falha ao registrar organização. Verifique sua conexão e permissões.');
    } finally {
      setCreating(false);
    }
  };

  const handleRegistered = (email: string) => {
    setError(null);
    setShowRegistration(false);
    // O fluxo de verificação de e-mail é gerenciado pelo App.tsx via onAuthStateChanged.
    // Apenas sinaliza que o cadastro foi iniciado.
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] grid lg:grid-cols-12 items-stretch">
      {/* Left visual panel */}
      <div className="relative hidden lg:flex lg:col-span-7 bg-[#0B1120] overflow-hidden flex-col justify-between p-12 xl:p-14">
        <img
          src="/src/assets/images/hero_engineering_studio_1797737137403.jpg"
          alt="Escritório de engenharia de avaliações e vistorias técnicas"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover opacity-50"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#080D18]/95 via-[#0B1120]/65 to-[#0B1120]/50" />

        <div className="relative z-10 flex items-center justify-between gap-4">
          <span className="font-display text-[22px] font-bold tracking-tight text-white">
            BaseTécnica
          </span>
          <span className="text-[15px] text-slate-200 font-medium">
            ABNT NBR 14653 · NBR 13752
          </span>
        </div>

        <div className="relative z-10 max-w-2xl">
          <h1 className="font-display text-[40px] xl:text-[44px] font-bold tracking-tight text-white leading-[1.14]">
            Avaliações imobiliárias, vistorias e perícias com rigor técnico.
          </h1>
          <p className="mt-5 text-[17px] text-slate-200 leading-relaxed max-w-xl">
            Modelos nativos prontos para operação, motor estatístico reproduzível, registro de campo mobile offline e isolamento multiempresa.
          </p>
          <div className="mt-10 grid grid-cols-3 gap-6 border-t border-white/20 pt-7">
            <div>
              <p className="text-[32px] font-bold tabular-nums text-white leading-none">6</p>
              <p className="text-[15px] text-slate-200 mt-2">Modelos nativos</p>
            </div>
            <div>
              <p className="text-[32px] font-bold tabular-nums text-white leading-none">4</p>
              <p className="text-[15px] text-slate-200 mt-2">Métodos NBR 14653</p>
            </div>
            <div>
              <p className="text-[32px] font-bold text-white leading-none">PWA</p>
              <p className="text-[15px] text-slate-200 mt-2">Campo e offline</p>
            </div>
          </div>
        </div>
      </div>

      {/* Right auth/onboarding panel */}
      <div className="lg:col-span-5 flex flex-col justify-between p-6 sm:p-10 lg:p-12 xl:p-14 bg-[var(--bg-surface)] border-l border-[var(--border-subtle)]">
        <div className="flex items-center justify-between gap-3">
          <span className="font-display text-[20px] font-bold text-[var(--text-primary)] lg:hidden">
            BaseTécnica
          </span>
          <div className="ml-auto flex items-center gap-2">
            <ThemeSwitcher variant="compact" />
            <PWAInstallButton />
          </div>
        </div>

        <div className="my-auto py-8 max-w-md w-full mx-auto">
          {mode === 'login' ? (
            <>
              {showRegistration ? (
                <>
                  <Button
                    variant="ghost"
                    onClick={() => setShowRegistration(false)}
                    className="w-full text-left text-sm text-[var(--text-muted)] mb-4"
                  >
                    ← Voltar ao login
                  </Button>
                  <EmailRegistrationForm onRegistered={handleRegistered} />
                </>
              ) : (
                <>
                  <h2 className="font-display text-[28px] sm:text-[30px] font-bold text-[var(--text-primary)] tracking-tight">
                    Acesso profissional
                  </h2>
                  <p className="mt-3 text-[16px] text-[var(--text-secondary)] leading-relaxed">
                    Entre com sua conta Google ou crie uma nova conta com e-mail e senha para acessar
                    sua organização, trabalhos técnicos, pesquisas de mercado e laudos versionados.
                  </p>

                  {error && (
                    <AlertBanner tone="error" className="mt-5">
                      {error}
                    </AlertBanner>
                  )}

                  <Button
                    variant="primary"
                    size="lg"
                    disabled={signingIn}
                    onClick={handleLogin}
                    className="mt-4 w-full"
                  >
                    <LogIn className="h-5 w-5" aria-hidden="true" />
                    {signingIn ? 'Autenticando...' : 'Entrar com Google'}
                  </Button>

                  <div className="mt-5 flex items-center gap-3 w-full">
                    <Button
                      variant="ghost"
                      size="lg"
                      onClick={() => setShowRegistration(true)}
                      className="w-full"
                    >
                      <UserPlus className="h-4 w-4" aria-hidden="true" />
                      Criar conta com e-mail
                    </Button>
                  </div>

                  <p className="mt-6 text-[15px] text-[var(--text-muted)] leading-relaxed">
                    Isolamento rigoroso por organização (multi-tenant), registro de auditoria imutável e proteção de dados conforme LGPD.
                  </p>
                </>
              )}
            </>
          ) : (
            <>
              <h2 className="font-display text-[28px] font-bold text-[var(--text-primary)] tracking-tight">
                Configure sua organização
              </h2>
              <p className="mt-2.5 text-[16px] text-[var(--text-secondary)] leading-relaxed">
                Crie um ambiente isolado para seu escritório ou atuação autônoma. Você será registrado como administrador inicial.
              </p>

              {availableOrgs.length > 0 && onSelectOrg && (
                <div className="mt-6 space-y-2.5 border-b border-[var(--border-subtle)] pb-6">
                  <p className="text-[15px] font-medium text-[var(--text-secondary)]">
                    Organizações disponíveis
                  </p>
                  {availableOrgs.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => onSelectOrg(o)}
                      className="w-full flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-4 py-3.5 text-left hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]">
                        <Building2 className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
                        {o.name}
                      </span>
                      <span className="text-[14px] font-medium text-[var(--accent-primary-fg)]">
                        Acessar
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <form onSubmit={handleCreateOrg} className="mt-6 space-y-4">
                <Field label="Razão social ou nome do escritório" htmlFor="org-name" required>
                  <Input
                    id="org-name"
                    type="text"
                    required
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="Ex.: Engenharia & Avaliações Silva Ltda."
                  />
                </Field>
                <Field label="CNPJ (opcional para autônomo)" htmlFor="org-cnpj">
                  <Input
                    id="org-cnpj"
                    type="text"
                    value={cnpj}
                    onChange={(e) => setCnpj(e.target.value)}
                    placeholder="00.000.000/0001-00"
                    className="font-mono tabular-nums"
                  />
                </Field>
                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-2">
                    <Field label="Município" htmlFor="org-city">
                      <Input
                        id="org-city"
                        type="text"
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                      />
                    </Field>
                  </div>
                  <Field label="UF" htmlFor="org-uf">
                    <Input
                      id="org-uf"
                      type="text"
                      maxLength={2}
                      value={stateCode}
                      onChange={(e) => setStateCode(e.target.value.toUpperCase())}
                      className="font-mono uppercase"
                    />
                  </Field>
                </div>

                {error && <AlertBanner tone="error">{error}</AlertBanner>}

                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  disabled={creating}
                  className="w-full"
                >
                  <Plus className="h-5 w-5" aria-hidden="true" />
                  {creating ? 'Criando organização...' : 'Criar organização e entrar'}
                </Button>
              </form>
            </>
          )}
        </div>

        <p className="text-[14px] text-[var(--text-muted)]">
          BaseTécnica · Plataforma técnica de engenharia diagnóstica e avaliações
        </p>
      </div>
    </div>
  );
}
