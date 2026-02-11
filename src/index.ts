import "dotenv/config";
import { runGitHubLogin } from "./githubLogin.js";
import { logError, logStep } from "./logger.js";

const GITHUB_USERNAME = process.env.GITHUB_USERNAME;
const GITHUB_PASSWORD = process.env.GITHUB_PASSWORD;

function main(): void {
  if (!GITHUB_USERNAME || !GITHUB_PASSWORD) {
    logError(
      "GITHUB_USERNAME e GITHUB_PASSWORD são obrigatórios. Defina no .env ou exporte no ambiente."
    );
    process.exit(1);
  }

  logStep("Iniciando POC de login no GitHub (Browserbase + Stagehand)");

  runGitHubLogin({
    username: GITHUB_USERNAME,
    password: GITHUB_PASSWORD,
    otp: process.env.GITHUB_OTP,
  })
    .then((result) => {
      if (result.success) {
        logStep("Login concluído com sucesso.");
        process.exit(0);
      } else {
        logStep("Login falhou.");
        if (result.error) {
          logError("Motivo:", result.error);
        }
        process.exit(1);
      }
    })
    .catch((err) => {
      logError("Falha inesperada", err);
      process.exit(1);
    });
}

main();
