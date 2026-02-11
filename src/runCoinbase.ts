import "dotenv/config";
import { runCoinbaseLogin } from "./coinbaseLogin.js";
import { logError, logStep } from "./logger.js";

const COINBASE_EMAIL = process.env.COINBASE_EMAIL;
const COINBASE_PASSWORD = process.env.COINBASE_PASSWORD;

function main(): void {
  if (!COINBASE_EMAIL || !COINBASE_PASSWORD) {
    logError(
      "COINBASE_EMAIL and COINBASE_PASSWORD are required. Set them in .env or export in environment."
    );
    process.exit(1);
  }

  logStep("Starting Coinbase login POC (Browserbase + Stagehand)");

  runCoinbaseLogin({
    username: COINBASE_EMAIL,
    password: COINBASE_PASSWORD,
    otp: process.env.COINBASE_OTP,
  })
    .then((result) => {
      if (result.success) {
        logStep("Coinbase login completed successfully.");
        process.exit(0);
      } else {
        logStep("Coinbase login failed.");
        if (result.error) {
          logError("Reason:", result.error);
        }
        process.exit(1);
      }
    })
    .catch((err) => {
      logError("Unexpected failure", err);
      process.exit(1);
    });
}

main();
