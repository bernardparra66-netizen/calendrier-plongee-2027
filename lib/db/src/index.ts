import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema/index.js";

export { diveSlotOptions, diveSlots } from "./schema/index.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL est obligatoire pour connecter la base de données.");
}

export const pool = new Pool({
  connectionString,
  max: Number(process.env.DB_POOL_MAX ?? 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ...(process.env.DATABASE_SSL === "true"
    ? { ssl: { rejectUnauthorized: false } }
    : {}),
});

pool.on("error", (error) => {
  console.error("Erreur inattendue du pool PostgreSQL", error);
});

export const db = drizzle(pool, { schema });

export type { PoolClient };

export async function initializeDatabase(): Promise<void> {
  const statements = [
    `CREATE TABLE IF NOT EXISTS dive_slots (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      service_date date NOT NULL,
      site text NOT NULL CHECK (site IN ('racou', 'peyrefite')),
      start_time time NOT NULL,
      enabled boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (service_date, site, start_time)
    )`,
    `CREATE TABLE IF NOT EXISTS dive_slot_options (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      slot_id uuid NOT NULL REFERENCES dive_slots(id) ON DELETE CASCADE,
      option_key text NOT NULL,
      activity text NOT NULL CHECK (activity IN ('baptism', 'snorkeling', 'exploration', 'training')),
      training_program text,
      price_cents integer NOT NULL CHECK (price_cents >= 0),
      camping_price_cents integer CHECK (camping_price_cents IS NULL OR camping_price_cents >= 0),
      capacity integer CHECK (capacity IS NULL OR capacity >= 0),
      duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
      minimum_age integer,
      enabled boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (slot_id, option_key)
    )`,
    `CREATE TABLE IF NOT EXISTS dive_bookings (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      booking_group_id uuid,
      slot_id uuid NOT NULL REFERENCES dive_slots(id),
      option_id uuid NOT NULL REFERENCES dive_slot_options(id),
      status text NOT NULL CHECK (status IN ('pending', 'confirmed', 'cancelled', 'failed', 'expired')),
      participant_count integer NOT NULL CHECK (participant_count BETWEEN 1 AND 12),
      total_cents integer NOT NULL CHECK (total_cents >= 0),
      checkout_session_id text UNIQUE,
      payment_intent_id text,
      access_token_hash text NOT NULL,
      hold_expires_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      confirmed_at timestamptz,
      cancelled_at timestamptz
    )`,
    `CREATE TABLE IF NOT EXISTS dive_participants (
      id bigserial PRIMARY KEY,
      booking_id uuid NOT NULL REFERENCES dive_bookings(id) ON DELETE CASCADE,
      first_name text NOT NULL,
      last_name text NOT NULL,
      phone text NOT NULL,
      email text NOT NULL,
      clothing_size text NOT NULL,
      fin_size text NOT NULL,
      age integer CHECK (age IS NULL OR age BETWEEN 1 AND 120),
      camping text,
      diving_level text
    )`,
    `CREATE TABLE IF NOT EXISTS dive_promo_codes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      code text NOT NULL UNIQUE,
      enabled boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS dive_stripe_prices (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      offering_key text NOT NULL,
      price_cents integer NOT NULL,
      currency text NOT NULL DEFAULT 'eur',
      stripe_product_id text NOT NULL,
      stripe_price_id text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (offering_key, price_cents, currency)
    )`,
    "ALTER TABLE dive_bookings ADD COLUMN IF NOT EXISTS booking_group_id uuid",
    "ALTER TABLE dive_participants ADD COLUMN IF NOT EXISTS camping text",
    "ALTER TABLE dive_participants ADD COLUMN IF NOT EXISTS diving_level text",
    "CREATE INDEX IF NOT EXISTS dive_slots_date_site_idx ON dive_slots(service_date, site)",
    "CREATE INDEX IF NOT EXISTS dive_bookings_slot_status_idx ON dive_bookings(slot_id, status)",
    "CREATE INDEX IF NOT EXISTS dive_bookings_group_idx ON dive_bookings(booking_group_id)",
    "CREATE INDEX IF NOT EXISTS dive_bookings_hold_expiry_idx ON dive_bookings(status, hold_expires_at)",
    "CREATE INDEX IF NOT EXISTS dive_participants_booking_idx ON dive_participants(booking_id)",
    "INSERT INTO dive_promo_codes (code) VALUES ('ete2027') ON CONFLICT (code) DO NOTHING",
  ];

  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(hashtext('plongee-schema-2027'))");
    for (const statement of statements) await client.query(statement);

    // CREATE TABLE IF NOT EXISTS does not upgrade an older table. Check the
    // complete shape before the booking service starts using the database.
    const requiredColumns: Record<string, string[]> = {
      dive_slots: ["id", "service_date", "site", "start_time", "enabled"],
      dive_slot_options: ["id", "slot_id", "option_key", "activity", "training_program", "price_cents", "camping_price_cents", "capacity", "duration_minutes", "minimum_age", "enabled"],
      dive_bookings: ["id", "booking_group_id", "slot_id", "option_id", "status", "participant_count", "total_cents", "checkout_session_id", "payment_intent_id", "access_token_hash", "hold_expires_at", "created_at", "updated_at", "confirmed_at", "cancelled_at"],
      dive_participants: ["id", "booking_id", "first_name", "last_name", "phone", "email", "clothing_size", "fin_size", "age", "camping", "diving_level"],
      dive_promo_codes: ["id", "code", "enabled", "created_at"],
      dive_stripe_prices: ["id", "offering_key", "price_cents", "currency", "stripe_product_id", "stripe_price_id", "created_at"],
    };
    const schemaResult = await client.query<{ table_name: string; column_name: string }>(
      "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ANY($1::text[])",
      [Object.keys(requiredColumns)],
    );
    const presentColumns = new Set(
      schemaResult.rows.map((row) => row.table_name + "." + row.column_name),
    );
    const missingColumns = Object.entries(requiredColumns).flatMap(([table, columns]) =>
      columns.filter((column) => !presentColumns.has(table + "." + column)).map((column) => table + "." + column),
    );
    if (missingColumns.length) {
      throw new Error(
        "Schéma PostgreSQL incompatible ou ancien. Colonnes manquantes : " + missingColumns.join(", ") + ". Aucune migration automatique n’a été appliquée ; sauvegardez la base et faites vérifier son schéma avant de la connecter.",
      );
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(hashtext('plongee-schema-2027'))").catch(() => undefined);
    client.release();
  }
}
