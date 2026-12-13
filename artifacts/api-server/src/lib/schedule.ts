import { pool } from "@workspace/db";
import { logger } from "./logger";

const seasonStart = "2027-06-01";
const seasonEnd = "2027-09-30";
const trainingPrograms = [
  { program: "decouverte", priceCents: 12_900, capacity: 2 },
  { program: "pe12", priceCents: 23_800, capacity: 4 },
  { program: "pe12-to-n1", priceCents: 26_900, capacity: 4 },
  { program: "niveau1", priceCents: 43_500, capacity: 4 },
  { program: "technique", priceCents: 7_900, capacity: 4 },
] as const;

type Slot = { id: string; service_date: string; site: "racou" | "peyrefite"; start_time: string };

function dateRange() {
  const dates: string[] = [];
  const cursor = new Date(`${seasonStart}T12:00:00Z`);
  const end = new Date(`${seasonEnd}T12:00:00Z`);
  for (; cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    dates.push(cursor.toISOString().slice(0, 10));
  }
  return dates;
}

function timeLabel(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00`;
}

export async function seedSeasonSchedule() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('plongee-season-2027'))");

    const slotValues: unknown[] = [];
    const slotRows: string[] = [];
    for (const date of dateRange()) {
      const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
      if (![2, 4, 5].includes(weekday)) continue;
      const site = weekday === 2 ? "racou" : "peyrefite";
      const times = Array.from({ length: 7 }, (_, index) => timeLabel(9 * 60 + index * 30));
      times.push("13:00:00");
      for (const time of times) {
        const offset = slotValues.length;
        slotValues.push(date, site, time);
        slotRows.push(`($${offset + 1}::date, $${offset + 2}, $${offset + 3}::time)`);
      }
    }
    for (let start = 0; start < slotRows.length; start += 250) {
      const rows = slotRows.slice(start, start + 250);
      const values = slotValues.slice(start * 3, (start + rows.length) * 3);
      const placeholders = rows.map((row, i) => {
        const base = i * 3 + 1;
        return `($${base}::date, $${base + 1}, $${base + 2}::time)`;
      });
      await client.query(
        `INSERT INTO dive_slots (service_date, site, start_time) VALUES ${placeholders.join(",")} ON CONFLICT (service_date, site, start_time) DO NOTHING`,
        values,
      );
    }

    const slots = await client.query<Slot>(
      `SELECT id, service_date::text, site, start_time::text
         FROM dive_slots
        WHERE service_date >= $1 AND service_date <= $2
        ORDER BY service_date, start_time`,
      [seasonStart, seasonEnd],
    );

    const optionRows: Array<{
      slotId: string; optionKey: string; activity: string; program: string | null;
      price: number; camping: number | null; capacity: number; duration: number; minimumAge: number | null;
    }> = [];
    for (const slot of slots.rows) {
      const start = slot.start_time.slice(0, 5);
      const weekday = new Date(`${slot.service_date}T12:00:00Z`).getUTCDay();
      if (start === "13:00") {
        optionRows.push({ slotId: slot.id, optionKey: "snorkeling", activity: "snorkeling", program: null, price: 4_900, camping: 4_500, capacity: 8, duration: 60, minimumAge: 7 });
        continue;
      }
      optionRows.push({ slotId: slot.id, optionKey: "baptism", activity: "baptism", program: null, price: 9_900, camping: 9_500, capacity: 1, duration: 30, minimumAge: 8 });
      if (slot.site === "racou") continue;
      if (start === "09:00") {
        optionRows.push({ slotId: slot.id, optionKey: "exploration", activity: "exploration", program: null, price: 6_900, camping: null, capacity: 4, duration: 60, minimumAge: null });
      }
      if ((weekday === 4 || weekday === 5) && (start === "11:00" || start === "12:00")) {
        for (const training of trainingPrograms) {
          optionRows.push({ slotId: slot.id, optionKey: `training:${training.program}`, activity: "training", program: training.program, price: training.priceCents, camping: null, capacity: training.capacity, duration: 60, minimumAge: null });
        }
      }
    }

    for (let start = 0; start < optionRows.length; start += 250) {
      const rows = optionRows.slice(start, start + 250);
      const values: unknown[] = [];
      const placeholders = rows.map((row, index) => {
        const base = index * 9;
        values.push(row.slotId, row.optionKey, row.activity, row.program, row.price, row.camping, row.capacity, row.duration, row.minimumAge);
        return `($${base + 1}::uuid, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9})`;
      });
      await client.query(
        `INSERT INTO dive_slot_options (slot_id, option_key, activity, training_program, price_cents, camping_price_cents, capacity, duration_minutes, minimum_age) VALUES ${placeholders.join(",")} ON CONFLICT (slot_id, option_key) DO NOTHING`,
        values,
      );
    }

    await client.query("COMMIT");
    logger.info({ slots: slots.rowCount, options: optionRows.length }, "Planning 2027 initialisé");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
