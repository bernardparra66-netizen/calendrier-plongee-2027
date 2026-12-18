import { and, eq, gte, lte, sql } from "drizzle-orm";
import { db, diveSlotOptions, diveSlots } from "@workspace/db";
import { logger } from "./logger";

const seasonStart = "2027-06-01";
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
        .set({ priceCents: 9_900, campingPriceCents: 9_500 })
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
        .set({ capacity: 2 })
        .where(
          and(
            eq(diveSlotOptions.activity, "training"),
            eq(diveSlotOptions.trainingProgram, "pe12"),
          ),
        );
      // Peyrefite's 09:00 slot is reserved for exploration, not baptism.
      await tx.execute(sql`
        UPDATE dive_slot_options
        SET enabled = false
        WHERE activity = 'baptism'
          AND slot_id IN (
            SELECT id FROM dive_slots
            WHERE site = 'peyrefite' AND start_time = '09:00:00'
          )
      `);

      // Tuesday 14:00 training is offered at both Racou and Peyrefite.
      await tx.execute(sql`
        INSERT INTO dive_slots (service_date, site, start_time)
        SELECT day::date, sites.site, '14:00:00'::time
        FROM generate_series(${seasonStart}::date, ${seasonEnd}::date, interval '1 day') AS dates(day)
        CROSS JOIN (VALUES ('racou'), ('peyrefite')) AS sites(site)
        WHERE EXTRACT(ISODOW FROM day) = 2
        ON CONFLICT (service_date, site, start_time) DO NOTHING
      `);
      await tx.execute(sql`
        INSERT INTO dive_slot_options
          (slot_id, option_key, activity, training_program, price_cents, camping_price_cents, capacity, duration_minutes, minimum_age, enabled)
        SELECT id, 'exploration', 'exploration', NULL, 6900, NULL, 4, 60, NULL, true
        FROM dive_slots
        WHERE site = 'racou'
          AND start_time = '14:00:00'
          AND service_date BETWEEN ${seasonStart}::date AND ${seasonEnd}::date
          AND EXTRACT(ISODOW FROM service_date) = 2
        ON CONFLICT (slot_id, option_key) DO NOTHING
      `);
      await tx.execute(sql`
        INSERT INTO dive_slot_options
          (slot_id, option_key, activity, training_program, price_cents, camping_price_cents, capacity, duration_minutes, minimum_age, enabled)
        SELECT s.id, 'training:' || t.program, 'training', t.program, t.price_cents, NULL, t.capacity, 60, NULL, true
        FROM dive_slots s
        CROSS JOIN (VALUES
          ('decouverte', 12900, 2),
          ('pe12', 23800, 4),
          ('pe12-to-n1', 26900, 4),
          ('niveau1', 43500, 4),
          ('technique', 7900, 4)
        ) AS t(program, price_cents, capacity)
        WHERE s.start_time = '14:00:00'
          AND s.service_date BETWEEN ${seasonStart}::date AND ${seasonEnd}::date
          AND EXTRACT(ISODOW FROM s.service_date) = 2
          AND s.site IN ('racou', 'peyrefite')
        ON CONFLICT (slot_id, option_key) DO NOTHING
      `);
      logger.info("2027 diving schedule already initialized; Tuesday 14:00 training enabled at Racou and Peyrefite");
      return;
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
      if (weekday === 2) {
        definitions.push({ serviceDate, site: "racou", startTime: "14:00:00" });
        definitions.push({ serviceDate, site: "peyrefite", startTime: "14:00:00" });
      }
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
      } else if (!(slot.site === "peyrefite" && startTime === "09:00")) {
        options.push({
          slotId: slot.id,
          optionKey: "baptism",
          activity: "baptism" as const,
          trainingProgram: null,
          priceCents: 9_900,
          campingPriceCents: 9_500,
          capacity: 1,
          durationMinutes: 30,
          minimumAge: null,
        });
      }

      if (isRacou && weekday === 2 && startTime === "14:00") {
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
      if (!isRacou && (startTime === "09:00" || startTime === "10:00")) {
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
      const isTuesdayAfternoonTraining = weekday === 2 && startTime === "14:00";
      const isThursdayOrFridayTraining =
        (weekday === 4 || weekday === 5) &&
        (startTime === "11:00" || startTime === "12:00");
      if (isTuesdayAfternoonTraining || (!isRacou && isThursdayOrFridayTraining)) {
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
