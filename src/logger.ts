/**
 * Logger simples para a POC de login no GitHub.
 * Imprime passos executados e evidências para observabilidade.
 */

const PREFIX = "[github-login]";

export function logStep(message: string): void {
  console.log(`${PREFIX} ${message}`);
}

export function logInfo(message: string, detail?: string): void {
  if (detail) {
    console.log(`${PREFIX} ${message} ${detail}`);
  } else {
    console.log(`${PREFIX} ${message}`);
  }
}

export function logError(message: string, error?: unknown): void {
  if (error instanceof Error) {
    console.error(`${PREFIX} [ERRO] ${message}`, error.message);
  } else if (error !== undefined) {
    console.error(`${PREFIX} [ERRO] ${message}`, error);
  } else {
    console.error(`${PREFIX} [ERRO] ${message}`);
  }
}

export function logEvidence(evidence: string, url?: string): void {
  logInfo("Evidência:", evidence);
  if (url) {
    logInfo("URL atual:", url);
  }
}
