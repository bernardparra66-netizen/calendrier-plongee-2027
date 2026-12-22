import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type {
  Activity,
  BookingOption,
  BookingSlot,
  BookingStatus,
  Site,
  TrainingProgram,
} from "@workspace/api-zod";
import { pool, type PoolClient } from "@workspace/db";
import type Stripe from "stripe";
import { logger } from "./logger";
import {
  createCheckoutSession,
  getOrCreateStripePrice,
  type StripeOffering,
} from "./stripeService";
import { getUncachableStripeClient } from "./stripeClient";

const siteLabels: Record<Site, string> = {
  racou: "Le Racou · Argelès-sur-Mer",
  peyrefite: "Plage de Peyrefite · Cerbère",
};

const activityNames: Record<Activity, string> = {
  baptism: "Baptême de plongée",
  snorkeling: "Randonnée palmée",
  exploration: "Exploration · matériel inclus",
  training: "Formation",
};

const programNames: Record<TrainingProgram, string> = {
  decouverte: "Stage Découverte",
  pe12: "Plongeur encadré 12 m – forfait 2 plongées",
  "pe12-to-n1": "3 plongées après PE12 vers Niveau 1",
  niveau1: "Niveau 1 – forfait 5 plongées",
  technique: "Plongée Technique",
};

type SlotRow = {
  id: string;
  service_date: string;
  site: Site;
  start_time: string;
  enabled: boolean;
};

type OptionRow = {
  id: string;
  slot_id: string;
  activity: Activity;
  training_program: TrainingProgram | null;
  price_cents: number;
  camping_price_cents: number | null;
  capacity: number | null;
  duration_minutes: number;
  minimum_age: number | null;
  enabled: boolean;
};

type ActiveBookingRow = {
  id: string;
  slot_id: string;
  option_id: string;
  participant_count: number;
  service_date: string;
  site: Site;
  start_time: string;
  duration_minutes: number;
};

type BookingRow = {
  id: string;
  booking_group_id: string | null;
  slot_id: string;
  option_id: string;
  status: BookingStatus;
  participant_count: number;
  total_cents: number;
  checkout_session_id: string | null;
  payment_intent_id: string | null;
  access_token_hash: string;
  hold_expires_at: Date | null;
  service_date: string;
  site: Site;
  start_time: string;
  activity: Activity;
  training_program: TrainingProgram | null;
  activity_label: string;
  price_cents: number;
  capacity: number | null;
  duration_minutes: number;
  minimum_age: number | null;
};

type ParticipantInput = {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  clothingSize: string;
  finSize: string;
  age: number | null;
  camping: string;
  divingLevel: string | null;
};

export class BookingError extends Error {
  constructor(
    message: string,
    readonly statusCode = 409,
  ) {
    super(message);
  }
}

export function getActivityLabel(
  activity: Activity,
  trainingProgram: TrainingProgram | null,
) {
  return trainingProgram
    ? programNames[trainingProgram]
    : activityNames[activity];
}

function endMinutes(startTime: string, durationMinutes: number) {
  const [hour, minute] = startTime.split(":").map(Number);
  return hour * 60 + minute + durationMinutes;
}

function minutesFromTime(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

function overlaps(startA: number, endA: number, startB: number, endB: number) {
  return startA < endB && startB < endA;
}

function localParisDateTime() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  };
}

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function tokenMatches(token: string, storedHash: string) {
  const presented = Buffer.from(tokenHash(token), "hex");
  const stored = Buffer.from(storedHash, "hex");
  return (
    presented.length === stored.length && timingSafeEqual(presented, stored)
  );
}

function activeBookingsClause() {
  return `(b.status = 'confirmed' OR (b.status = 'pending' AND b.hold_expires_at > NOW()))`;
}

function buildOption(
  option: OptionRow,
  slot: SlotRow,
  activeInSlot: ActiveBookingRow[],
  activeForDate: ActiveBookingRow[],
): BookingOption {
  const selected = activeInSlot[0]?.option_id ?? null;
  const bookedForOption = activeInSlot
    .filter((booking) => booking.option_id === option.id)
    .reduce((total, booking) => total + booking.participant_count, 0);
  const available =
    option.capacity === null
      ? null
      : Math.max(0, option.capacity - bookedForOption);
  const start = minutesFromTime(slot.start_time);
  const end = endMinutes(slot.start_time, option.duration_minutes);
  const conflict = activeForDate.some((booking) => {
    if (booking.slot_id === slot.id) return false;
    const otherStart = minutesFromTime(booking.start_time);
    return overlaps(
      start,
      end,
      otherStart,
      endMinutes(booking.start_time, booking.duration_minutes),
    );
  });
  const lockedToDifferentOption = selected !== null && selected !== option.id;
const bookable =
    slot.enabled &&
    option.enabled &&
    option.capacity !== null &&
    (available ?? 0) > 0 &&
    !lockedToDifferentOption &&
    !conflict;

  return {
    id: option.id,
    activity: option.activity,
    activityLabel: getActivityLabel(option.activity, option.training_program),
    trainingProgram: option.training_program,
    priceCents: option.price_cents,
    campingPriceCents: option.camping_price_cents,
    capacity: option.capacity,
    durationMinutes: option.duration_minutes,
    minimumAge: option.minimum_age,
    available,
    bookable,
    enabled: option.enabled,
  };
}

function monthBounds(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${lastDay}` };
}

export async function listAvailability(
  month: string,
  site?: Site,
  includePast = false,
): Promise<BookingSlot[]> {
  const bounds = monthBounds(month);
  const values: unknown[] = [bounds.start, bounds.end];
  let siteClause = "";
  if (site) {
    values.push(site);
    siteClause = `AND site = $${values.length}`;
  }
  const slotsResult = await pool.query<SlotRow>(
    `SELECT id, service_date::text, site, start_time::text, enabled
       FROM dive_slots
      WHERE service_date >= $1 AND service_date <= $2
        AND NOT (site = 'racou' AND start_time = '09:00:00') ${siteClause}
      ORDER BY service_date, start_time`,
    values,
  );
  let slots = slotsResult.rows;
  const { date: today, time: currentTime } = localParisDateTime();
  if (!includePast) {
    slots = slots.filter(
      (slot) =>
        slot.service_date > today ||
        (slot.service_date === today &&
          slot.start_time.slice(0, 5) > currentTime),
    );
  }
  if (!slots.length) return [];

  const slotIds = slots.map((slot) => slot.id);
  const optionsResult = await pool.query<OptionRow>(
    `SELECT id, slot_id, activity, training_program, price_cents, camping_price_cents, capacity,
            duration_minutes, minimum_age, enabled
       FROM dive_slot_options
      WHERE slot_id = ANY($1::uuid[])
      ORDER BY activity, training_program NULLS FIRST`,
    [slotIds],
  );
  const activeResult = await pool.query<ActiveBookingRow>(
    `SELECT b.id, b.slot_id, b.option_id, b.participant_count,
            s.service_date::text, s.site, s.start_time::text,
            o.duration_minutes
       FROM dive_bookings b
       JOIN dive_slots s ON s.id = b.slot_id
       JOIN dive_slot_options o ON o.id = b.option_id
      WHERE s.id = ANY($1::uuid[]) AND ${activeBookingsClause()}
      ORDER BY s.service_date, s.site, s.start_time`,
    [slotIds],
  );

  const optionsBySlot = new Map<string, OptionRow[]>();
  for (const option of optionsResult.rows) {
    const list = optionsBySlot.get(option.slot_id) ?? [];
    list.push(option);
    optionsBySlot.set(option.slot_id, list);
  }
  const activeBySlot = new Map<string, ActiveBookingRow[]>();
  for (const booking of activeResult.rows) {
    const list = activeBySlot.get(booking.slot_id) ?? [];
    list.push(booking);
    activeBySlot.set(booking.slot_id, list);
  }

  return slots.map((slot) => {
    const activeInSlot = activeBySlot.get(slot.id) ?? [];
    const selectedOptionId = activeInSlot[0]?.option_id ?? null;
    const options = (optionsBySlot.get(slot.id) ?? []).map((option) =>
      buildOption(
        option,
        slot,
        activeInSlot,
        activeResult.rows.filter(
          (booking) =>
            booking.service_date === slot.service_date &&
            booking.site === slot.site,
        ),
      ),
    );
    const booked = activeInSlot.reduce(
      (total, booking) => total + booking.participant_count,
      0,
    );
    const selectedOption = options.find(
      (option) => option.id === selectedOptionId,
    );
    const available = selectedOption?.available ?? null;
    return {
      id: slot.id,
      date: slot.service_date,
      site: slot.site,
      siteLabel: siteLabels[slot.site],
      startTime: slot.start_time.slice(0, 5),
      options,
      selectedOptionId,
      booked,
      available,
      bookable: options.some((option) => option.bookable),
      enabled: slot.enabled,
      note: "Le premier groupe réserve le créneau pour l’activité choisie.",
    };
  });
}

async function lockServiceDay(
  client: PoolClient,
  site: Site,
  serviceDate: string,
) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
    `dive-booking:${serviceDate}:${site}`,
  ]);
}

async function readBooking(
  client: PoolClient,
  bookingId: string,
  lock = false,
) {
  const result = await client.query<BookingRow>(
    `SELECT b.id, b.booking_group_id, b.slot_id, b.option_id, b.status, b.participant_count,
            b.total_cents, b.checkout_session_id, b.payment_intent_id,
            b.access_token_hash, b.hold_expires_at,
            s.service_date::text, s.site, s.start_time::text,
            o.activity, o.training_program, o.price_cents, o.capacity,
            o.duration_minutes, o.minimum_age,
            CASE WHEN o.training_program IS NULL
              THEN CASE o.activity
                WHEN 'baptism' THEN 'Baptême de plongée'
                WHEN 'snorkeling' THEN 'Randonnée palmée'
                WHEN 'exploration' THEN 'Exploration · matériel inclus'
                ELSE 'Formation'
              END
              ELSE CASE o.training_program
                WHEN 'decouverte' THEN 'Stage Découverte'
                WHEN 'pe12' THEN 'Plongeur encadré 12 m – forfait 2 plongées'
                WHEN 'pe12-to-n1' THEN '3 plongées après PE12 vers Niveau 1'
                WHEN 'niveau1' THEN 'Niveau 1 – forfait 5 plongées'
                ELSE 'Plongée Technique'
              END
            END AS activity_label
       FROM dive_bookings b
       JOIN dive_slots s ON s.id = b.slot_id
       JOIN dive_slot_options o ON o.id = b.option_id
      WHERE b.id = $1
      ${lock ? "FOR UPDATE OF b" : ""}`,
    [bookingId],
  );
  return result.rows[0] ?? null;
}

async function getActiveDayBookings(
  client: PoolClient,
  serviceDate: string,
  site: Site,
  excludeBookingIds: string[] = [],
) {
  const result = await client.query<ActiveBookingRow>(
    `SELECT b.id, b.slot_id, b.option_id, b.participant_count,
            s.service_date::text, s.site, s.start_time::text,
            o.duration_minutes
       FROM dive_bookings b
       JOIN dive_slots s ON s.id = b.slot_id
       JOIN dive_slot_options o ON o.id = b.option_id
      WHERE s.service_date = $1 AND s.site = $2
        AND ${activeBookingsClause()}
        AND (cardinality($3::uuid[]) = 0 OR NOT (b.id = ANY($3::uuid[])))
      ORDER BY s.start_time
      FOR UPDATE OF b`,
    [serviceDate, site, excludeBookingIds],
  );
  return result.rows;
}

function validateParticipants(
  option: OptionRow,
  participants: ParticipantInput[],
) {
  if (!option.enabled)
    throw new BookingError("Cette activité n’est plus ouverte.");
  if (option.capacity === null) {
    throw new BookingError(
      "La capacité de cette formation doit d’abord être définie par l’équipe.",
    );
  }
  if (participants.length > option.capacity) {
    throw new BookingError(
      "Le nombre de participants dépasse la capacité du créneau.",
    );
  }
  if (option.activity === "baptism" && participants.length !== 1) {
    throw new BookingError("Un baptême est limité à une personne par créneau.");
  }
  if (
    option.activity === "baptism" &&
    participants.some((person) => (person.age ?? 0) < 8)
  ) {
    throw new BookingError("Le baptême est réservé aux personnes de 8 ans et plus.", 400);
  }
  if (
    option.activity === "snorkeling" &&
    participants.some((person) => (person.age ?? 0) < 7)
  ) {
    throw new BookingError(
      "La randonnée palmée est réservée aux personnes de 7 ans et plus.",
      400,
    );
  }
}

export async function createBookingHold(args: {
  slotId: string;
  optionId: string;
  participants: ParticipantInput[];
  appUrl: string;
  promoCode?: string | null;
}) {
  const client = await pool.connect();
  const token = randomBytes(32).toString("base64url");
  let bookingId = "";
  let holdExpiresAt = new Date(Date.now() + 35 * 60 * 1000);
  let bookingOption: OptionRow | null = null;
  let bookingSlot: SlotRow | null = null;
  let totalCents = 0;
  let selectedPriceCents = 0;
  try {
    await client.query("BEGIN");
    const initialSlot = await client.query<{
      service_date: string;
      site: Site;
    }>("SELECT service_date::text, site FROM dive_slots WHERE id = $1", [
      args.slotId,
    ]);
    if (!initialSlot.rows[0]) {
      throw new BookingError("Ce créneau n’existe plus.", 404);
    }
    await lockServiceDay(
      client,
      initialSlot.rows[0].site,
      initialSlot.rows[0].service_date,
    );

    const slotResult = await client.query<SlotRow>(
      `SELECT id, service_date::text, site, start_time::text, enabled
         FROM dive_slots
        WHERE id = $1
        FOR UPDATE`,
      [args.slotId],
    );
    bookingSlot = slotResult.rows[0] ?? null;
    if (!bookingSlot || !bookingSlot.enabled) {
      throw new BookingError("Ce créneau est fermé aux réservations.");
    }
    if (
      bookingSlot.site === "racou" &&
      bookingSlot.start_time.slice(0, 5) === "09:00"
    ) {
      throw new BookingError("Les réservations à 09:00 ne sont plus proposées au Racou.");
    }

    const optionResult = await client.query<OptionRow>(
      `SELECT id, slot_id, activity, training_program, price_cents,
              camping_price_cents, capacity, duration_minutes, minimum_age, enabled
         FROM dive_slot_options
        WHERE id = $1 AND slot_id = $2
        FOR UPDATE`,
      [args.optionId, args.slotId],
    );
    bookingOption = optionResult.rows[0] ?? null;
    if (!bookingOption) {
      throw new BookingError(
        "Cette activité n’est pas proposée sur ce créneau.",
        400,
      );
    }
    validateParticipants(bookingOption, args.participants);

    const active = await getActiveDayBookings(
      client,
      bookingSlot.service_date,
      bookingSlot.site,
    );
    const activeInSlot = active.filter(
      (booking) => booking.slot_id === bookingSlot!.id,
    );
    if (
      activeInSlot.some((booking) => booking.option_id !== bookingOption!.id)
    ) {
      throw new BookingError(
        "Une autre activité a déjà été choisie pour ce créneau.",
      );
    }
    const usedSeats = activeInSlot.reduce(
      (total, booking) => total + booking.participant_count,
      0,
    );
    if (
      bookingOption.capacity === null ||
      usedSeats + args.participants.length > bookingOption.capacity
    ) {
      throw new BookingError(
        "Il ne reste pas assez de places pour cette activité.",
      );
    }

    const requestedStart = minutesFromTime(bookingSlot.start_time);
    const requestedEnd = endMinutes(
      bookingSlot.start_time,
      bookingOption.duration_minutes,
    );
    const hasOverlap = active.some((booking) => {
      if (booking.slot_id === bookingSlot!.id) return false;
      return overlaps(
        requestedStart,
        requestedEnd,
        minutesFromTime(booking.start_time),
        endMinutes(booking.start_time, booking.duration_minutes),
      );
    });
    if (hasOverlap) {
      throw new BookingError(
        "Une autre activité est déjà réservée sur cette plage horaire.",
      );
    }

    selectedPriceCents = bookingOption.price_cents;

    const normalizedPromoCode = args.promoCode?.trim().toLowerCase();

    if (normalizedPromoCode) {
      const promoResult = await client.query<{ id: string }>(
        `SELECT id FROM dive_promo_codes WHERE code = $1 LIMIT 1`,
        [normalizedPromoCode],
      );

      if (promoResult.rows.length === 0) {
        throw new BookingError("Code promo invalide.", 400);
      }

      if (normalizedPromoCode !== "ete2027") {
        throw new BookingError("Code promo invalide.", 400);
      }

      if (bookingOption.camping_price_cents === null) {
        throw new BookingError(
          "Ce tarif camping n'est pas disponible pour cette activité.",
          400,
        );
      }

      selectedPriceCents = bookingOption.camping_price_cents;
    }

    totalCents = selectedPriceCents * args.participants.length;
    const created = await client.query<{ id: string }>(
      `INSERT INTO dive_bookings
         (slot_id, option_id, status, participant_count, total_cents,
          access_token_hash, hold_expires_at)
       VALUES ($1, $2, 'pending', $3, $4, $5, $6)
       RETURNING id`,
      [
        bookingSlot.id,
        bookingOption.id,
        args.participants.length,
        totalCents,
        tokenHash(token),
        holdExpiresAt,
      ],
    );
    bookingId = created.rows[0]!.id;
    for (const person of args.participants) {
      await client.query(
        `INSERT INTO dive_participants
           (booking_id, first_name, last_name, phone, email, clothing_size, fin_size, age, camping, diving_level)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          bookingId,
          person.firstName,
          person.lastName,
          person.phone,
          person.email,
          person.clothingSize,
          person.finSize,
          person.age,
          person.camping || null,
          person.divingLevel,
        ],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  if (!bookingId || !bookingOption || !bookingSlot) {
    throw new Error("The booking hold could not be created.");
  }

  try {
    const offering: StripeOffering = {
      activity: bookingOption.activity,
      trainingProgram: bookingOption.training_program,
      activityLabel: getActivityLabel(
        bookingOption.activity,
        bookingOption.training_program,
      ),
      priceCents: selectedPriceCents,
    };
    const priceId = await getOrCreateStripePrice(offering);
    const session = await createCheckoutSession({
      bookingId,
      token,
      count: args.participants.length,
      totalCents,
      holdExpiresAt,
      priceId,
      siteLabel: siteLabels[bookingSlot.site],
      activityLabel: offering.activityLabel,
      appUrl: args.appUrl,
    });
    if (!session.url) throw new Error("Stripe did not return a checkout URL.");

    await pool.query(
      `UPDATE dive_bookings
          SET checkout_session_id = $1, updated_at = NOW()
        WHERE id = $2 AND status = 'pending'`,
      [session.id, bookingId],
    );
    return {
      bookingId,
      accessToken: token,
      checkoutUrl: session.url,
      holdExpiresAt: holdExpiresAt.toISOString(),
    };
  } catch (error) {
    await pool
      .query(
        `UPDATE dive_bookings
            SET status = 'failed', updated_at = NOW()
          WHERE id = $1 AND status = 'pending'`,
        [bookingId],
      )
      .catch(() => undefined);
    throw error;
  }
}


export async function createGroupedBaptismHold(args: {
  bookings: Array<{
    slotId: string;
    optionId: string;
    participant: ParticipantInput;
  }>;
  appUrl: string;
  promoCode?: string | null;
}) {
  if (args.bookings.length < 2 || args.bookings.length > 12) {
    throw new BookingError("Ajoutez entre 2 et 12 participants.", 400);
  }
  if (new Set(args.bookings.map((item) => item.slotId)).size !== args.bookings.length) {
    throw new BookingError("Chaque participant doit avoir son propre créneau.", 400);
  }

  const client = await pool.connect();
  const token = randomBytes(32).toString("base64url");
  const bookingGroupId = randomUUID();
  const holdExpiresAt = new Date(Date.now() + 35 * 60 * 1000);
  let bookingIds: string[] = [];
  let bookingPrices: number[] = [];
  let totalCents = 0;
  let site: Site | null = null;
  let selectedDate = "";

  try {
    await client.query("BEGIN");
    const initialSlotResult = await client.query<{ service_date: string; site: Site }>(
      "SELECT service_date::text, site FROM dive_slots WHERE id = $1",
      [args.bookings[0]!.slotId],
    );
    if (!initialSlotResult.rows[0]) {
      throw new BookingError("Un des créneaux choisis n’existe plus.", 404);
    }
    selectedDate = initialSlotResult.rows[0].service_date;
    site = initialSlotResult.rows[0].site;
    await lockServiceDay(client, site, selectedDate);

    const slotIds = args.bookings.map((item) => item.slotId);
    const slotResult = await client.query<SlotRow>(
      "SELECT id, service_date::text, site, start_time::text, enabled FROM dive_slots WHERE id = ANY($1::uuid[]) ORDER BY service_date, site, start_time FOR UPDATE",
      [slotIds],
    );
    if (slotResult.rows.length !== args.bookings.length) {
      throw new BookingError("Un des créneaux choisis n’existe plus.", 404);
    }
    const slotById = new Map(slotResult.rows.map((slot) => [slot.id, slot]));
    const ordered = [...args.bookings].sort((a, b) =>
      (slotById.get(a.slotId)?.start_time ?? "").localeCompare(
        slotById.get(b.slotId)?.start_time ?? "",
      ),
    );
    if (slotResult.rows.some((slot) => slot.service_date !== selectedDate || slot.site !== site)) {
      throw new BookingError("Tous les baptêmes doivent être réservés le même jour et au même lieu.", 400);
    }

    const optionsResult = await client.query<OptionRow>(
      "SELECT id, slot_id, activity, training_program, price_cents, camping_price_cents, capacity, duration_minutes, minimum_age, enabled FROM dive_slot_options WHERE id = ANY($1::uuid[]) FOR UPDATE",
      [ordered.map((item) => item.optionId)],
    );
    const optionById = new Map(optionsResult.rows.map((option) => [option.id, option]));
    if (optionsResult.rows.length !== ordered.length) {
      throw new BookingError("Une activité sélectionnée n’est plus disponible.", 400);
    }

    const active = await getActiveDayBookings(client, selectedDate, site);
    const prepared: Array<{
      slot: SlotRow;
      option: OptionRow;
      participant: ParticipantInput;
      priceCents: number;
    }> = [];
    let previousEnd = -1;

    const normalizedPromoCode = args.promoCode?.trim().toLowerCase();
    if (normalizedPromoCode) {
      const promoResult = await client.query<{ id: string }>(
        "SELECT id FROM dive_promo_codes WHERE code = $1 AND enabled = true LIMIT 1",
        [normalizedPromoCode],
      );
      if (!promoResult.rows.length || normalizedPromoCode !== "ete2027") {
        throw new BookingError("Code promo invalide.", 400);
      }
    }

    for (const item of ordered) {
      const slot = slotById.get(item.slotId)!;
      const option = optionById.get(item.optionId)!;
      const participant = item.participant;
      if (!slot.enabled || !option.enabled || option.slot_id !== slot.id) {
        throw new BookingError("Un des créneaux est fermé aux réservations.");
      }
      if (option.activity !== "baptism" || option.capacity !== 1) {
        throw new BookingError("Chaque participant doit être inscrit sur un créneau de baptême individuel.");
      }
      validateParticipants(option, [participant]);
      if (participant.age === null || participant.age < 8) {
        throw new BookingError("Le baptême est réservé aux personnes de 8 ans et plus.", 400);
      }
      if (slot.site === "racou" && slot.start_time.slice(0, 5) === "09:00") {
        throw new BookingError("Les réservations à 09:00 ne sont plus proposées au Racou.");
      }

      const start = minutesFromTime(slot.start_time);
      const end = endMinutes(slot.start_time, option.duration_minutes);
      if (start < previousEnd) {
        throw new BookingError("Les créneaux des participants doivent être successifs et sans chevauchement.", 400);
      }
      previousEnd = end;

      const activeInSlot = active.filter((booking) => booking.slot_id === slot.id);
      if (activeInSlot.length) {
        throw new BookingError("Le créneau de " + slot.start_time.slice(0, 5) + " vient d’être réservé. Choisissez un autre horaire.");
      }
      const conflicts = active.some((booking) =>
        overlaps(
          start,
          end,
          minutesFromTime(booking.start_time),
          endMinutes(booking.start_time, booking.duration_minutes),
        ),
      );
      if (conflicts) {
        throw new BookingError("Le créneau de " + slot.start_time.slice(0, 5) + " n’est plus disponible.");
      }
      const overlappingGroup = prepared.some((booking) =>
        overlaps(
          start,
          end,
          minutesFromTime(booking.slot.start_time),
          endMinutes(booking.slot.start_time, booking.option.duration_minutes),
        ),
      );
      if (overlappingGroup) {
        throw new BookingError("Deux participants ne peuvent pas avoir des horaires qui se chevauchent.", 400);
      }

      let priceCents = option.price_cents;
      if (normalizedPromoCode) {
        if (option.camping_price_cents === null) {
          throw new BookingError("Ce tarif camping n'est pas disponible pour les baptêmes.", 400);
        }
        priceCents = option.camping_price_cents;
      }
      prepared.push({ slot, option, participant, priceCents });
      totalCents += priceCents;
    }

    for (const item of prepared) {
      const created = await client.query<{ id: string }>(
        "INSERT INTO dive_bookings (booking_group_id, slot_id, option_id, status, participant_count, total_cents, access_token_hash, hold_expires_at) VALUES ($1, $2, $3, 'pending', 1, $4, $5, $6) RETURNING id",
        [bookingGroupId, item.slot.id, item.option.id, item.priceCents, tokenHash(token), holdExpiresAt],
      );
      const bookingId = created.rows[0]!.id;
      bookingIds.push(bookingId);
      bookingPrices.push(item.priceCents);
      const person = item.participant;
      await client.query(
        "INSERT INTO dive_participants (booking_id, first_name, last_name, phone, email, clothing_size, fin_size, age, camping, diving_level) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
        [bookingId, person.firstName, person.lastName, person.phone, person.email,
         person.clothingSize, person.finSize, person.age, person.camping || null, null],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  if (!bookingIds.length || !site) {
    throw new Error("The grouped booking hold could not be created.");
  }

  try {
    const offering: StripeOffering = {
      activity: "baptism",
      trainingProgram: null,
      activityLabel: getActivityLabel("baptism", null),
      priceCents: 0,
    };
    const quantities = new Map<number, number>();
    for (const priceCents of bookingPrices) {
      quantities.set(priceCents, (quantities.get(priceCents) ?? 0) + 1);
    }
    const lineItems = await Promise.all(
      Array.from(quantities.entries()).map(async ([priceCents, quantity]) => ({
        price: await getOrCreateStripePrice({ ...offering, priceCents }),
        quantity,
      })),
    );
    const session = await createCheckoutSession({
      bookingId: bookingIds[0]!,
      token,
      count: bookingIds.length,
      totalCents,
      holdExpiresAt,
      priceId: lineItems[0]!.price,
      lineItems,
      bookingIds,
      siteLabel: siteLabels[site],
      activityLabel: "Baptême de plongée – " + bookingIds.length + " participants, créneaux successifs",
      appUrl: args.appUrl,
    });
    if (!session.url) throw new Error("Stripe did not return a checkout URL.");
    await pool.query(
      "UPDATE dive_bookings SET checkout_session_id = $1, updated_at = NOW() WHERE booking_group_id = $2 AND status = 'pending'",
      [session.id, bookingGroupId],
    );
    return {
      bookingId: bookingIds[0],
      accessToken: token,
      checkoutUrl: session.url,
      holdExpiresAt: holdExpiresAt.toISOString(),
    };
  } catch (error) {
    await pool.query(
      "UPDATE dive_bookings SET status = 'failed', updated_at = NOW() WHERE booking_group_id = $1 AND status = 'pending'",
      [bookingGroupId],
    ).catch(() => undefined);
    throw error;
  }
}

async function refundLateOrInvalidPayment(
  bookingId: string,
  session: Stripe.Checkout.Session,
) {
  const paymentIntent =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id;
  if (!paymentIntent) return;
  const stripe = await getUncachableStripeClient();
  await stripe.refunds.create(
    { payment_intent: paymentIntent },
    { idempotencyKey: `dive-refund-payment-${paymentIntent}` },
  );
}

async function readBookingGroup(
  client: PoolClient,
  bookingGroupId: string,
  lock = false,
) {
  const result = await client.query<BookingRow>(
    `SELECT b.id, b.booking_group_id, b.slot_id, b.option_id, b.status, b.participant_count,
            b.total_cents, b.checkout_session_id, b.payment_intent_id,
            b.access_token_hash, b.hold_expires_at,
            s.service_date::text, s.site, s.start_time::text,
            o.activity, o.training_program, o.price_cents, o.capacity,
            o.duration_minutes, o.minimum_age,
            CASE WHEN o.training_program IS NULL
              THEN CASE o.activity
                WHEN 'baptism' THEN 'Baptême de plongée'
                WHEN 'snorkeling' THEN 'Randonnée palmée'
                WHEN 'exploration' THEN 'Exploration · matériel inclus'
                ELSE 'Formation'
              END
              ELSE CASE o.training_program
                WHEN 'decouverte' THEN 'Stage Découverte'
                WHEN 'pe12' THEN 'Plongeur encadré 12 m – forfait 2 plongées'
                WHEN 'pe12-to-n1' THEN '3 plongées après PE12 vers Niveau 1'
                WHEN 'niveau1' THEN 'Niveau 1 – forfait 5 plongées'
                ELSE 'Plongée Technique'
              END
            END AS activity_label
       FROM dive_bookings b
       JOIN dive_slots s ON s.id = b.slot_id
       JOIN dive_slot_options o ON o.id = b.option_id
      WHERE b.booking_group_id = $1
      ORDER BY s.start_time
      ${lock ? "FOR UPDATE OF b" : ""}`,
    [bookingGroupId],
  );
  return result.rows;
}

async function settlePaidSession(
  bookingId: string,
  session: Stripe.Checkout.Session,
) {
  const client = await pool.connect();
  let booking: BookingRow | null = null;
  let groupBookings: BookingRow[] = [];
  let status: BookingStatus = "pending";
  let refundNeeded = false;
  let markFailedAfterRefund = false;
  let affectedIds: string[] = [bookingId];

  try {
    await client.query("BEGIN");
    booking = await readBooking(client, bookingId);
    if (!booking) throw new BookingError("Réservation inconnue.", 404);
    await lockServiceDay(client, booking.site, booking.service_date);

    if (booking.booking_group_id) {
      groupBookings = await readBookingGroup(client, booking.booking_group_id, true);
    } else {
      const locked = await readBooking(client, bookingId, true);
      groupBookings = locked ? [locked] : [];
    }
    if (!groupBookings.length) throw new BookingError("Réservation inconnue.", 404);
    booking = groupBookings.find((item) => item.id === bookingId) ?? groupBookings[0]!;
    affectedIds = groupBookings.map((item) => item.id);

    if (groupBookings.every((item) => item.status === "confirmed")) {
      await client.query("COMMIT");
      return { booking, status: "confirmed" as const, bookings: groupBookings };
    }

    if (groupBookings.some((item) => item.status === "cancelled")) {
      refundNeeded = session.payment_status === "paid";
      status = "cancelled";
      await client.query("COMMIT");
    } else if (session.payment_status !== "paid") {
      await client.query("COMMIT");
      return { booking, status: booking.status, bookings: groupBookings };
    } else {
      const paymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : (session.payment_intent?.id ?? null);
      const expectedTotal = groupBookings.reduce(
        (total, item) => total + item.total_cents,
        0,
      );
      const metadataIds = (session.metadata?.bookingIds ?? "")
        .split(",")
        .filter(Boolean)
        .sort();
      const expectedIds = [...affectedIds].sort();
      const metadataMatches = booking.booking_group_id
        ? metadataIds.length === expectedIds.length &&
          metadataIds.every((id, index) => id === expectedIds[index])
        : metadataIds.length === 0;
      const paymentMatches =
        session.metadata?.bookingId === booking.id &&
        session.client_reference_id === booking.id &&
        metadataMatches &&
        session.amount_total === expectedTotal &&
        session.currency === "eur";

      const allPending = groupBookings.every((item) => item.status === "pending");
      const active = await getActiveDayBookings(
        client,
        booking.service_date,
        booking.site,
        affectedIds,
      );
      let schedulesFit = true;

      for (const item of groupBookings) {
        const sameSlot = active.filter(
          (candidate) => candidate.slot_id === item.slot_id,
        );
        const usedSeats = sameSlot.reduce(
          (total, candidate) => total + candidate.participant_count,
          0,
        );
        const requestedStart = minutesFromTime(item.start_time);
        const requestedEnd = endMinutes(item.start_time, item.duration_minutes);
        const hasOverlap = active.some((candidate) =>
          overlaps(
            requestedStart,
            requestedEnd,
            minutesFromTime(candidate.start_time),
            endMinutes(candidate.start_time, candidate.duration_minutes),
          ),
        );
        const fits =
          item.capacity !== null &&
          usedSeats + item.participant_count <= item.capacity &&
          !hasOverlap &&
          !sameSlot.some((candidate) => candidate.option_id !== item.option_id);
        if (!fits) {
          schedulesFit = false;
          break;
        }
      }

      if (!paymentMatches || !allPending || !schedulesFit) {
        refundNeeded = true;
        markFailedAfterRefund = groupBookings.some(
          (item) => item.status === "pending" || item.status === "expired",
        );
        status = "failed";
      } else {
        status = "confirmed";
        await client.query(
          `UPDATE dive_bookings
              SET status = 'confirmed', payment_intent_id = $1,
                  confirmed_at = NOW(), updated_at = NOW()
            WHERE id = ANY($2::uuid[]) AND status = 'pending'`,
          [paymentIntentId, affectedIds],
        );
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  if (refundNeeded) {
    try {
      await refundLateOrInvalidPayment(bookingId, session);
      if (markFailedAfterRefund) {
        await pool.query(
          `UPDATE dive_bookings
              SET status = 'failed', updated_at = NOW()
            WHERE id = ANY($1::uuid[]) AND status IN ('pending', 'expired')`,
          [affectedIds],
        );
      }
    } catch (error) {
      logger.error(
        { err: error, bookingId },
        "Unable to refund an invalid paid booking",
      );
      throw new Error(
        "Payment was received but the booking needs manual refund.",
      );
    }
  }

  return { booking, status, refundNeeded, bookings: groupBookings };
}

export async function confirmBookingPayment(args: {
  bookingId: string;
  token: string;
  sessionId: string;
}) {
  const booking = await pool.query<{
    access_token_hash: string;
    checkout_session_id: string | null;
  }>(
    "SELECT access_token_hash, checkout_session_id FROM dive_bookings WHERE id = $1",
    [args.bookingId],
  );
  const record = booking.rows[0];
  if (
    !record ||
    !tokenMatches(args.token, record.access_token_hash) ||
    record.checkout_session_id !== args.sessionId
  ) {
    throw new BookingError("La confirmation de paiement est invalide.", 404);
  }

  const stripe = await getUncachableStripeClient();
  const session = await stripe.checkout.sessions.retrieve(args.sessionId, {
    expand: ["payment_intent"],
  });
  const settled = await settlePaidSession(args.bookingId, session);
  const result = settled.booking;
  if (!result) throw new BookingError("Réservation inconnue.", 404);
  const confirmedBookings = settled.bookings ?? [result];
  return {
    bookingId: result.id,
    status: settled.status,
    date: result.service_date,
    siteLabel: siteLabels[result.site],
    activityLabel: confirmedBookings.length > 1
      ? `Baptême de plongée – ${confirmedBookings.length} participants`
      : result.activity_label,
    trainingProgram: result.training_program,
    startTime: result.start_time.slice(0, 5),
    participantCount: confirmedBookings.reduce((total, item) => total + item.participant_count, 0),
    totalCents: confirmedBookings.reduce((total, item) => total + item.total_cents, 0),
  };
}

export async function reconcilePendingBookings() {
  const pending = await pool.query<{
    id: string;
    checkout_session_id: string | null;
    hold_expires_at: Date | null;
  }>(
    `SELECT id, checkout_session_id, hold_expires_at
       FROM dive_bookings
      WHERE status = 'pending'
      ORDER BY created_at
      LIMIT 40`,
  );
  if (!pending.rows.length) return;

  const stripe = await getUncachableStripeClient();
  for (const booking of pending.rows) {
    try {
      if (!booking.checkout_session_id) {
        if (booking.hold_expires_at && booking.hold_expires_at <= new Date()) {
          await pool.query(
            `UPDATE dive_bookings SET status = 'expired', updated_at = NOW()
              WHERE id = $1 AND status = 'pending'`,
            [booking.id],
          );
        }
        continue;
      }
      const session = await stripe.checkout.sessions.retrieve(
        booking.checkout_session_id,
        { expand: ["payment_intent"] },
      );
      if (session.payment_status === "paid") {
        await settlePaidSession(booking.id, session);
        continue;
      }

      const expired =
        session.status === "expired" ||
        (booking.hold_expires_at !== null &&
          booking.hold_expires_at <= new Date());
      if (expired) {
        if (session.status === "open") {
          await stripe.checkout.sessions.expire(session.id);
        }
        await pool.query(
          `UPDATE dive_bookings SET status = 'expired', updated_at = NOW()
            WHERE id = $1 AND status = 'pending'`,
          [booking.id],
        );
      }
    } catch (error) {
      logger.warn(
        { err: error, bookingId: booking.id },
        "Pending payment reconciliation failed",
      );
    }
  }
}
