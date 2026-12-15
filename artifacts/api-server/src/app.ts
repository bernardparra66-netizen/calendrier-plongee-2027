import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import { clerkMiddleware } from "@clerk/express";
import healthRouter from "./health";
import bookingRouter from "./booking";
import adminRouter from "./admin";
import { clerkProxyMiddleware, CLERK_PROXY_PATH } from "./middlewares/clerkProxyMiddleware";
import { processStripeWebhook } from "./lib/stripeService";
import { logger } from "./lib/logger";

const app = express();
app.set("trust proxy", 1);

const allowedOrigins = (process.env.APP_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(cors({
  origin: allowedOrigins.length ? allowedOrigins : false,
  credentials: true,
}));

app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());

app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), async (req, res) => {
  const signature = req.get("stripe-signature");
  if (!signature) {
    res.status(400).json({ error: "Signature Stripe manquante." });
    return;
  }
  try {
    await processStripeWebhook(req.body as Buffer, signature);
    res.status(200).json({ received: true });
  } catch (error) {
    logger.error({ err: error }, "Échec du webhook Stripe");
    res.status(400).json({ error: "Événement Stripe non vérifié." });
  }
});

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));

if (process.env.CLERK_SECRET_KEY) {
  app.use(clerkMiddleware());
}

app.use("/api", healthRouter);
app.use("/api", bookingRouter);
app.use("/api", adminRouter);

// Le build Vite principal produit les fichiers dans dist/public à la racine du dépôt.
const serverDirectory = path.dirname(fileURLToPath(import.meta.url));
const frontendDirectory = path.resolve(serverDirectory, "../../../dist/public");
app.use(express.static(frontendDirectory));
app.use((req, res, next) => {
  if (req.method === "GET" && !req.path.startsWith("/api/")) {
    res.sendFile(path.join(frontendDirectory, "index.html"), (error) => {
      if (error) next(error);
    });
    return;
  }
  next();
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  logger.error({ err: error }, "Erreur HTTP non gérée");
  res.status(500).json({ error: "Une erreur interne est survenue." });
});

export default app;
