import { getAuth } from "@clerk/express";
import type { NextFunction, Request, Response } from "express";

const allowedAdminEmails = () =>
  (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);

export function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const auth = getAuth(req);
  if (!auth.userId) {
    res.status(401).json({ error: "Authentification requise." });
    return;
  }

  const claims = auth.sessionClaims as { email?: string } | null;
  const email = claims?.email?.toLowerCase();
  const admins = allowedAdminEmails();
  if (!email || !admins.includes(email)) {
    res.status(403).json({ error: "Accès réservé à l’administration." });
    return;
  }
  next();
}
