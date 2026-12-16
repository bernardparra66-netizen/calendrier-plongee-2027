
import { useEffect, useMemo, useState } from "react";

type Participant = {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  clothingSize: string;
  finSize: string;
  age: number | null;
  divingLevel: string;
  otherDivingLevel: string;
};

type BookingOption = {
  id: string;
  activity: string;
  activityLabel: string;
  trainingProgram?: string | null;
  priceCents: number;
  campingPriceCents: number | null;
  capacity: number | null;
  durationMinutes: number;
  minimumAge: number | null;
  available: number | null;
  bookable: boolean;
  enabled: boolean;
};

type BookingSlot = {
  id: string;
  date: string;
  site: string;
  siteLabel: string;
  startTime: string;
  options: BookingOption[];
  selectedOptionId: string | null;
  booked: number;
  available: number | null;
  bookable: boolean;
  enabled: boolean;
  note?: string | null;
};

const months = [
  { value: "2027-06", label: "Juin 2027" },
  { value: "2027-07", label: "Juillet 2027" },
  { value: "2027-08", label: "Août 2027" },
  { value: "2027-09", label: "Septembre 2027" },
];

const emptyParticipant = (): Participant => ({
  firstName: "",
  lastName: "",
  phone: "",
  email: "",
  clothingSize: "",
  finSize: "",
  age: null,
  divingLevel: "",
  otherDivingLevel: "",
});

function extractSlots(data: unknown): BookingSlot[] {
  if (Array.isArray(data)) {
    if (data.every((item) => item && typeof item === "object" && "startTime" in item)) {
      return data as BookingSlot[];
    }
    for (const item of data) {
      const found = extractSlots(item);
      if (found.length) return found;
    }
  }

  if (data && typeof data === "object") {
    const object = data as Record<string, unknown>;
    for (const key of ["slots", "availability", "items", "data", "results"]) {
      if (object[key] !== undefined) {
        const found = extractSlots(object[key]);
        if (found.length) return found;
      }
    }
  }

  return [];
}

function formatDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

function getWeekKey(date: string) {
  const value = new Date(`${date}T12:00:00`);
  const day = (value.getDay() + 6) % 7;
  value.setDate(value.getDate() - day);
  return value.toISOString().slice(0, 10);
}

function formatWeekRange(weekKey: string, month: string) {
  const firstOfMonth = new Date(`${month}-01T12:00:00`);
  const lastOfMonth = new Date(firstOfMonth.getFullYear(), firstOfMonth.getMonth() + 1, 0, 12);
  const monday = new Date(`${weekKey}T12:00:00`);
  const sunday = new Date(monday);
  sunday.setDate(sunday.getDate() + 6);
  const start = monday < firstOfMonth ? firstOfMonth : monday;
  const end = sunday > lastOfMonth ? lastOfMonth : sunday;
  const options: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" };
  return `Du ${start.toLocaleDateString("fr-FR", options)} au ${end.toLocaleDateString("fr-FR", options)}`;
}

function euro(cents: number) {
  return (cents / 100).toLocaleString("fr-FR", {
    style: "currency",
    currency: "EUR",
  });
}

export default function App() {
  const [month, setMonth] = useState("2027-06");
  const [site, setSite] = useState("all");
  const [selectedActivity, setSelectedActivity] = useState<string | null>(null);
  const [slots, setSlots] = useState<BookingSlot[]>([]);
  const [expandedWeek, setExpandedWeek] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedSlot, setSelectedSlot] = useState<BookingSlot | null>(null);
  const [selectedOption, setSelectedOption] = useState<BookingOption | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([
    emptyParticipant(),
  ]);
  const [promoCode, setPromoCode] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadAvailability() {
      setLoading(true);
      setError("");
      setSelectedSlot(null);
      setSelectedOption(null);

      try {
        const siteQuery = site === "all" ? "" : `&site=${site}`;
        const response = await fetch(
          `/api/booking/availability?month=${month}${siteQuery}`,
          { cache: "no-store" }
        );

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || "Impossible de charger les disponibilités.");
        }

        const result = extractSlots(data);

        if (!cancelled) {
          setSlots(result);
          if (!result.length) {
            setError("Aucun créneau trouvé pour cette période.");
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Une erreur est survenue."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadAvailability();

    return () => {
      cancelled = true;
    };
  }, [month, site]);

  const groupedWeeks = useMemo(() => {
    const groups: Record<string, BookingSlot[]> = {};

    for (const slot of slots) {
      const weekKey = getWeekKey(slot.date);
      if (!groups[weekKey]) groups[weekKey] = [];
      groups[weekKey].push(slot);
    }

    return Object.entries(groups)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([weekKey, weekSlots]) => [
        weekKey,
        weekSlots.sort((a, b) =>
          a.date === b.date
            ? a.startTime.localeCompare(b.startTime)
            : a.date.localeCompare(b.date)
        ),
      ] as [string, BookingSlot[]]);
  }, [slots]);

  useEffect(() => {
    setExpandedWeek(groupedWeeks[0]?.[0] ?? null);
  }, [month, site, groupedWeeks]);

  function chooseActivity(activity: string) {
    setSelectedActivity(activity);
    setSite(activity === "exploration" || activity === "training" ? "peyrefite" : "all");
    setSelectedSlot(null);
    setSelectedOption(null);
    setError("");
  }

  function chooseOption(slot: BookingSlot, option: BookingOption) {
    setSelectedSlot(slot);
    setSelectedOption(option);
    setParticipants([emptyParticipant()]);
    setError("");
  }

  function updateParticipant(
    index: number,
    field: keyof Participant,
    value: string
  ) {
    setParticipants((current) =>
      current.map((person, i) =>
        i === index
          ? {
              ...person,
              [field]: field === "age" ? (value ? Number(value) : null) : value,
            }
          : person
      )
    );
  }

  function changeParticipantCount(count: number) {
    const safeCount = Math.max(1, Math.min(12, count));
    setParticipants((current) =>
      Array.from({ length: safeCount }, (_, i) =>
        current[i] || emptyParticipant()
      )
    );
  }

  async function checkout() {
    if (!selectedSlot || !selectedOption) return;

    for (const person of participants) {
      if (
        !person.firstName.trim() ||
        !person.lastName.trim() ||
        !person.phone.trim() ||
        !person.email.trim() ||
        !person.clothingSize.trim() ||
        !person.finSize.trim() ||
        ((selectedActivity === "exploration" || selectedActivity === "training") &&
          (!person.divingLevel ||
            (person.divingLevel === "Autre niveau" && !person.otherDivingLevel.trim())))
      ) {
        setError("Merci de remplir tous les champs obligatoires.");
        return;
      }
    }

    setSending(true);
    setError("");

    try {
      const response = await fetch("/api/booking/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slotId: selectedSlot.id,
          optionId: selectedOption.id,
          promoCode,
          participants: participants.map((person) => ({
            ...person,
            divingLevel:
              selectedActivity === "exploration" || selectedActivity === "training"
                ? person.divingLevel === "Autre niveau"
                  ? person.otherDivingLevel.trim()
                  : person.divingLevel
                : null,
          })),
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "La réservation n'a pas pu être créée.");
      }

      if (!data.checkoutUrl) {
        throw new Error("Le lien de paiement n'a pas été reçu.");
      }
      console.log("Adresse de paiement reçue :", data.checkoutUrl);
      window.location.assign(data.checkoutUrl);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Une erreur est survenue."
      );
      setSending(false);
    }
  }

  const maxParticipants = selectedOption
    ? Math.max(
        1,
        Math.min(
          12,
          selectedOption.capacity ?? 12,
          selectedOption.available ?? 12
        )
      )
    : 1;

  return (
    <main style={styles.page}>
      <header style={styles.header}>
        <img
          src="https://image.jimcdn.com/app/cms/image/transf/dimension%3D1040x10000%3Aformat%3Djpg/path/sff20fd8675eb3704/image/ia2b76c50418a8710/version/1668079663/image.jpg"
          alt="Bandeau du site Plongez avec Bernard Parra"
          style={styles.bannerImage}
        />
      </header>

      <section style={styles.panel}>
        <h2>1. Choisissez votre activité</h2>

        {!selectedActivity ? (
          <div style={styles.activityGrid}>
            {[
              { id: "baptism", label: "Baptême de plongée", detail: "Dès 8 ans · À partir de 99 €" },
              { id: "snorkeling", label: "Randonnée palmée", detail: "Dès 7 ans · À partir de 49 €" },
              { id: "exploration", label: "Exploration – matériel inclus", detail: "À partir de 69 € · Peyrefite" },
              { id: "training", label: "Formation", detail: "À partir de 79 € · Peyrefite" },
            ].map((activity) => (
              <button
                key={activity.id}
                type="button"
                onClick={() => chooseActivity(activity.id)}
                style={styles.activityChoice}
              >
                <strong>{activity.label}</strong>
                <small>{activity.detail}</small>
              </button>
            ))}
          </div>
        ) : (
          <>
            <div style={styles.selectedActivity}>
              <div>
                <strong>Activité choisie :</strong>{" "}
                {({ baptism: "Baptême de plongée", snorkeling: "Randonnée palmée", exploration: "Exploration – matériel inclus", training: "Formation" } as Record<string, string>)[selectedActivity]}
              </div>
              <button type="button" onClick={() => chooseActivity("")} style={styles.changeActivity}>Changer</button>
            </div>

        <h3 style={styles.stepTitle}>2. Choisissez une date</h3>
        <label style={styles.label}>Mois</label>
        <select
          style={styles.input}
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        >
          {months.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>

        <label style={styles.label}>
          {selectedActivity === "exploration" || selectedActivity === "training"
            ? "Lieu de plongée (Peyrefite uniquement)"
            : "Lieu de plongée"}
        </label>
        <select
          style={styles.input}
          disabled={selectedActivity === "exploration" || selectedActivity === "training"}
          value={site}
          onChange={(e) => setSite(e.target.value)}
        >
          <option value="all">Tous les lieux</option>
          <option value="racou">Plage du Racou – Argelès-sur-Mer</option>
          <option value="peyrefite">Réserve naturelle marine – Plage de Peyrefite – Cerbère</option>
        </select>

        {loading && <p>Chargement des disponibilités...</p>}
        {error && <p style={styles.error}>{error}</p>}
        <h3 style={styles.stepTitle}>3. Choisissez un horaire</h3>
        {!loading && selectedActivity && !slots.some((slot) =>
          slot.options.some((option) => option.enabled && option.activity === selectedActivity)
        ) && (
          <p>Aucune date ne propose cette activité pour le mois et le lieu sélectionnés.</p>
        )}

        {!loading &&
          groupedWeeks.map(([weekKey, weekSlots], weekIndex) => {
            const activityWeekSlots = weekSlots.filter((slot) =>
              slot.options.some((option) => option.enabled && option.activity === selectedActivity)
            );
            if (!activityWeekSlots.length) return null;
            const isExpanded = expandedWeek === weekKey;
            const days: Record<string, BookingSlot[]> = {};

            for (const slot of activityWeekSlots) {
              if (!days[slot.date]) days[slot.date] = [];
              days[slot.date].push(slot);
            }

            return (
              <div key={weekKey} style={styles.week}>
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() =>
                    setExpandedWeek(isExpanded ? null : weekKey)
                  }
                  style={styles.weekToggle}
                >
                  <span>
                    <strong>Semaine {weekIndex + 1}</strong>
                    <small style={styles.weekRange}>
                      {formatWeekRange(weekKey, month)}
                    </small>
                  </span>
                  <strong>{isExpanded ? "−" : "+"}</strong>
                </button>

                {isExpanded &&
                  Object.entries(days)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([date, daySlots]) => (
                      <div key={date} style={styles.day}>
                        <h3 style={styles.dayTitle}>{formatDate(date)}</h3>

                        {(["Matin", "Après-midi"] as const).map((period) => {
                          const periodSlots = daySlots
                            .filter((slot) => slot.options.some((option) => option.enabled && option.activity === selectedActivity))
                            .filter((slot) =>
                              period === "Matin"
                                ? slot.startTime < "12:30"
                                : slot.startTime >= "12:30"
                            )
                            .sort((a, b) => a.startTime.localeCompare(b.startTime));

                          if (!periodSlots.length) return null;

                          return (
                            <div key={period} style={styles.period}>
                              {period !== "Matin" && (
                                <h4 style={styles.periodTitle}>{period}</h4>
                              )}
                              <div style={styles.timeGrid}>
                                {periodSlots.map((slot) => (
                                  <div key={slot.id} style={styles.timeCard}>
                                    <strong style={styles.timeCardTitle}>
                                      {slot.startTime.slice(0, 5)}
                                    </strong>
                                    <div style={styles.timeCardOptions}>
                                      {(() => {
                                        const isGroupedTraining =
                                          selectedActivity === "training" &&
                                          ["11:00", "12:00"].includes(slot.startTime.slice(0, 5));
                                        const trainingOptions = slot.options.filter(
                                          (option) => option.enabled && option.activity === "training"
                                        );
                                        const visibleOptions = slot.options.filter(
                                          (option) =>
                                            option.enabled &&
                                            option.activity === selectedActivity &&
                                            !(isGroupedTraining && option.activity === "training")
                                        );
                                        const groupCanBook =
                                          slot.enabled &&
                                          slot.bookable &&
                                          trainingOptions.some(
                                            (option) =>
                                              option.bookable &&
                                              (option.available === null || option.available > 0)
                                          );
                                        return (
                                          <>
                                            {visibleOptions.map((option) => {
                                              const available =
                                                option.available === null || option.available > 0;
                                              const canBook =
                                                slot.enabled && slot.bookable && option.bookable && available;
                                              return (
                                                <button
                                                  key={option.id}
                                                  disabled={!canBook}
                                                  onClick={() => chooseOption(slot, option)}
                                                  style={{
                                                    ...styles.option,
                                                    ...(selectedOption?.id === option.id &&
                                                    selectedSlot?.id === slot.id
                                                      ? styles.optionSelected
                                                      : {}),
                                                    ...(!canBook ? styles.disabled : {}),
                                                  }}
                                                >
                                                  <span>{option.activityLabel}</span>
                                                  <strong>{euro(option.priceCents)}</strong>
                                                  <small style={{ width: "100%", fontSize: 11, opacity: 0.8 }}>
                                                    {option.available === null
                                                      ? "Disponibilité à confirmer"
                                                      : `${option.available} place(s) disponible(s)`}
                                                  </small>
                                                </button>
                                              );
                                            })}
                                            {isGroupedTraining && trainingOptions.length > 0 && (
                                              <button
                                                key="formation-group"
                                                disabled={!groupCanBook}
                                                onClick={() => {
                                                  setSelectedSlot(slot);
                                                  setSelectedOption(null);
                                                  setParticipants([emptyParticipant()]);
                                                  setError("");
                                                }}
                                                style={{
                                                  ...styles.option,
                                                  ...(selectedSlot?.id === slot.id && !selectedOption
                                                    ? styles.optionSelected
                                                    : {}),
                                                  ...(!groupCanBook ? styles.disabled : {}),
                                                }}
                                              >
                                                <span>Formation</span>
                                                <strong>À partir de 79 €</strong>
                                                <small style={{ width: "100%", fontSize: 11, opacity: 0.8 }}>
                                                  Choisir un programme
                                                </small>
                                              </button>
                                            )}
                                          </>
                                        );
                                      })()}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ))}
              </div>
            );
          })}
          </>
        )}
      </section>

      {selectedSlot && !selectedOption &&
        selectedSlot.options.some((option) => option.enabled && option.activity === "training") && (
          <section style={styles.panel}>
            <h2>Choisir votre formation</h2>
            <p>
              <strong>Date :</strong> {formatDate(selectedSlot.date)} ·
              <strong> Heure :</strong> {selectedSlot.startTime.slice(0, 5)}
            </p>
            <p>Sélectionnez le programme souhaité :</p>
            {selectedSlot.options
              .filter((option) => option.enabled && option.activity === "training")
              .sort((a, b) => a.priceCents - b.priceCents)
              .map((option) => {
                const canBook =
                  selectedSlot.enabled &&
                  selectedSlot.bookable &&
                  option.bookable &&
                  (option.available === null || option.available > 0);
                return (
                  <button
                    key={option.id}
                    disabled={!canBook}
                    onClick={() => chooseOption(selectedSlot, option)}
                    style={{
                      ...styles.option,
                      width: "100%",
                      marginBottom: 7,
                      ...(!canBook ? styles.disabled : {}),
                    }}
                  >
                    <span>{option.activityLabel}</span>
                    <strong>{euro(option.priceCents)}</strong>
                    <small style={{ width: "100%", fontSize: 11, opacity: 0.8 }}>
                      {option.available === null
                        ? "Disponibilité à confirmer"
                        : `${option.available} place(s) disponible(s)`}
                    </small>
                  </button>
                );
              })}
          </section>
        )}

      {selectedSlot && selectedOption && (
        <section style={styles.panel}>
          <h2>Votre réservation</h2>

          <p>
            <strong>Date :</strong> {formatDate(selectedSlot.date)}
          </p>
          <p>
            <strong>Heure :</strong> {selectedSlot.startTime.slice(0, 5)}
          </p>
          <p>
            <strong>Lieu :</strong> {selectedSlot.siteLabel}
          </p>
          <p>
            <strong>Activité :</strong> {selectedOption.activityLabel}
          </p>
          <p>
            <strong>Tarif par personne :</strong>{" "}
            {euro(selectedOption.priceCents)}
          </p>

          <label style={styles.label}>Nombre de participants</label>
          <select
            style={styles.input}
            value={participants.length}
            onChange={(e) => changeParticipantCount(Number(e.target.value))}
          >
            {Array.from({ length: maxParticipants }, (_, i) => i + 1).map(
              (count) => (
                <option key={count} value={count}>
                  {count}
                </option>
              )
            )}
          </select>

          {participants.map((person, index) => (
            <div key={index} style={styles.person}>
              <h3>Participant {index + 1}</h3>

              <label style={styles.label}>Prénom *</label>
              <input
                style={styles.input}
                value={person.firstName}
                onChange={(e) =>
                  updateParticipant(index, "firstName", e.target.value)
                }
              />

              <label style={styles.label}>Nom *</label>
              <input
                style={styles.input}
                value={person.lastName}
                onChange={(e) =>
                  updateParticipant(index, "lastName", e.target.value)
                }
              />

              <label style={styles.label}>Téléphone *</label>
              <input
                style={styles.input}
                type="tel"
                value={person.phone}
                onChange={(e) =>
                  updateParticipant(index, "phone", e.target.value)
                }
              />

              <label style={styles.label}>Adresse e-mail *</label>
              <input
                style={styles.input}
                type="email"
                value={person.email}
                onChange={(e) =>
                  updateParticipant(index, "email", e.target.value)
                }
              />

              <label style={styles.label}>Taille de combinaison *</label>
              <input
                style={styles.input}
                placeholder="Exemple : M, L, XL"
                value={person.clothingSize}
                onChange={(e) =>
                  updateParticipant(index, "clothingSize", e.target.value)
                }
              />

              <label style={styles.label}>Pointure des palmes *</label>
              <input
                style={styles.input}
                type="number"
                value={person.finSize}
                onChange={(e) =>
                  updateParticipant(index, "finSize", e.target.value)
                }
              />

              <label style={styles.label}>Âge</label>
              <input
                style={styles.input}
                type="number"
                min="1"
                max="120"
                value={person.age ?? ""}
                onChange={(e) =>
                  updateParticipant(index, "age", e.target.value)
                }
              />

              {(selectedActivity === "exploration" || selectedActivity === "training") && (
                <>
                  <label style={styles.label}>Votre niveau de plongée *</label>
                  <select
                    style={styles.input}
                    value={person.divingLevel}
                    onChange={(e) => {
                      updateParticipant(index, "divingLevel", e.target.value);
                      if (e.target.value !== "Autre niveau") {
                        updateParticipant(index, "otherDivingLevel", "");
                      }
                    }}
                  >
                    <option value="">Choisissez votre niveau</option>
                    <option value="PE12">PE12</option>
                    <option value="Niveau 1">Niveau 1</option>
                    <option value="Niveau 2">Niveau 2</option>
                    <option value="Niveau 3">Niveau 3</option>
                    <option value="Open Water">Open Water</option>
                    <option value="Advanced">Advanced</option>
                    <option value="Autre niveau">Autre niveau</option>
                  </select>
                  {person.divingLevel === "Autre niveau" && (
                    <input
                      style={styles.input}
                      placeholder="Précisez votre niveau"
                      maxLength={80}
                      value={person.otherDivingLevel}
                      onChange={(e) =>
                        updateParticipant(index, "otherDivingLevel", e.target.value)
                      }
                    />
                  )}
                </>
              )}
            </div>
          ))}
          <label style={styles.label}>Code promo (tarif camping)</label>
          <input
            style={styles.input}
            type="text"
            placeholder="Exemple : ete2027"
            value={promoCode}
            onChange={(e) => setPromoCode(e.target.value)}
          />
          <h3 style={styles.total}>
            Total : {euro(
              (promoCode.trim().toLowerCase() === "ete2027" &&
              selectedOption.campingPriceCents !== null
                ? selectedOption.campingPriceCents
                : selectedOption.priceCents) * participants.length
            )}
          </h3>

          <button
            style={styles.payButton}
            disabled={sending}
            onClick={checkout}
          >
            {sending ? "Préparation du paiement..." : "Réserver et payer en ligne"}
          </button>

          <p style={styles.small}>
            Votre réservation sera finalisée après validation du paiement.
          </p>
        </section>
      )}

      <footer style={styles.footer}>
        Association plongée – Côte Vermeille – Saison 2027
      </footer>
    </main>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    maxWidth: 900,
    margin: "0 auto",
    padding: 20,
    fontFamily: "Arial, sans-serif",
    color: "#17364a",
    background: "#f3f8fa",
    minHeight: "100vh",
  },
  header: {
    width: "100%",
    padding: 0,
    background: "transparent",
    borderRadius: 0,
    marginBottom: 24,
    overflow: "hidden",
  },
  bannerImage: {
    display: "block",
    width: "100%",
    height: "auto",
    borderRadius: 24,
  },
  title: { color: "#075675", marginBottom: 8 },
  subtitle: { color: "#477184" },
  panel: {
    background: "white",
    borderRadius: 14,
    padding: 22,
    marginBottom: 22,
    boxShadow: "0 3px 14px rgba(0,0,0,0.06)",
  },
  activityGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
    gap: 12,
    marginTop: 18,
  },
  activityChoice: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: 8,
    minHeight: 86,
    padding: 16,
    border: "1px solid #9fc7d5",
    borderRadius: 10,
    background: "#f1f9fb",
    color: "#16475c",
    cursor: "pointer",
    textAlign: "left",
    fontSize: 15,
  },
  selectedActivity: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    flexWrap: "wrap",
    margin: "14px 0 20px",
    padding: 12,
    borderRadius: 8,
    background: "#edf7fa",
  },
  changeActivity: {
    border: "1px solid #9fc7d5",
    borderRadius: 7,
    padding: "7px 10px",
    background: "white",
    color: "#075675",
    cursor: "pointer",
  },
  stepTitle: { color: "#075675", marginTop: 20 },
  label: {
    display: "block",
    fontWeight: 600,
    marginTop: 14,
    marginBottom: 6,
  },
  input: {
    display: "block",
    width: "100%",
    boxSizing: "border-box",
    padding: 12,
    border: "1px solid #b8ccd5",
    borderRadius: 8,
    fontSize: 16,
    background: "white",
  },
  week: {
    marginTop: 16,
    border: "1px solid #d8e5eb",
    borderRadius: 10,
    overflow: "hidden",
  },
  weekToggle: {
    display: "flex",
    width: "100%",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    padding: "16px",
    border: 0,
    background: "#edf7fa",
    color: "#075675",
    cursor: "pointer",
    textAlign: "left",
    fontSize: 16,
  },
  weekRange: {
    display: "block",
    marginTop: 4,
    color: "#477184",
    fontSize: 13,
    fontWeight: 400,
  },
  day: { marginTop: 18, padding: "0 14px" },
  dayTitle: {
    textTransform: "capitalize",
    color: "#075675",
    borderBottom: "1px solid #d8e5eb",
    paddingBottom: 8,
  },
  period: { marginTop: 14 },
  periodTitle: {
    margin: "10px 0",
    color: "#477184",
    fontSize: 14,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
  },
  timeGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: 10,
  },
  timeCard: {
    minWidth: 0,
    padding: 7,
    border: "1px solid #d8e5eb",
    borderRadius: 9,
    background: "#fbfdfe",
  },
  timeCardTitle: {
    display: "block",
    textAlign: "center",
    color: "#075675",
    fontSize: 16,
    marginBottom: 8,
  },
  timeCardOptions: {
    display: "flex",
    flexDirection: "column",
    gap: 5,
  },
  option: {
    display: "flex",
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: 6,
    rowGap: 2,
    padding: "7px 8px",
    border: "1px solid #9fc7d5",
    borderRadius: 7,
    background: "#f1f9fb",
    color: "#16475c",
    cursor: "pointer",
    textAlign: "left",
    fontSize: 13,
    lineHeight: 1.25,
  },
  optionSelected: {
    border: "2px solid #087da5",
    background: "#dff4fa",
  },
  disabled: {
    opacity: 0.45,
    cursor: "not-allowed",
  },
  person: {
    padding: 16,
    marginTop: 18,
    background: "#f5fafb",
    borderRadius: 10,
    border: "1px solid #dce9ed",
  },
  total: {
    textAlign: "right",
    color: "#075675",
    marginTop: 25,
  },
  payButton: {
    width: "100%",
    padding: 16,
    border: 0,
    borderRadius: 9,
    background: "#087da5",
    color: "white",
    fontSize: 17,
    fontWeight: 700,
    cursor: "pointer",
  },
  small: { textAlign: "center", color: "#647b86", fontSize: 13 },
  error: { color: "#b42318", fontWeight: 600 },
  footer: {
    textAlign: "center",
    padding: 20,
    color: "#6b8793",
    fontSize: 13,
  },
};
