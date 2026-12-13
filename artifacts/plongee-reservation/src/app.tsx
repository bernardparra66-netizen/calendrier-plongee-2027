import { useEffect, useMemo, useState } from "react";

type Participant = {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  clothingSize: string;
  finSize: string;
  age: number | null;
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

type BookingConfirmation = {
  bookingId: string;
  status: string;
  date: string;
  siteLabel: string;
  activityLabel: string;
  trainingProgram: string | null;
  startTime: string;
  participantCount: number;
  totalCents: number;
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

function euro(cents: number) {
  return (cents / 100).toLocaleString("fr-FR", {
    style: "currency",
    currency: "EUR",
  });
}

export default function App() {
  const isEmbed = new URLSearchParams(window.location.search).get("embed") === "1";
  const [month, setMonth] = useState("2027-06");
  const [site, setSite] = useState("racou");
  const [slots, setSlots] = useState<BookingSlot[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedSlot, setSelectedSlot] = useState<BookingSlot | null>(null);
  const [selectedOption, setSelectedOption] = useState<BookingOption | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([
    emptyParticipant(),
  ]);
  const [promoCode, setPromoCode] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmation, setConfirmation] = useState<BookingConfirmation | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmationError, setConfirmationError] = useState("");
  const [paymentCancelled, setPaymentCancelled] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadAvailability() {
      if (new URLSearchParams(window.location.search).has("bookingId")) return;
      setLoading(true);
      setError("");
      setSelectedSlot(null);
      setSelectedOption(null);

      try {
        const response = await fetch(
          `/api/booking/availability?month=${month}&site=${site}`,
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

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("payment") === "cancelled") {
      setPaymentCancelled(true);
      return;
    }

    const bookingId = params.get("bookingId");
    const token = params.get("token");
    const sessionId = params.get("session_id");
    if (!bookingId || !token || !sessionId) return;

    let cancelled = false;
    async function confirmPayment() {
      setConfirming(true);
      setConfirmationError("");
      try {
        const response = await fetch("/api/booking/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bookingId, token, sessionId }),
        });
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.error || "La confirmation du paiement a échoué.");
        }
        if (!cancelled) setConfirmation(data as BookingConfirmation);
      } catch (error) {
        if (!cancelled) {
          setConfirmationError(
            error instanceof Error ? error.message : "La confirmation du paiement a échoué."
          );
        }
      } finally {
        if (!cancelled) setConfirming(false);
      }
    }

    void confirmPayment();
    return () => {
      cancelled = true;
    };
  }, []);

  const groupedSlots = useMemo(() => {
    const groups: Record<string, BookingSlot[]> = {};

    for (const slot of slots) {
      if (!groups[slot.date]) groups[slot.date] = [];
      groups[slot.date].push(slot);
    }

    return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b));
  }, [slots]);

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
        (selectedOption.minimumAge !== null &&
          (person.age === null || person.age < selectedOption.minimumAge))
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
          participants,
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

  if (confirming) {
    return (
      <main style={{ ...styles.page, ...(isEmbed ? styles.embedPage : {}) }}>
        <header style={styles.header}>
          <div style={styles.logo}>🌊</div>
          <h1 style={styles.title}>Confirmation de réservation</h1>
        </header>
        <section style={styles.panel}>
          <p>Vérification de votre paiement en cours...</p>
        </section>
      </main>
    );
  }

  if (confirmation) {
    return (
      <main style={{ ...styles.page, ...(isEmbed ? styles.embedPage : {}) }}>
        <header style={styles.header}>
          <div style={styles.logo}>🌊</div>
          <h1 style={styles.title}>{confirmation.status === "confirmed" ? "Réservation confirmée" : "Paiement à vérifier"}</h1>
          <p style={styles.subtitle}>
            {confirmation.status === "confirmed"
              ? "Votre paiement a bien été vérifié."
              : "La réservation n’est pas encore confirmée. Réessayez dans quelques instants."}
          </p>
        </header>
        <section style={styles.panel}>
          <h2>{confirmation.activityLabel}</h2>
          <p><strong>Date :</strong> {formatDate(confirmation.date)}</p>
          <p><strong>Lieu :</strong> {confirmation.siteLabel}</p>
          <p><strong>Horaire :</strong> {confirmation.startTime}</p>
          <p><strong>Participants :</strong> {confirmation.participantCount}</p>
          <p><strong>Montant réglé :</strong> {euro(confirmation.totalCents)}</p>
          <p><strong>Référence :</strong> {confirmation.bookingId}</p>
          <button style={styles.payButton} onClick={() => window.location.assign(window.location.pathname)}>
            Retour au calendrier
          </button>
        </section>
        <footer style={styles.footer}>Association plongée – Côte Vermeille – Saison 2027</footer>
      </main>
    );
  }

  if (confirmationError) {
    return (
      <main style={{ ...styles.page, ...(isEmbed ? styles.embedPage : {}) }}>
        <header style={styles.header}>
          <div style={styles.logo}>🌊</div>
          <h1 style={styles.title}>Confirmation du paiement</h1>
        </header>
        <section style={styles.panel}>
          <p style={styles.error}>{confirmationError}</p>
          <button style={styles.payButton} onClick={() => window.location.reload()}>
            Réessayer la confirmation
          </button>
        </section>
      </main>
    );
  }

  return (
    <main style={{ ...styles.page, ...(isEmbed ? styles.embedPage : {}) }}>
      {!isEmbed && (
        <header style={styles.header}>
          <div style={styles.logo}>🌊</div>
          <h1 style={styles.title}>Les Immersions · Côte Vermeille · 2027</h1>
          <p style={styles.subtitle}>
            Découvrez les fonds marins de la Côte Vermeille
          </p>
        </header>
      )}

      <section style={styles.panel}>
        <h2>Choisissez votre sortie</h2>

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

        <label style={styles.label}>Lieu de plongée</label>
        <select
          style={styles.input}
          value={site}
          onChange={(e) => setSite(e.target.value)}
        >
          <option value="racou">Le Racou – Argelès-sur-Mer</option>
          <option value="peyrefite">Plage de Peyrefite – Cerbère</option>
        </select>

        {loading && <p>Chargement des disponibilités...</p>}
        {paymentCancelled && <p style={styles.error}>Le paiement a été annulé. Votre réservation n’a pas été confirmée.</p>}
        {error && <p style={styles.error}>{error}</p>}

        {!loading && (
          <div style={styles.daysGrid}>
          {groupedSlots.map(([date, daySlots]) => (
            <div key={date} style={styles.day}>
              <h3 style={styles.dayTitle}>{formatDate(date)}</h3>

              {daySlots
                .sort((a, b) => a.startTime.localeCompare(b.startTime))
                .map((slot) => (
                  <div key={slot.id} style={styles.slot}>
                    <strong style={styles.time}>
                      {slot.startTime.slice(0, 5)}
                    </strong>

                    <div style={styles.options}>
                      {slot.options
                        .filter((option) => option.enabled)
                        .map((option) => {
                          const available =
                            option.available === null ||
                            option.available > 0;

                          const canBook =
                            slot.enabled &&
                            slot.bookable &&
                            option.bookable &&
                            available;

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
                              <small>
                                {option.available === null
                                  ? "Disponibilité à confirmer"
                                  : `${option.available} place(s) disponible(s)`}
                              </small>
                            </button>
                          );
                        })}
                    </div>
                  </div>
                ))}
            </div>
          ))}
          </div>
        )}
      </section>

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

              <label style={styles.label}>Âge{selectedOption?.minimumAge !== null && selectedOption?.minimumAge !== undefined ? " *" : ""}</label>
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
    maxWidth: 1120,
    margin: "0 auto",
    padding: 20,
    fontFamily: "Arial, sans-serif",
    color: "#17364a",
    background: "#f3f8fa",
    minHeight: "100vh",
  },
  embedPage: {
    maxWidth: "none",
    minHeight: "auto",
    padding: 8,
    background: "transparent",
  },
  header: {
    textAlign: "center",
    padding: "35px 10px",
    background: "#dff3f8",
    borderRadius: 16,
    marginBottom: 24,
  },
  logo: { fontSize: 42 },
  title: { color: "#075675", marginBottom: 8 },
  subtitle: { color: "#477184" },
  panel: {
    background: "white",
    borderRadius: 14,
    padding: 22,
    marginBottom: 22,
    boxShadow: "0 3px 14px rgba(0,0,0,0.06)",
  },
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
  daysGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 340px), 1fr))",
    gap: 16,
    alignItems: "start",
    marginTop: 18,
  },
  day: {
    marginTop: 0,
    padding: 14,
    border: "1px solid #dce9ed",
    borderRadius: 12,
    background: "#fbfdfe",
    minWidth: 0,
  },
  dayTitle: {
    textTransform: "capitalize",
    color: "#075675",
    borderBottom: "1px solid #d8e5eb",
    paddingBottom: 8,
  },
  slot: {
    display: "flex",
    gap: 14,
    alignItems: "flex-start",
    padding: "10px 0",
    borderBottom: "1px solid #edf1f3",
  },
  time: { minWidth: 55, paddingTop: 12, fontSize: 17 },
  options: {
    display: "flex",
    flexWrap: "wrap",
    gap: 9,
    flex: 1,
  },
  option: {
    display: "flex",
    flexDirection: "column",
    gap: 5,
    padding: 12,
    border: "1px solid #9fc7d5",
    borderRadius: 9,
    background: "#f1f9fb",
    color: "#16475c",
    cursor: "pointer",
    textAlign: "left",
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
