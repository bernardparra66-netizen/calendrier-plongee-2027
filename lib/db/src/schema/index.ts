import {
  pgTable,
  uuid,
  date,
  time,
  text,
  boolean,
  integer,
  timestamp,
  bigserial,
  unique,
} from "drizzle-orm/pg-core";

export const diveSlots = pgTable("dive_slots", {
  id: uuid("id").defaultRandom().primaryKey(),
  serviceDate: date("service_date").notNull(),
  site: text("site").notNull(),
  startTime: time("start_time").notNull(),
  enabled: boolean("enabled").notNull().default(true),
}, (table) => [unique().on(table.serviceDate, table.site, table.startTime)]);

export const diveSlotOptions = pgTable("dive_slot_options", {
  id: uuid("id").defaultRandom().primaryKey(),
  slotId: uuid("slot_id").notNull().references(() => diveSlots.id, { onDelete: "cascade" }),
  optionKey: text("option_key").notNull(),
  activity: text("activity").notNull(),
  trainingProgram: text("training_program"),
  priceCents: integer("price_cents").notNull(),
  campingPriceCents: integer("camping_price_cents"),
  capacity: integer("capacity"),
  durationMinutes: integer("duration_minutes").notNull(),
  minimumAge: integer("minimum_age"),
  enabled: boolean("enabled").notNull().default(true),
}, (table) => [unique().on(table.slotId, table.optionKey)]);

export const diveBookings = pgTable("dive_bookings", {
  id: uuid("id").defaultRandom().primaryKey(),
  bookingGroupId: uuid("booking_group_id"),
  slotId: uuid("slot_id").notNull().references(() => diveSlots.id),
  optionId: uuid("option_id").notNull().references(() => diveSlotOptions.id),
  status: text("status").notNull(),
  participantCount: integer("participant_count").notNull(),
  totalCents: integer("total_cents").notNull(),
  checkoutSessionId: text("checkout_session_id"),
  paymentIntentId: text("payment_intent_id"),
  accessTokenHash: text("access_token_hash").notNull(),
  holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
});

export const diveParticipants = pgTable("dive_participants", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  bookingId: uuid("booking_id").notNull().references(() => diveBookings.id, { onDelete: "cascade" }),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  phone: text("phone").notNull(),
  email: text("email").notNull(),
  clothingSize: text("clothing_size").notNull(),
  finSize: text("fin_size").notNull(),
  age: integer("age"),
  camping: text("camping"),
  divingLevel: text("diving_level"),
});

export const divePromoCodes = pgTable("dive_promo_codes", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: text("code").notNull().unique(),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const diveStripePrices = pgTable("dive_stripe_prices", {
  id: uuid("id").defaultRandom().primaryKey(),
  offeringKey: text("offering_key").notNull(),
  priceCents: integer("price_cents").notNull(),
  currency: text("currency").notNull().default("eur"),
  stripeProductId: text("stripe_product_id").notNull(),
  stripePriceId: text("stripe_price_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [unique().on(table.offeringKey, table.priceCents, table.currency)]);
