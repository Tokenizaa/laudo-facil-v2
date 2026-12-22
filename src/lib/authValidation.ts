import type { User } from 'firebase/auth';

export type PasswordStrengthLevel = 'fraca' | 'razoavel' | 'boa' | 'forte';

export interface PasswordRequirements {
  minLength: boolean;
  hasUppercase: boolean;
  hasLowercase: boolean;
  hasNumber: boolean;
  hasSpecial: boolean;
}

export interface PasswordEvaluation {
  requirements: PasswordRequirements;
  isValid: boolean;
  score: number; // 0..4
  level: PasswordStrengthLevel;
  label: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const PASSWORD_RESET_CONFIRMATION_MESSAGE =
  'Se houver uma conta cadastrada para este e-mail, enviaremos as instruções para redefinir sua senha. Verifique também a caixa de spam.';

export const EMAIL_VERIFICATION_COOLDOWN_SECONDS = 45;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmailFormat(email: string): boolean {
  const normalized = normalizeEmail(email);
  return normalized.length > 0 && normalized.length <= 180 && EMAIL_PATTERN.test(normalized);
}

export function evaluatePassword(password: string): PasswordEvaluation {
  const requirements: PasswordRequirements = {
    minLength: password.length >= 8,
    hasUppercase: /[A-Z]/.test(password),
    hasLowercase: /[a-z]/.test(password),
    hasNumber: /\d/.test(password),
    hasSpecial: /[^A-Za-z0-9]/.test(password),
  };

  const isValid =
    requirements.minLength &&
    requirements.hasUppercase &&
    requirements.hasLowercase &&
    requirements.hasNumber;

  let points = 0;
  if (requirements.minLength) points += 1;
  if (requirements.hasUppercase && requirements.hasLowercase) points += 1;
  if (requirements.hasNumber) points += 1;
  if (requirements.hasSpecial || password.length >= 12) points += 1;

  if (password.length === 0) {
    return { requirements, isValid: false, score: 0, level: 'fraca', label: 'Muito fraca' };
  }
  if (!requirements.minLength || points <= 1) {
    return { requirements, isValid, score: 1, level: 'fraca', label: 'Fraca' };
  }
  if (points === 2) {
    return { requirements, isValid, score: 2, level: 'razoavel', label: 'Razoável' };
  }
  if (points === 3) {
    return { requirements, isValid, score: 3, level: 'boa', label: 'Boa' };
  }
  return { requirements, isValid, score: 4, level: 'forte', label: 'Forte' };
}

export interface RegistrationValidationInput {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
  acceptedTerms: boolean;
}

export interface ValidationResult {
  valid: boolean;
  message?: string;
}

export function validateLoginForm(email: string, password: string): ValidationResult {
  if (!isValidEmailFormat(email)) {
    return { valid: false, message: 'Informe um endereço de e-mail válido.' };
  }
  if (!password || password.length === 0) {
    return { valid: false, message: 'Informe sua senha para entrar.' };
  }
  return { valid: true };
}

export function validateRegistrationForm(input: RegistrationValidationInput): ValidationResult {
  const cleanName = input.fullName.trim();
  if (cleanName.length < 3) {
    return { valid: false, message: 'Informe seu nome completo (mínimo de 3 caracteres).' };
  }
  if (cleanName.length > 120) {
    return { valid: false, message: 'O nome completo deve ter no máximo 120 caracteres.' };
  }
  if (!isValidEmailFormat(input.email)) {
    return { valid: false, message: 'Informe um endereço de e-mail válido.' };
  }
  const passwordEval = evaluatePassword(input.password);
  if (!passwordEval.isValid) {
    return {
      valid: false,
      message:
        'A senha deve ter ao menos 8 caracteres, incluindo letra maiúscula, letra minúscula e número.',
    };
  }
  if (input.password !== input.confirmPassword) {
    return { valid: false, message: 'A confirmação de senha não coincide com a senha informada.' };
  }
  if (!input.acceptedTerms) {
    return {
      valid: false,
      message: 'É necessário aceitar os Termos de Uso e a Política de Privacidade para continuar.',
    };
  }
  return { valid: true };
}

/**
 * Returns true when the authenticated user signed in with email/password
 * and has not verified their email address yet.
 * Google accounts already carry verified emails from the identity provider.
 */
export function isEmailVerificationPending(
  user: Pick<User, 'emailVerified' | 'providerData'> | null | undefined,
): boolean {
  if (!user) return false;
  if (user.emailVerified) return false;
  const providers = Array.isArray(user.providerData) ? user.providerData : [];
  const usesPassword = providers.some((p) => p?.providerId === 'password');
  const usesGoogle = providers.some((p) => p?.providerId === 'google.com');
  return usesPassword && !usesGoogle;
}

/**
 * Maps Firebase Auth error codes to clear, safe Brazilian Portuguese messages.
 * Never exposes internal error codes, stack traces, tokens, or passwords.
 */
export function mapFirebaseAuthError(error: unknown): string {
  const candidate = error as { code?: unknown } | null | undefined;
  const code = typeof candidate?.code === 'string' ? candidate.code : 'auth/unknown';

  const friendlyMessages: Record<string, string> = {
    'auth/invalid-credential':
      'E-mail ou senha incorretos. Confira os dados informados ou use a opção para redefinir sua senha.',
    'auth/wrong-password':
      'E-mail ou senha incorretos. Confira os dados informados ou use a opção para redefinir sua senha.',
    'auth/user-not-found':
      'E-mail ou senha incorretos. Confira os dados informados ou crie uma nova conta.',
    'auth/invalid-email': 'O endereço de e-mail informado não é válido.',
    'auth/email-already-in-use':
      'Este e-mail já possui uma conta cadastrada. Tente entrar com sua senha ou usar o acesso com Google.',
    'auth/weak-password':
      'A senha escolhida é muito fraca. Utilize pelo menos 8 caracteres com letras maiúsculas, minúsculas e números.',
    'auth/user-disabled':
      'Esta conta está temporariamente desativada. Entre em contato com o administrador da organização.',
    'auth/too-many-requests':
      'Muitas tentativas seguidas. Aguarde alguns minutos antes de tentar novamente.',
    'auth/network-request-failed':
      'Não foi possível conectar ao servidor de autenticação. Verifique sua conexão com a internet.',
    'auth/account-exists-with-different-credential':
      'Já existe uma conta cadastrada com este e-mail usando outro método de acesso. Entre com o método original para proteger sua conta.',
    'auth/credential-already-in-use':
      'Esta credencial já está vinculada a outra conta.',
    'auth/operation-not-allowed':
      'Este método de autenticação ainda não está habilitado no projeto. Ative-o no painel de configuração de autenticação.',
    'auth/unauthorized-domain':
      'Este endereço ainda não está autorizado para login. Adicione o domínio nas configurações de autenticação.',
    'auth/popup-blocked':
      'O navegador bloqueou a janela de login do Google. Permita janelas pop-up para este site ou entre com e-mail e senha.',
    'auth/popup-closed-by-user':
      'A janela de autenticação foi fechada antes da conclusão.',
    'auth/cancelled-popup-request':
      'Uma nova solicitação de acesso foi iniciada. Tente novamente.',
    'auth/requires-recent-login':
      'Por segurança, saia e entre novamente antes de concluir esta ação.',
    'auth/invalid-oauth-client-id':
      'A configuração do acesso Google está incompleta neste ambiente.',
  };

  return (
    friendlyMessages[code] ||
    'Não foi possível concluir a autenticação no momento. Verifique sua conexão e tente novamente.'
  );
}
