import { Router, type IRouter } from "express";
import {
  GetAdminBookingsQueryParams,
  GetAdminBookingsResponse,
  GetAdminSlotsQueryParams,
  GetAdminSlotsResponse,
  GetAdminSummaryResponse,
  UpdateAdminBookingBody,
  UpdateAdminBookingParams,
  UpdateAdminBookingResponse,
  UpdateAdminSlotBody,
  UpdateAdminSlotOptionBody,
  UpdateAdminSlotOptionParams,
  UpdateAdminSlotOptionResponse,
  UpdateAdminSlotParams,
  UpdateAdminSlotResponse,
} from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { requireAdmin } from "./middlewares/adminAuth";
import { listAvailability } from "./lib/bookingService";
import { logger } from "./lib/logger";
import { getUncachableStripeClient } from "./lib/stripeClient";
import type { Site } from "@workspace/api-zod";

const router: IRouter = Router();
router.use(requireAdmin);

type SlotRow = {
  id: string;
  service_date: string;
  site: Site;
  start_time: string;
  enabled: boolean;
};

const siteLabels: Record<Site, string> = {
  racou: "Le Racou · Argelès-sur-Mer",
  peyrefite: "Plage de Peyrefite · Cerbère",
};

function timeEnd(startTime: string, duration: number) {
  const [hours, minutes] = startTime.split(":").map(Number);
  const total = hours * 60 + minutes + duration;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function monthBounds(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${lastDay}` };
}

async function loadAdminBooking(bookingId: string) {
  const bookingResult = await pool.query<{
    id: string;
    status: string;
    service_date: string;
    site: Site;
    start_time: string;
    duration_minutes: number;
    activity_label: string;
    training_program: string | null;
    participant_count: number;
    total_cents: number;
    created_at: Date;
  }>(
    `SELECT b.id, b.status, s.service_date::text, s.site, s.start_time::text,
            o.duration_minutes, o.training_program, b.participant_count,
            b.total_cents, b.created_at,
            CASE WHEN o.training_program IS NULL
              THEN CASE o.activity
                WHEN 'baptism' THEN 'Baptême de plongée'
                WHEN 'snorkeling' THEN 'Randonnée palmée'
                WHEN 'exploration' THEN 'Exploration · matériel inclus'
                ELSE 'Formation'
              END
              ELSE CASE o.training_program
                WHEN 'decouverte' THEN 'Stage Découverte'
                WHEN 'pe12' THEN 'Plongeur Encadré 12 m'
                WHEN 'pe12-to-n1' THEN '3 plongées après PE12 vers N1'
                WHEN 'niveau1' THEN 'Niveau 1'
                ELSE 'Plongée Technique'
              END
            END AS activity_label
       FROM dive_bookings b
       JOIN dive_slots s ON s.id = b.slot_id
       JOIN dive_slot_options o ON o.id = b.option_id
      WHERE b.id = $1`,
    [bookingId],
  );
  const booking = bookingResult.rows[0];
  if (!booking) return null;
  const participantResult = await pool.query<{
    id: string;
    first_name: string;
    last_name: string;
    phone: string;
    email: string;
    clothing_size: string;
    fin_size: string;
    age: number | null;
    diving_level: string | null;
  }>(
    `SELECT id, first_name, last_name, phone, email, clothing_size, fin_size, age, diving_level
       FROM dive_participants
      WHERE booking_id = $1
      ORDER BY id`,
    [bookingId],
  );
  return {
    id: booking.id,
    status: booking.status,
    date: booking.service_date,
    siteLabel: siteLabels[booking.site],
    activityLabel: booking.activity_label,
    trainingProgram: booking.training_program,
    startTime: booking.start_time.slice(0, 5),
    endTime: timeEnd(booking.start_time.slice(0, 5), booking.duration_minutes),
    participantCount: booking.participant_count,
    totalCents: booking.total_cents,
    participants: participantResult.rows.map((person) => ({
      id: person.id,
      firstName: person.first_name,
      lastName: person.last_name,
      phone: person.phone,
      email: person.email,
      clothingSize: person.clothing_size,
      finSize: person.fin_size,
      age: person.age,
      divingLevel: person.diving_level,
    })),
    createdAt: booking.created_at.toISOString(),
  };
}

router.get("/admin/summary", async (_req, res) => {
  try {
    const totals = await pool.query<{
      confirmed: number;
      pending_payment: number;
      seats_booked: number;
      revenue_cents: number;
    }>(
      `SELECT
        COUNT(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
        COUNT(*) FILTER (WHERE status = 'pending' AND hold_expires_at > NOW())::int AS pending_payment,
        COALESCE(SUM(participant_count) FILTER (WHERE status = 'confirmed'), 0)::int AS seats_booked,
        COALESCE(SUM(total_cents) FILTER (WHERE status = 'confirmed'), 0)::int AS revenue_cents
       FROM dive_bookings b
       JOIN dive_slots s ON s.id = b.slot_id
       WHERE s.service_date >= '2027-06-01' AND s.service_date <= '2027-09-30'`,
    );
    const nextResult = await pool.query<{ id: string; service_date: string }>(
      `SELECT s.id, s.service_date::text
         FROM dive_bookings b
         JOIN dive_slots s ON s.id = b.slot_id
        WHERE b.status = 'confirmed'
          AND s.service_date >= to_char(NOW() AT TIME ZONE 'Europe/Paris', 'YYYY-MM-DD')
          AND s.service_date <= '2027-09-30'
        ORDER BY s.service_date, s.start_time
        LIMIT 1`,
    );
    let nextActivity = null;
    if (nextResult.rows[0]) {
      const month = nextResult.rows[0].service_date.slice(0, 7);
      const daySlots = await listAvailability(month, undefined, true);
      nextActivity =
        daySlots.find((slot) => slot.id === nextResult.rows[0]?.id) ?? null;
    }
    const result = totals.rows[0] ?? {
      confirmed: 0,
      pending_payment: 0,
      seats_booked: 0,
      revenue_cents: 0,
    };
    res.json(
      GetAdminSummaryResponse.parse({
        confirmed: result.confirmed,
        pendingPayment: result.pending_payment,
        seatsBooked: result.seats_booked,
        revenueCents: result.revenue_cents,
        nextActivity,
      }),
    );
  } catch (error) {
    logger.error({ err: error }, "Admin summary query failed");
    res.status(503).json({ error: "Le tableau de bord est temporairement indisponible." });
  }
});

router.get("/admin/bookings", async (req, res) => {
  const parsed = GetAdminBookingsQueryParams.safeParse({
    month: req.query.month,
    status: req.query.status,
  });
  if (!parsed.success) {
    res.status(400).json({ error: "Les filtres de réservation sont invalides." });
    return;
  }
  try {
    const values: unknown[] = [];
    const conditions: string[] = [
      "s.service_date >= '2027-06-01'",
      "s.service_date <= '2027-09-30'",
    ];
    if (parsed.data.month) {
      const bounds = monthBounds(parsed.data.month);
      values.push(bounds.start, bounds.end);
      conditions.push(
        `s.service_date >= $${values.length - 1}`,
        `s.service_date <= $${values.length}`,
      );
    }
    if (parsed.data.status) {
      values.push(parsed.data.status);
      conditions.push(`b.status = $${values.length}`);
    }
    const bookings = await pool.query<{ id: string }>(
      `SELECT b.id
         FROM dive_bookings b
         JOIN dive_slots s ON s.id = b.slot_id
        WHERE ${conditions.join(" AND ")}
        ORDER BY s.service_date, s.start_time, b.created_at`,
      values,
    );
    const details = await Promise.all(
      bookings.rows.map((booking) => loadAdminBooking(booking.id)),
    );
    res.setHeader("Cache-Control", "no-store");
    res.json(
      GetAdminBookingsResponse.parse(details.filter((value) => value !== null)),
    );
  } catch (error) {
    logger.error({ err: error }, "Admin booking list failed");
    res.status(503).json({ error: "Les réservations ne sont pas disponibles." });
  }
});

router.patch("/admin/bookings/:bookingId", async (req, res) => {
  const params = UpdateAdminBookingParams.safeParse({
    bookingId: req.params.bookingId,
  });
  const body = UpdateAdminBookingBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "La demande d’annulation est invalide." });
    return;
  }

  try {
    const client = await pool.connect();
    let stripeSessionId: string | null = null;
    let paymentIntentId: string | null = null;
    let currentStatus = "";
    let site: Site;
    let serviceDate: string;
    try {
      const initial = await client.query<{
        site: Site;
        service_date: string;
        booking_group_id: string | null;
      }>(
        `SELECT s.site, s.service_date::text, b.booking_group_id
           FROM dive_bookings b
           JOIN dive_slots s ON s.id = b.slot_id
          WHERE b.id = $1`,
        [params.data.bookingId],
      );
      if (!initial.rows[0]) {
        res.status(404).json({ error: "Réservation inconnue." });
        return;
      }
      site = initial.rows[0].site;
      serviceDate = initial.rows[0].service_date;
      const bookingGroupId = initial.rows[0].booking_group_id;
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `dive-booking:${serviceDate}:${site}`,
      ]);
      const locked = await client.query<{
        status: string;
        checkout_session_id: string | null;
        payment_intent_id: string | null;
      }>(
        `SELECT status, checkout_session_id, payment_intent_id
           FROM dive_bookings
          WHERE id = $1
          FOR UPDATE`,
        [params.data.bookingId],
      );
      if (!locked.rows[0]) {
        await client.query("ROLLBACK");
        res.status(404).json({ error: "Réservation inconnue." });
        return;
      }
      currentStatus = locked.rows[0].status;
      stripeSessionId = locked.rows[0].checkout_session_id;
      paymentIntentId = locked.rows[0].payment_intent_id;
      if (currentStatus === "cancelled") {
        await client.query("COMMIT");
        const existing = await loadAdminBooking(params.data.bookingId);
        if (existing) res.json(UpdateAdminBookingResponse.parse(existing));
        return;
      }

      if (currentStatus === "confirmed" || currentStatus === "pending") {
        const stripe = await getUncachableStripeClient();
        if (stripeSessionId) {
          const session = await stripe.checkout.sessions.retrieve(
            stripeSessionId,
            { expand: ["payment_intent"] },
          );
          if (session.payment_status === "paid") {
            paymentIntentId =
              typeof session.payment_intent === "string"
                ? session.payment_intent
                : session.payment_intent?.id ?? null;
          } else if (session.status === "open") {
            await stripe.checkout.sessions.expire(stripeSessionId);
          }
        }
        if (paymentIntentId) {
          await stripe.refunds.create(
            { payment_intent: paymentIntentId },
            { idempotencyKey: `dive-refund-payment-${paymentIntentId}` },
          );
        }
      }
      await client.query(
        bookingGroupId
          ? `UPDATE dive_bookings
                SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
              WHERE booking_group_id = $1 AND status <> 'cancelled'`
          : `UPDATE dive_bookings
                SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
              WHERE id = $1 AND status <> 'cancelled'`,
        [bookingGroupId ?? params.data.bookingId],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    const updated = await loadAdminBooking(params.data.bookingId);
    if (!updated) {
      res.status(404).json({ error: "Réservation inconnue." });
      return;
    }
    res.json(UpdateAdminBookingResponse.parse(updated));
  } catch (error) {
    logger.error({ err: error, bookingId: params.data.bookingId }, "Admin cancellation failed");
    res.status(502).json({
      error: "L’annulation ou le remboursement n’a pas pu être confirmé.",
    });
  }
});

router.get("/admin/slots", async (req, res) => {
  const parsed = GetAdminSlotsQueryParams.safeParse({ month: req.query.month });
  if (!parsed.success) {
    res.status(400).json({ error: "Le mois demandé est invalide." });
    return;
  }
  try {
    const slots = await listAvailability(parsed.data.month, undefined, true);
    res.setHeader("Cache-Control", "no-store");
    res.json(GetAdminSlotsResponse.parse(slots));
  } catch (error) {
    logger.error({ err: error }, "Admin slot list failed");
    res.status(503).json({ error: "Le calendrier ne peut pas être chargé." });
  }
});

router.patch("/admin/slots/:slotId", async (req, res) => {
  const params = UpdateAdminSlotParams.safeParse({ slotId: req.params.slotId });
  const body = UpdateAdminSlotBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Les paramètres du créneau sont invalides." });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const slotResult = await client.query<SlotRow>(
      `SELECT id, service_date::text, site, start_time::text, enabled
         FROM dive_slots
        WHERE id = $1
        `,
      [params.data.slotId],
    );
    const initialSlot = slotResult.rows[0];
    if (!initialSlot) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Créneau inconnu." });
      return;
    }
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `dive-booking:${initialSlot.service_date}:${initialSlot.site}`,
    ]);
    const lockedSlot = await client.query<SlotRow>(
      `SELECT id, service_date::text, site, start_time::text, enabled
         FROM dive_slots
        WHERE id = $1
        FOR UPDATE`,
      [params.data.slotId],
    );
    const slot = lockedSlot.rows[0];
    if (!slot) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Créneau inconnu." });
      return;
    }
    if (body.data.startTime) {
      const active = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
           FROM dive_bookings b
          WHERE b.slot_id = $1
            AND (b.status = 'confirmed' OR (b.status = 'pending' AND b.hold_expires_at > NOW()))`,
        [slot.id],
      );
      if ((active.rows[0]?.count ?? 0) > 0) {
        await client.query("ROLLBACK");
        res.status(409).json({
          error: "L’horaire ne peut pas changer tant qu’une réservation est active.",
        });
        return;
      }
    }

    const updates: string[] = [];
    const values: unknown[] = [];
    if (body.data.startTime !== undefined) {
      values.push(body.data.startTime);
      updates.push(`start_time = $${values.length}::time`);
    }
    if (body.data.enabled !== undefined) {
      values.push(body.data.enabled);
      updates.push(`enabled = $${values.length}`);
    }
    values.push(slot.id);
    await client.query(
      `UPDATE dive_slots SET ${updates.join(", ")} WHERE id = $${values.length}`,
      values,
    );
    await client.query("COMMIT");
    const slots = await listAvailability(
      slot.service_date.slice(0, 7),
      undefined,
      true,
    );
    const updated = slots.find((item) => item.id === slot.id);
    if (!updated) {
      res.status(500).json({ error: "Le créneau mis à jour est introuvable." });
      return;
    }
    res.json(UpdateAdminSlotResponse.parse(updated));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if ((error as { code?: string }).code === "23505") {
      res.status(409).json({ error: "Un créneau existe déjà à cette heure." });
      return;
    }
    logger.error({ err: error }, "Admin slot update failed");
    res.status(503).json({ error: "Le créneau n’a pas pu être modifié." });
  } finally {
    client.release();
  }
});

router.patch("/admin/slot-options/:optionId", async (req, res) => {
  const params = UpdateAdminSlotOptionParams.safeParse({
    optionId: req.params.optionId,
  });
  const body = UpdateAdminSlotOptionBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Les paramètres de l’activité sont invalides." });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const optionResult = await client.query<{
      id: string;
      slot_id: string;
      service_date: string;
      site: Site;
      start_time: string;
      duration_minutes: number;
      capacity: number | null;
    }>(
      `SELECT o.id, o.slot_id, s.service_date::text, s.site, s.start_time::text,
              o.duration_minutes, o.capacity
         FROM dive_slot_options o
         JOIN dive_slots s ON s.id = o.slot_id
        WHERE o.id = $1
        `,
      [params.data.optionId],
    );
    const initialOption = optionResult.rows[0];
    if (!initialOption) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Activité inconnue." });
      return;
    }
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `dive-booking:${initialOption.service_date}:${initialOption.site}`,
    ]);
    const lockedOption = await client.query<{
      id: string;
      slot_id: string;
      service_date: string;
      site: Site;
      start_time: string;
      duration_minutes: number;
      capacity: number | null;
    }>(
      `SELECT o.id, o.slot_id, s.service_date::text, s.site, s.start_time::text,
              o.duration_minutes, o.capacity
         FROM dive_slot_options o
         JOIN dive_slots s ON s.id = o.slot_id
        WHERE o.id = $1
        FOR UPDATE OF o, s`,
      [params.data.optionId],
    );
    const option = lockedOption.rows[0];
    if (!option) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Activité inconnue." });
      return;
    }
    const activeBookings = await client.query<{ seats: number }>(
      `SELECT COALESCE(SUM(participant_count), 0)::int AS seats
         FROM dive_bookings b
        WHERE b.option_id = $1
          AND (b.status = 'confirmed' OR (b.status = 'pending' AND b.hold_expires_at > NOW()))`,
      [option.id],
    );
    const reserved = activeBookings.rows[0]?.seats ?? 0;
    if (
      body.data.capacity === null && reserved > 0 ||
      body.data.capacity !== undefined &&
        body.data.capacity !== null &&
        body.data.capacity < reserved
    ) {
      await client.query("ROLLBACK");
      res.status(409).json({
        error: "La capacité ne peut pas être inférieure aux places déjà réservées.",
      });
      return;
    }
    if (
      body.data.durationMinutes !== undefined &&
      body.data.durationMinutes !== option.duration_minutes &&
      reserved > 0
    ) {
      await client.query("ROLLBACK");
      res.status(409).json({
        error: "La durée ne peut pas changer tant que l’activité a des réservations actives.",
      });
      return;
    }

    const updates: string[] = [];
    const values: unknown[] = [];
    if (body.data.capacity !== undefined) {
      values.push(body.data.capacity);
      updates.push(`capacity = $${values.length}`);
    }
    if (body.data.priceCents !== undefined) {
      values.push(body.data.priceCents);
      updates.push(`price_cents = $${values.length}`);
    }
    if (body.data.durationMinutes !== undefined) {
      values.push(body.data.durationMinutes);
      updates.push(`duration_minutes = $${values.length}`);
    }
    if (body.data.enabled !== undefined) {
      values.push(body.data.enabled);
      updates.push(`enabled = $${values.length}`);
    }
    values.push(option.id);
    await client.query(
      `UPDATE dive_slot_options SET ${updates.join(", ")} WHERE id = $${values.length}`,
      values,
    );
    await client.query("COMMIT");

    const slots = await listAvailability(
      option.service_date.slice(0, 7),
      undefined,
      true,
    );
    const updated = slots
      .find((slot) => slot.id === option.slot_id)
      ?.options.find((item) => item.id === option.id);
    if (!updated) {
      res.status(500).json({ error: "L’activité mise à jour est introuvable." });
      return;
    }
    res.json(UpdateAdminSlotOptionResponse.parse(updated));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    logger.error({ err: error }, "Admin activity option update failed");
    res.status(503).json({ error: "L’activité n’a pas pu être modifiée." });
  } finally {
    client.release();
  }
});

export default router;
