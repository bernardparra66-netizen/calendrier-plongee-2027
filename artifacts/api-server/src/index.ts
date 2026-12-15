import app from "./app";
import { initializeDatabase, pool } from "@workspace/db";
import { seedSeasonSchedule } from "./lib/schedule";
import { logger } from "./lib/logger";

const port = Number(process.env.PORT ?? 10000);
const host = "0.0.0.0";

async function start() {
  await initializeDatabase();
  await seedSeasonSchedule();

  const server = app.listen(port, host, () => {
    logger.info({ host, port }, "Serveur de réservation démarré");
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, "Arrêt du serveur demandé");
    server.close(() => {
      void pool.end().finally(() => process.exit(0));
    });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

start().catch((error) => {
  logger.error({ err: error }, "Impossible de démarrer le serveur");
  void pool.end().finally(() => process.exit(1));
});
