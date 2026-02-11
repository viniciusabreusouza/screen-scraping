import "dotenv/config";
import * as readline from "node:readline";
import { Stagehand } from "@browserbasehq/stagehand";
import { z } from "zod";
import { createStagehand } from "./githubLogin.js";
import type { LoginCredentials, LoginResult } from "./types.js";
import { logEvidence, logError, logInfo, logStep } from "./logger.js";

const COINBASE_LOGIN_URL = "https://www.coinbase.com/signin";

const LoggedInSchema = z.object({
  isLoggedIn: z
    .boolean()
    .describe(
      "True if user is logged into Coinbase (e.g. dashboard, portfolio, account menu, or URL is not /signin)"
    ),
  evidence: z.string().describe("Short explanation of what you see on the page"),
});

const TwoFactorSchema = z.object({
  isTwoFactorScreen: z
    .boolean()
    .describe(
      "True if the page is asking for a 2FA/OTP or verification code (code input field)"
    ),
  evidence: z.string().describe("What you see on the page"),
});

const ErrorScreenSchema = z.object({
  hasCaptchaOrCheckpoint: z
    .boolean()
    .describe("True if there is a captcha or security checkpoint"),
  hasCredentialError: z
    .boolean()
    .describe("True if there is an error message about wrong email/password"),
  message: z.string().optional().describe("Error message text if visible"),
  evidence: z.string().describe("What you see on the page"),
});

const VerifyDeviceSchema = z.object({
  isVerifyDeviceScreen: z
    .boolean()
    .describe(
      "True if the page asks to verify device or check email (e.g. 'verify your device', 'check your email', 'unrecognized device', 'click the button in the same browser')"
    ),
  evidence: z.string().describe("What you see on the page"),
});

// ============================================================================
// Helper Functions
// ============================================================================

function getOtp(credentials: LoginCredentials): string | undefined {
  return credentials.otp ?? process.env.COINBASE_OTP ?? undefined;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Waits for user to type OTP in console. No time limit (SMS can take minutes). */
function askOtpFromStdin(): Promise<string> {
  return new Promise((resolve) => {
    const ask = (): void => {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      rl.question(
        "Enter the 6-digit code (SMS) and press Enter (can take time—we wait indefinitely): ",
        (answer) => {
          rl.close();
          const code = (answer ?? "").trim();
          if (code) {
            resolve(code);
            return;
          }
          logInfo("Empty code. When you receive the SMS, enter the 6 digits below.");
          ask();
        }
      );
    };
    ask();
  });
}

/** Waits for user to confirm device in email (click verification link) and press Enter. */
function askConfirmDeviceFromStdin(): Promise<void> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(
      "Open the Coinbase email, click the verification button in the SAME browser. When done, press Enter here: ",
      () => {
        rl.close();
        resolve();
      }
    );
  });
}

// ============================================================================
// Step Functions
// ============================================================================

/** Step 1: Submit email on first page */
async function submitEmail(stagehand: Stagehand, email: string): Promise<void> {
  const page = stagehand.context.pages()[0];
  logStep("Step 1: Submitting email");
  
  try {
    const emailSelector = 'input[type="email"]';
    const continueSelector = 'button[type="submit"]';
    await page.waitForSelector(emailSelector, { state: "visible", timeout: 10000 });
    await page.locator(emailSelector).fill(email);
    await page.locator(continueSelector).click();
    logInfo("Email submitted successfully");
  } catch {
    logStep("Fallback: Using act() to submit email");
    await stagehand.act(
      `In the email field, type: ${email}. Then click the "Continuar" (Continue) button. This is the first step; only the email field and Continue button are on this page.`
    );
  }
  
  await page.waitForLoadState("domcontentloaded", 15000).catch(() => {});
}

/** Step 2: Submit password on second page */
async function submitPassword(stagehand: Stagehand, password: string): Promise<void> {
  const page = stagehand.context.pages()[0];
  logStep("Step 2: Submitting password");
  
  try {
    const passwordSelector = 'input[type="password"]';
    const continueSelector = 'button[type="submit"]';
    await page.waitForSelector(passwordSelector, { state: "visible", timeout: 10000 });
    await page.locator(passwordSelector).fill(password);
    await page.locator(continueSelector).click();
    logInfo("Password submitted successfully");
  } catch {
    logStep("Fallback: Using act() to submit password");
    await stagehand.act(
      `You are now on the second step: the password page. The email is already shown. In the password field, type: "${password}". Then click the "Continuar" (Continue) button to submit the login.`
    );
  }
  
  await page.waitForLoadState("domcontentloaded", 15000).catch(() => {});
  await delay(3000); // Give page time to process and show next screen (2FA or device verification)
  logStep("Waiting for page to load after password submission...");
}

/** Step 3: Handle OTP/2FA if required */
async function handleOtpIfNeeded(stagehand: Stagehand, credentials: LoginCredentials): Promise<boolean> {
  const page = stagehand.context.pages()[0];
  
  // Check if 2FA screen is present
  const isTwoFactor = await checkTwoFactor(stagehand);
  if (!isTwoFactor) {
    logStep("Step 3: No OTP required");
    return false;
  }
  
  logStep("Step 3: OTP/2FA required");
  logInfo("2FA screen detected - will request OTP code from user");
  
  // Check for captcha but don't fail - just wait for it to resolve
  // The captcha might be present on the 2FA page, but we still need to ask for OTP
  try {
    const errorState = await checkErrorScreen(stagehand);
    if (errorState.hasCaptchaOrCheckpoint) {
      logInfo("Captcha/reCAPTCHA detected on 2FA page; waiting for resolution (solveCaptchas active).");
      logInfo("Note: We will still ask for OTP code even if captcha is present.");
      await delay(10000);
    }
  } catch (err) {
    // If error check fails, continue anyway - we still need to ask for OTP
    logInfo("Error checking for captcha, but continuing to request OTP...");
  }
  
  // ALWAYS ask for OTP if 2FA screen is detected
  // This is the critical part - we must ask for OTP even if there's a captcha
  logStep("Requesting OTP code from user...");
  let otp = getOtp(credentials);
  if (!otp) {
    logStep("Waiting for SMS code. Can take seconds or minutes—no time limit.");
    logStep("Please enter the 6-digit code when you receive it:");
    otp = await askOtpFromStdin();
  } else {
    logInfo("Using COINBASE_OTP from environment.");
  }
  
  if (!otp || otp.trim().length === 0) {
    throw new Error("2FA required but no OTP code provided (COINBASE_OTP or stdin).");
  }
  
  logStep(`OTP code received: ${otp.replace(/\d/g, '*')} (submitting...)`);
  
  // Submit OTP
  await submitOtp(stagehand, otp);
  await page.waitForLoadState("domcontentloaded", 15000).catch(() => {});
  await delay(3000); // Give page time to process OTP
  
  logStep("OTP submitted successfully");
  return true; // OTP was submitted
}

/** Submit OTP code */
async function submitOtp(stagehand: Stagehand, otp: string): Promise<void> {
  const page = stagehand.context.pages()[0];
  const code = otp.replace(/\D/g, "").slice(0, 6);
  
  logStep(`Submitting OTP code: ${code}`);
  
  // Try deterministic approach first
  const success = await fillOtpDeterministic(stagehand, code);
  if (success) {
    logInfo("OTP submitted successfully");
    return;
  }
  
  // Fallback: use act() for each digit
  logStep("Fallback: Using act() to submit OTP");
  for (let i = 0; i < 6; i++) {
    await stagehand.act(
      `In the ${i + 1}${i === 0 ? "st" : i === 1 ? "nd" : i === 2 ? "rd" : "th"} of the 6 digit boxes for the verification code, type only the digit "${code[i]}".`
    );
  }
}

/** Tries to fill the 6 OTP fields via selectors and click Continue. */
async function fillOtpDeterministic(stagehand: Stagehand, code: string): Promise<boolean> {
  const page = stagehand.context.pages()[0];
  const digits = code.replace(/\D/g, "").slice(0, 6).split("");
  if (digits.length !== 6) return false;
  
  try {
    const otpInputSelector = 'input[maxlength="1"], input[inputmode="numeric"]';
    await page.waitForSelector(otpInputSelector, { state: "visible", timeout: 8000 });
    const locator = page.locator(otpInputSelector);
    for (let i = 0; i < 6; i++) {
      await locator.nth(i).fill(digits[i]);
    }
    await page.locator('button[type="submit"]').click();
    return true;
  } catch {
    return false;
  }
}

/** Step 4: Handle device verification email if required */
async function handleDeviceVerificationIfNeeded(stagehand: Stagehand): Promise<boolean> {
  const page = stagehand.context.pages()[0];
  
  // First check if this is actually a 2FA screen (not device verification)
  // This prevents incorrectly treating 2FA as device verification
  const isTwoFactor = await checkTwoFactor(stagehand);
  if (isTwoFactor) {
    logStep("Step 4: Screen detected is 2FA, not device verification - skipping");
    return false;
  }
  
  // Check if device verification screen is present
  const isVerifyDevice = await checkVerifyDeviceScreen(stagehand);
  if (!isVerifyDevice) {
    logStep("Step 4: No device verification required");
    return false;
  }
  
  logStep("Step 4: Device verification required");
  logInfo("Coinbase requested device verification (email sent).");
  logInfo("Open the Coinbase email and click the confirmation button in the SAME browser/device you're using for login.");
  
  // Wait for user to confirm via email
  await askConfirmDeviceFromStdin();
  
  logStep("Waiting for page to update after email confirmation...");
  await delay(5000);
  await page.waitForLoadState("domcontentloaded", 15000).catch(() => {});
  
  return true;
}

/** Step 5: Check if login was successful */
async function checkLoginSuccess(stagehand: Stagehand): Promise<{ success: boolean; evidence: string; url: string }> {
  const page = stagehand.context.pages()[0];
  const { isLoggedIn, evidence } = await checkLoggedIn(stagehand);
  const url = page.url();
  
  logEvidence(evidence, url);
  
  return {
    success: isLoggedIn,
    evidence,
    url,
  };
}

// ============================================================================
// Detection Functions
// ============================================================================

async function checkTwoFactor(stagehand: Stagehand): Promise<boolean> {
  const extracted = await stagehand.extract(
    "Is this page asking for a two-factor (2FA) code, OTP, SMS code, or verification code? Look for: inputs for a code (including 6 separate digit boxes), or text such as 'Enter the code we texted you', 'Digite o código', 'Enter the code', 'Verify your phone number', 'Enter 6-digit code', 'código que enviamos por SMS', '6-digit code'. If the page mentions code sent by SMS or phone verification, answer isTwoFactorScreen: true. Ignore reCAPTCHA iframes.",
    TwoFactorSchema
  );
  return extracted.isTwoFactorScreen;
}

async function checkVerifyDeviceScreen(stagehand: Stagehand): Promise<boolean> {
  const extracted = await stagehand.extract(
    "Does this page ask the user to verify their device or check their email? Look for text like 'verify your device', 'check your email', 'unrecognized device', 'click the button in the same browser', 'we sent you an email'.",
    VerifyDeviceSchema
  );
  return extracted.isVerifyDeviceScreen;
}

async function checkLoggedIn(stagehand: Stagehand): Promise<{ isLoggedIn: boolean; evidence: string }> {
  const extracted = await stagehand.extract(
    "Is the user logged into Coinbase? Consider: dashboard, portfolio, account menu, balance, or URL is not /signin. Reply with isLoggedIn and a short evidence.",
    LoggedInSchema
  );
  return { isLoggedIn: extracted.isLoggedIn, evidence: extracted.evidence };
}

async function checkErrorScreen(stagehand: Stagehand): Promise<{
  hasCaptchaOrCheckpoint: boolean;
  hasCredentialError: boolean;
  message?: string;
  evidence: string;
}> {
  const extracted = await stagehand.extract(
    "Look at the page. Is there a captcha, security checkpoint, or an error message about wrong email/password? Extract accordingly.",
    ErrorScreenSchema
  );
  return {
    hasCaptchaOrCheckpoint: extracted.hasCaptchaOrCheckpoint,
    hasCredentialError: extracted.hasCredentialError,
    message: extracted.message,
    evidence: extracted.evidence,
  };
}

// ============================================================================
// Main Login Function
// ============================================================================

export async function runCoinbaseLogin(credentials: LoginCredentials): Promise<LoginResult> {
  logStep("Starting Coinbase login flow");
  logStep("Browserbase session with solveCaptchas enabled (reCAPTCHA).");
  
  const stagehand = createStagehand({ solveCaptchas: true });
  
  // Track OTP submission to prevent asking twice
  let otpSubmitted = false;
  
  try {
    await stagehand.init();
    const page = stagehand.context.pages()[0];

    logStep("Opening Coinbase login page");
    await page.goto(COINBASE_LOGIN_URL, { waitUntil: "domcontentloaded", timeoutMs: 30000 });
    logInfo("Current URL:", page.url());

    // Step 1: Submit email
    await submitEmail(stagehand, credentials.username);

    // Step 2: Submit password
    await submitPassword(stagehand, credentials.password);

    // Step 3: Handle OTP if needed (ONLY ONCE - tracked by otpSubmitted flag)
    // CRITICAL: Always check for 2FA FIRST before checking for errors
    // This ensures we ask for OTP even if there's a captcha on the 2FA page
    // Wrap in try-catch to ensure we don't fail silently
    if (!otpSubmitted) {
      try {
        otpSubmitted = await handleOtpIfNeeded(stagehand, credentials);
      } catch (err) {
        logError("Error in handleOtpIfNeeded, but checking if 2FA screen is still present", err);
        // Even if there's an error, check if 2FA screen is present and ask for OTP
        const isTwoFactor = await checkTwoFactor(stagehand);
        if (isTwoFactor && !otpSubmitted) {
          logStep("2FA screen detected after error - requesting OTP anyway");
          otpSubmitted = await handleOtpIfNeeded(stagehand, credentials);
        }
      }
    }
    
    // Step 4: Handle device verification if needed (check after password or after OTP)
    // After OTP submission, Coinbase often requires device verification
    let deviceVerificationHandled = false;
    if (otpSubmitted) {
      // Check for device verification immediately after OTP
      deviceVerificationHandled = await handleDeviceVerificationIfNeeded(stagehand);
    }
    
    // Also check for device verification if OTP wasn't needed (some accounts skip OTP)
    if (!deviceVerificationHandled) {
      deviceVerificationHandled = await handleDeviceVerificationIfNeeded(stagehand);
    }
    
    // If device verification was handled, wait a bit more
    if (deviceVerificationHandled) {
      await delay(3000);
    }

    // Step 5: Check login success
    const loginCheck = await checkLoginSuccess(stagehand);
    
    if (loginCheck.success) {
      logStep("Login completed successfully!");
      return { success: true, evidence: loginCheck.evidence, url: loginCheck.url };
    }

    // If not logged in, check for errors
    // IMPORTANT: Never ask for OTP again - it was already submitted in Step 3
    // But first check if it's a 2FA screen - if so and OTP wasn't submitted, ask for it
    const isTwoFactorAgain = await checkTwoFactor(stagehand);
    if (isTwoFactorAgain && !otpSubmitted) {
      // This shouldn't happen, but if it does, ask for OTP
      logStep("2FA screen detected but OTP not yet submitted - requesting OTP now");
      otpSubmitted = await handleOtpIfNeeded(stagehand, credentials);
      if (otpSubmitted) {
        // Re-check login after OTP
        const loginCheckAfterOtp = await checkLoginSuccess(stagehand);
        if (loginCheckAfterOtp.success) {
          logStep("Login completed successfully after OTP!");
          return { success: true, evidence: loginCheckAfterOtp.evidence, url: loginCheckAfterOtp.url };
        }
      }
    }
    
    if (isTwoFactorAgain && otpSubmitted) {
      logInfo("2FA screen detected again after OTP submission - skipping OTP prompt (already submitted).");
      logInfo("This may indicate the OTP was incorrect or the account requires additional verification.");
    }
    
    const errorState = await checkErrorScreen(stagehand);
    
    if (errorState.hasCredentialError) {
      const msg = errorState.message ?? "Invalid credentials (email or password incorrect).";
      logError("Login failed: Credential error.", msg);
      logEvidence(errorState.evidence ?? "N/A", loginCheck.url);
      return { success: false, error: msg, url: loginCheck.url };
    }

    // Only fail on captcha/checkpoint if OTP was already submitted
    // If captcha appears on 2FA page, we should have asked for OTP already
    if (errorState.hasCaptchaOrCheckpoint && otpSubmitted) {
      const sessionUrl = (stagehand as { browserbaseSessionURL?: string }).browserbaseSessionURL;
      const msg =
        errorState.message ??
        "Captcha or puzzle detected. Resolve manually in browser session or use account with fewer restrictions.";
      logError("Login failed: Captcha/checkpoint detected.", msg);
      logEvidence(errorState.evidence ?? "N/A", loginCheck.url);
      if (sessionUrl) logInfo("Browserbase session (resolve manually):", sessionUrl);
      return { success: false, error: msg, url: loginCheck.url };
    }

    // Generic failure
    logError("Login failed: Unknown reason.");
    logEvidence(loginCheck.evidence, loginCheck.url);
    return { success: false, evidence: loginCheck.evidence, url: loginCheck.url };
    
  } catch (err) {
    logError("Exception during Coinbase login", err);
    const page = stagehand.context.pages()[0];
    const url = page?.url?.() ?? "";
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
      url,
    };
  } finally {
    await stagehand.close().catch((e) => logError("Error closing Stagehand", e));
  }
}
