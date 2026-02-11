import "dotenv/config";
import * as readline from "node:readline";
import { Stagehand } from "@browserbasehq/stagehand";
import { z } from "zod";
import type { LoginCredentials, LoginResult } from "./types.js";
import { logEvidence, logError, logInfo, logStep } from "./logger.js";

const GITHUB_LOGIN_URL = "https://github.com/login";
const DEFAULT_MODEL = "openai/gpt-4o";

const LoggedInSchema = z.object({
  isLoggedIn: z.boolean().describe("True if user is logged in (e.g. avatar, profile menu, or not on /login)"),
  evidence: z.string().describe("Short explanation of what you see on the page"),
});

const TwoFactorSchema = z.object({
  isTwoFactorScreen: z.boolean().describe("True if the page is asking for a 2FA/OTP code (verification code input)"),
  evidence: z.string().describe("What you see on the page"),
});

const ErrorScreenSchema = z.object({
  hasCaptchaOrCheckpoint: z.boolean().describe("True if there is a captcha or security checkpoint"),
  hasCredentialError: z.boolean().describe("True if there is an error message about wrong username/password"),
  message: z.string().optional().describe("Error message text if visible"),
  evidence: z.string().describe("What you see on the page"),
});

export function getStagehandConfig() {
  const apiKey = process.env.BROWSERBASE_API_KEY;
  const projectId = process.env.BROWSERBASE_PROJECT_ID;
  const model = process.env.STAGEHAND_MODEL ?? DEFAULT_MODEL;
  if (!apiKey || !projectId) {
    throw new Error(
      "BROWSERBASE_API_KEY e BROWSERBASE_PROJECT_ID são obrigatórios. Defina no .env ou ambiente."
    );
  }
  return { apiKey, projectId, model };
}

export interface StagehandOptions {
  /** Ativa resolução automática de captchas pelo Browserbase (útil para sites como Coinbase). */
  solveCaptchas?: boolean;
}

export function createStagehand(options?: StagehandOptions): Stagehand {
  const { apiKey, projectId, model } = getStagehandConfig();
  const base = {
    env: "BROWSERBASE" as const,
    apiKey,
    projectId,
    model,
  };
  if (options?.solveCaptchas) {
    return new Stagehand({
      ...base,
      browserbaseSessionCreateParams: {
        browserSettings: { solveCaptchas: true },
      },
    });
  }
  return new Stagehand(base);
}

function askOtpFromStdin(): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question("Código 2FA/OTP (digite e pressione Enter): ", (answer) => {
      rl.close();
      resolve((answer ?? "").trim());
    });
  });
}

function getOtp(credentials: LoginCredentials): string | undefined {
  return credentials.otp ?? process.env.GITHUB_OTP ?? undefined;
}

async function fillLoginFormDeterministic(
  stagehand: Stagehand,
  username: string,
  password: string
): Promise<boolean> {
  const page = stagehand.context.pages()[0];
  try {
    await page.waitForSelector("#login_field", { state: "visible", timeout: 10000 });
    await page.locator("#login_field").fill(username);
    await page.locator("#password").fill(password);
    await page.locator('input[type="submit"]').click();
    return true;
  } catch {
    return false;
  }
}

async function checkErrorScreen(stagehand: Stagehand): Promise<{
  hasCaptchaOrCheckpoint: boolean;
  hasCredentialError: boolean;
  message?: string;
  evidence: string;
}> {
  const extracted = await stagehand.extract(
    "Look at the page. Is there a captcha, security checkpoint, or an error message about wrong username/password? Extract accordingly.",
    ErrorScreenSchema
  );
  return {
    hasCaptchaOrCheckpoint: extracted.hasCaptchaOrCheckpoint,
    hasCredentialError: extracted.hasCredentialError,
    message: extracted.message,
    evidence: extracted.evidence,
  };
}

async function checkTwoFactor(stagehand: Stagehand): Promise<boolean> {
  const extracted = await stagehand.extract(
    "Is this page asking for a two-factor authentication code or OTP (verification code)? Look for an input for a code.",
    TwoFactorSchema
  );
  return extracted.isTwoFactorScreen;
}

async function checkLoggedIn(stagehand: Stagehand): Promise<{ isLoggedIn: boolean; evidence: string }> {
  const extracted = await stagehand.extract(
    "Is the user logged into GitHub? Consider: presence of user avatar in header, profile/menu button, or URL is not /login. Reply with isLoggedIn and a short evidence.",
    LoggedInSchema
  );
  return { isLoggedIn: extracted.isLoggedIn, evidence: extracted.evidence };
}

async function submitOtpWithAct(stagehand: Stagehand, otp: string): Promise<void> {
  await stagehand.act(
    `Enter the two-factor authentication code "${otp}" in the verification code input field and submit the form (click the Verify or Submit button).`
  );
}

export async function runGitHubLogin(credentials: LoginCredentials): Promise<LoginResult> {
  const stagehand = createStagehand();
  try {
    await stagehand.init();
    const page = stagehand.context.pages()[0];

    logStep("Abrindo página de login");
    await page.goto(GITHUB_LOGIN_URL, { waitUntil: "domcontentloaded", timeoutMs: 30000 });
    logInfo("URL atual:", page.url());

    logStep("Preenchendo usuário");
    logStep("Preenchendo senha");
    const filled = await fillLoginFormDeterministic(
      stagehand,
      credentials.username,
      credentials.password
    );
    if (!filled) {
      logStep("Fallback: usando act() para preencher login e senha");
      await stagehand.act(
        `Type "${credentials.username}" in the username or email field, then type the password in the password field (use a placeholder like "***" if you cannot see it), and click the "Sign in" button.`
      );
    }
    logStep("Submetendo");

    await page.waitForLoadState("domcontentloaded", 15000).catch(() => {});

    const currentUrl = page.url();
    logStep("Verificando login");
    logInfo("URL após submit:", currentUrl);

    const errorState = await checkErrorScreen(stagehand);
    if (errorState.hasCaptchaOrCheckpoint) {
      const msg =
        errorState.message ??
        "Captcha ou checkpoint de segurança detectado. Resolva manualmente ou use conta sem 2FA para POC.";
      logError("Captcha/checkpoint detectado.", msg);
      logEvidence(errorState.evidence ?? "N/A", currentUrl);
      return { success: false, error: msg, url: currentUrl };
    }
    if (errorState.hasCredentialError) {
      const msg = errorState.message ?? "Credenciais inválidas (usuário ou senha incorretos).";
      logError("Erro de credenciais.", msg);
      logEvidence(errorState.evidence ?? "N/A", currentUrl);
      return { success: false, error: msg, url: currentUrl };
    }

    let twoFactorDetected = await checkTwoFactor(stagehand);
    if (twoFactorDetected) {
      logStep("2FA detectado");
      let otp = getOtp(credentials);
      if (!otp) {
        logInfo("GITHUB_OTP não definido; solicitando código via terminal.");
        otp = await askOtpFromStdin();
      } else {
        logInfo("Usando GITHUB_OTP do ambiente.");
      }
      if (!otp) {
        logError("Código OTP não informado. Encerrando.");
        return {
          success: false,
          error: "2FA exigido e nenhum código OTP fornecido (GITHUB_OTP ou stdin).",
          url: currentUrl,
        };
      }
      await submitOtpWithAct(stagehand, otp);
      await page.waitForLoadState("domcontentloaded", 15000).catch(() => {});
    } else {
      logStep("2FA não detectado");
    }

    const { isLoggedIn, evidence } = await checkLoggedIn(stagehand);
    const finalUrl = page.url();
    logEvidence(evidence, finalUrl);

    if (isLoggedIn) {
      logStep("Sucesso");
      return { success: true, evidence, url: finalUrl };
    }

    const errorAgain = await checkErrorScreen(stagehand);
    if (errorAgain.hasCaptchaOrCheckpoint || errorAgain.hasCredentialError) {
      const msg =
        errorAgain.message ??
        (errorAgain.hasCaptchaOrCheckpoint
          ? "Captcha/checkpoint detectado após login."
          : "Erro de credenciais.");
      logError("Falha após verificação.", msg);
      return { success: false, error: msg, url: finalUrl };
    }

    logStep("Falha");
    return { success: false, evidence, url: finalUrl };
  } catch (err) {
    logError("Exceção durante login", err);
    const page = stagehand.context.pages()[0];
    const url = page?.url?.() ?? "";
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
      url,
    };
  } finally {
    await stagehand.close().catch((e) => logError("Erro ao fechar Stagehand", e));
  }
}
