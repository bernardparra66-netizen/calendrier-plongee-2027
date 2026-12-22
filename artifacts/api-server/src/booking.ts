import { Router, type IRouter, type Request } from "express";
import {
  CreateBookingCheckoutBody,
  CreateBookingCheckoutResponse,
  createGroupedBaptismCheckoutBody,
  GetBookingAvailabilityQueryParams,
  GetBookingAvailabilityResponse,
  GetBookingConfirmationBody,
  GetBookingConfirmationResponse,
} from "@workspace/api-zod";
import { logger } from "./lib/logger";
import {
  BookingError,
  confirmBookingPayment,
  createBookingHold,
  createGroupedBaptismHold,
  listAvailability,
} from "./lib/bookingService";

const router: IRouter = Router();

function forwardedHost(req: Request) {
  return (
    req.get("x-forwarded-host")?.split(",")[0]?.trim() ??
    req.get("host") ??
    ""
  );
}

function getAppBaseUrl(req: Request) {
  const host = forwardedHost(req);
  if (!host) throw new BookingError("Impossible de vérifier l’adresse de réservation.", 400);

  const originHeader = req.get("origin");
  const protocol =
    req.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? "https";
  const origin = originHeader ?? `${protocol}://${host}`;
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    throw new BookingError("L’adresse de retour du paiement est invalide.", 400);
  }
  if (
    parsedOrigin.host.toLowerCase() !== host.toLowerCase() ||
    !["https:", "http:"].includes(parsedOrigin.protocol)
  ) {
    throw new BookingError("L’adresse de retour du paiement n’est pas autorisée.", 400);
  }

  const referer = req.get("referer");
  if (!referer) return parsedOrigin.origin;
  try {
    const parsedReferer = new URL(referer);
    if (parsedReferer.origin !== parsedOrigin.origin) return parsedOrigin.origin;
    const path = parsedReferer.pathname.replace(/\/+$/, "");
    return `${parsedOrigin.origin}${path}`;
  } catch {
    return parsedOrigin.origin;
  }
}

function respondWithError(res: Parameters<Parameters<IRouter["post"]>[1]>[1], error: unknown) {
  if (error instanceof BookingError) {
    res.status(error.statusCode).json({ error: error.message });
    return;
  }
  logger.error({ err: error }, "Public booking request failed");
  res.status(503).json({
    error: "Le service de réservation est temporairement indisponible. Réessayez dans un instant.",
  });
}

router.get("/booking/availability", async (req, res) => {
  const parsed = GetBookingAvailabilityQueryParams.safeParse({
    month: req.query.month,
    site: req.query.site,
  });
  if (!parsed.success) {
    res.status(400).json({ error: "Le mois ou le lieu demandé est invalide." });
    return;
  }
  try {
    const availability = await listAvailability(
      parsed.data.month,
      parsed.data.site,
    );
    res.setHeader("Cache-Control", "no-store");
    res.json(GetBookingAvailabilityResponse.parse(availability));
  } catch (error) {
    respondWithError(res, error);
  }
});

router.post("/booking/checkout", async (req, res) => {
  const parsed = CreateBookingCheckoutBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Vérifiez les informations de réservation." });
    return;
  }

  try {
    const result = await createBookingHold({
      slotId: parsed.data.slotId,
      optionId: parsed.data.optionId,
      promoCode: parsed.data.promoCode,
      appUrl: getAppBaseUrl(req),
      participants: parsed.data.participants.map((person) => ({
        ...person,
        age: person.age ?? null,
        divingLevel: person.divingLevel ?? null,
      })),
    });
    res.status(201).json(CreateBookingCheckoutResponse.parse(result));
  } catch (error) {
    respondWithError(res, error);
  }
});


router.post("/booking/checkout-group", async (req, res) => {
  const parsed = createGroupedBaptismCheckoutBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Vérifiez les informations de chaque participant et de chaque horaire." });
    return;
  }
  try {
    const result = await createGroupedBaptismHold({
      appUrl: getAppBaseUrl(req),
      promoCode: parsed.data.promoCode,
      bookings: parsed.data.bookings.map((item) => ({
        slotId: item.slotId,
        optionId: item.optionId,
        participant: {
          ...item.participant,
          age: item.participant.age ?? null,
          camping: item.participant.camping ?? "",
          divingLevel: null,
        },
      })),
    });
    res.status(201).json(CreateBookingCheckoutResponse.parse(result));
  } catch (error) {
    respondWithError(res, error);
  }
});

router.post("/booking/confirm", async (req, res) => {
  const parsed = GetBookingConfirmationBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Les informations de confirmation sont invalides." });
    return;
  }
  try {
    const confirmation = await confirmBookingPayment(parsed.data);
    res.json(GetBookingConfirmationResponse.parse(confirmation));
  } catch (error) {
    respondWithError(res, error);
  }
});

export default router;
