/**
 * Tipos usados no fluxo de login no GitHub.
 */

export interface LoginCredentials {
  username: string;
  password: string;
  otp?: string;
}

export interface LoginResult {
  success: boolean;
  evidence?: string;
  url?: string;
  error?: string;
}

/** Resultado do extract para verificar se está logado. */
export interface LoggedInState {
  isLoggedIn: boolean;
  evidence: string;
}

/** Resultado do extract para detectar tela de 2FA. */
export interface TwoFactorState {
  isTwoFactorScreen: boolean;
  evidence: string;
}

/** Resultado do extract para detectar captcha/checkpoint/erro. */
export interface ErrorScreenState {
  hasCaptchaOrCheckpoint: boolean;
  hasCredentialError: boolean;
  message?: string;
  evidence: string;
}
