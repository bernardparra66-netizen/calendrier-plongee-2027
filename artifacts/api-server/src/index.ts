import app from "./app";
import { logger } from "./lib/logger";
import { reconcilePendingBookings } from "./lib/bookingService";
import { seedSeasonSchedule } from "./lib/schedule";
import { initializeStripeSync } from "./lib/stripeService";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

async function start() {
  await seedSeasonSchedule();

  const server = app.listen(port, () => {
    logger.info({ port }, "Server listening");
  });
  server.on("error", (err) => {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  });

  const reconciliationTimer = setInterval(() => {
    void reconcilePendingBookings().catch((error) => {
      logger.warn({ err: error }, "Payment reconciliation cycle failed");
    });
  }, 30_000);
  reconciliationTimer.unref();

  void initializeStripeSync().catch((error) => {
    logger.error({ err: error }, "Stripe sync could not be initialized");
  });
}

void start().catch((error) => {
  logger.error({ err: error }, "API server initialization failed");
  process.exit(1);
});
