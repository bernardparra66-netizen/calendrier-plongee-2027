import { and, eq, gte, lte, sql } from "drizzle-orm";
import { db, diveSlotOptions, diveSlots } from "@workspace/db";
import { logger } from "./logger";

const seasonStart = "2027-05-04";
const seasonEnd = "2027-09-30";

const trainingPrograms = [
  { program: "decouverte", priceCents: 12_900 },
  { program: "pe12", priceCents: 23_800 },
  { program: "pe12-to-n1", priceCents: 26_900 },
  { program: "niveau1", priceCents: 43_500 },
  { program: "technique", priceCents: 7_900 },
] as const;

function timeLabel(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:00`;
}

function dateRange() {
  const dates: string[] = [];
  const start = new Date(`${seasonStart}T12:00:00Z`);
  const end = new Date(`${seasonEnd}T12:00:00Z`);
  for (const cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    dates.push(cursor.toISOString().slice(0, 10));
  }
  return dates;
}

export async function seedSeasonSchedule() {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('plongee-season-2027'))`);

    const existing = await tx
      .select({ id: diveSlotOptions.id })
      .from(diveSlotOptions)
      .limit(1);
    if (existing.length) {
      await tx
        .update(diveSlotOptions)
        .set({ priceCents: 9_900, campingPriceCents: 9_500, minimumAge: 8 })
        .where(eq(diveSlotOptions.activity, "baptism"));
      await tx
        .update(diveSlotOptions)
        .set({ capacity: 4 })
        .where(eq(diveSlotOptions.activity, "training"));
      await tx
        .update(diveSlotOptions)
        .set({ capacity: 2 })
        .where(
          and(
            eq(diveSlotOptions.activity, "training"),
            eq(diveSlotOptions.trainingProgram, "decouverte"),
          ),
        );
      await tx
        .update(diveSlotOptions)
        .set({ capacity: 4 })
        .where(
          and(
            eq(diveSlotOptions.activity, "training"),
            eq(diveSlotOptions.trainingProgram, "pe12"),
          ),
        );
      // Baptism slots run from 09:30 to 12:00 only; 09:00 is reserved for Peyrefite exploration.
      // Disable legacy baptism options outside that window without deleting bookings or slots.
      await tx.execute(sql`
        UPDATE dive_slot_options
        SET enabled = false
        WHERE activity = 'baptism'
          AND slot_id IN (
            SELECT id FROM dive_slots
            WHERE start_time < '09:30:00' OR start_time > '12:00:00'
          )
      `);

      // Retire des disponibilités les anciennes options qui ne correspondent plus aux règles 2027.
      // Les réservations existantes restent intactes : seules les options sont désactivées.
      await tx.execute(sql`
        UPDATE dive_slot_options
        SET enabled = false
        WHERE activity = 'exploration'
          AND slot_id IN (
            SELECT id FROM dive_slots
            WHERE service_date BETWEEN ${seasonStart}::date AND ${seasonEnd}::date
              AND (site <> 'peyrefite' OR start_time <> '09:00:00')
          )
      `);
      await tx.execute(sql`
        UPDATE dive_slot_options
        SET enabled = false
        WHERE activity = 'training'
          AND slot_id IN (
            SELECT id FROM dive_slots
            WHERE service_date BETWEEN ${seasonStart}::date AND ${seasonEnd}::date
              AND EXTRACT(ISODOW FROM service_date) = 2
              AND start_time = '14:00:00'
          )
      `);
      logger.info("Existing 2027 schedule found; completing missing dates and activity options.");
    }

    const definitions: Array<{
      serviceDate: string;
      site: "racou" | "peyrefite";
      startTime: string;
    }> = [];

    for (const serviceDate of dateRange()) {
      const weekday = new Date(`${serviceDate}T12:00:00Z`).getUTCDay();
      if (weekday !== 2 && weekday !== 4 && weekday !== 5) continue;
      const site = weekday === 2 ? "racou" : "peyrefite";
      for (let minute = 9 * 60; minute <= 12 * 60; minute += 30) {
        if (site === "racou" && minute === 9 * 60) continue;
        definitions.push({ serviceDate, site, startTime: timeLabel(minute) });
      }
      definitions.push({ serviceDate, site, startTime: "13:00:00" });
      // Aucun créneau d'activité n'est proposé le mardi après-midi.
    }

    await tx.insert(diveSlots).values(definitions).onConflictDoNothing();
    const seededSlots = await tx
      .select({
        id: diveSlots.id,
        serviceDate: diveSlots.serviceDate,
        site: diveSlots.site,
        startTime: diveSlots.startTime,
      })
      .from(diveSlots)
      .where(
        and(
          gte(diveSlots.serviceDate, seasonStart),
          lte(diveSlots.serviceDate, seasonEnd),
        ),
      );

    const options = [];
    for (const slot of seededSlots) {
      const startTime = slot.startTime.slice(0, 5);
      const weekday = new Date(`${slot.serviceDate}T12:00:00Z`).getUTCDay();
      const isRacou = slot.site === "racou";

      if (startTime === "13:00") {
        options.push({
          slotId: slot.id,
          optionKey: "snorkeling",
          activity: "snorkeling" as const,
          trainingProgram: null,
          priceCents: 4_900,
          campingPriceCents: 4_500,
          capacity: 8,
          durationMinutes: 60,
          minimumAge: 7,
        });
      } else if (
        ["09:30", "10:00", "10:30", "11:00", "11:30", "12:00"].includes(startTime)
      ) {
        options.push({
          slotId: slot.id,
          optionKey: "baptism",
          activity: "baptism" as const,
          trainingProgram: null,
          priceCents: 9_900,
          campingPriceCents: 9_500,
          capacity: 1,
          durationMinutes: 30,
          minimumAge: 8,
        });
      }

      if (!isRacou && startTime === "09:00") {
        options.push({
          slotId: slot.id,
          optionKey: "exploration",
          activity: "exploration" as const,
          trainingProgram: null,
          priceCents: 6_900,
          capacity: 4,
          durationMinutes: 60,
          minimumAge: null,
        });
      }
      const isThursdayOrFridayTraining =
        !isRacou &&
        (weekday === 4 || weekday === 5) &&
        (startTime === "11:00" || startTime === "12:00");
      if (isThursdayOrFridayTraining) {
        for (const training of trainingPrograms) {
          options.push({
            slotId: slot.id,
            optionKey: `training:${training.program}`,
            activity: "training" as const,
            trainingProgram: training.program,
            priceCents: training.priceCents,
            capacity: training.program === "decouverte" ? 2 : 4,
            durationMinutes: 60,
            minimumAge: null,
          });
        }
      }
    }

    if (options.length) {
      await tx.insert(diveSlotOptions).values(options).onConflictDoNothing();
    }
    logger.info(
      { slots: seededSlots.length, options: options.length },
      "Initialized 2027 diving schedule",
    );
  });
}
