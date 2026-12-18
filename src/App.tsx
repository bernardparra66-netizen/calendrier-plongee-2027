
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
  { value: "2027-06", label: "Juin 2027", labelEn: "June 2027" },
  { value: "2027-07", label: "Juillet 2027", labelEn: "July 2027" },
  { value: "2027-08", label: "Août 2027", labelEn: "August 2027" },
  { value: "2027-09", label: "Septembre 2027", labelEn: "September 2027" },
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

function formatDate(date: string, language: "fr" | "en" = "fr") {
  return new Date(`${date}T12:00:00`).toLocaleDateString(language === "en" ? "en-GB" : "fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

function formatDateShort(date: string, language: "fr" | "en" = "fr") {
  return new Date(`${date}T12:00:00`).toLocaleDateString(language === "en" ? "en-GB" : "fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "short",
  });
}

function getDayColors(date: string) {
  const weekday = new Date(`${date}T12:00:00`).getDay();
  if (weekday === 2) return { background: "#fff0f3", border: "#e9b5c3" };
  if (weekday === 4) return { background: "#dceeff", border: "#a9cbea" };
  if (weekday === 5) return { background: "#eee2ff", border: "#cbb0ed" };
  return { background: "#ffffff", border: "#d8e5eb" };
}

function getWeekKey(date: string) {
  const value = new Date(`${date}T12:00:00`);
  const day = (value.getDay() + 6) % 7;
  value.setDate(value.getDate() - day);
  return value.toISOString().slice(0, 10);
}

function formatWeekRange(weekKey: string, language: "fr" | "en" = "fr") {
  const monday = new Date(`${weekKey}T12:00:00`);
  const sunday = new Date(monday);
  sunday.setDate(sunday.getDate() + 6);
  const options: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" };
  return language === "en" ? `${monday.toLocaleDateString("en-GB", options)} – ${sunday.toLocaleDateString("en-GB", options)}` : `Du ${monday.toLocaleDateString("fr-FR", options)} au ${sunday.toLocaleDateString("fr-FR", options)}`;
}

function displayActivityLabel(label: string, language: "fr" | "en") {
  if (language === "fr") return label;
  const translations: Record<string, string> = {
    "Baptême de plongée": "Scuba diving baptism",
    "Randonnée palmée": "Snorkelling trip",
    "Exploration – matériel inclus": "Guided dive – equipment included",
    "Formation": "Training",
    "Plongée technique": "Technical diving",
    "Plongée Technique": "Technical diving",
    "Stage Découverte": "Discovery course",
    "Plongeur encadré 12 m – forfait 2 plongées": "Guided diver to 12 m – 2-dive package",
    "3 plongées après PE12 vers Niveau 1": "3 dives after PE12 towards Level 1",
    "Niveau 1 – forfait 5 plongées": "Level 1 – 5-dive package",
  };
  return translations[label] ?? label;
}

function euro(cents: number) {
  return (cents / 100).toLocaleString("fr-FR", {
    style: "currency",
    currency: "EUR",
  });
}

export default function App() {
  const [language, setLanguage] = useState<"fr" | "en">(() => typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("en") ? "en" : "fr");
  const isEn = language === "en";
  const tr = (fr: string, en: string) => isEn ? en : fr;
  const [site, setSite] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [selectedMonth, setSelectedMonth] = useState("");
  const [selectedActivity, setSelectedActivity] = useState<string | null>(null);
  const [slots, setSlots] = useState<BookingSlot[]>([]);
  const [expandedWeeks, setExpandedWeeks] = useState<string[]>([]);
  const [expandedBaptismWeeks, setExpandedBaptismWeeks] = useState<string[]>([]);
  const [expandedSnorkelingWeeks, setExpandedSnorkelingWeeks] = useState<string[]>([]);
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
    if (!selectedActivity) {
      setSlots([]);
      setLoading(false);
      return;
    }

    let cancelled = false;

    async function loadAvailability() {
      setLoading(true);
      setError("");
      setSelectedSlot(null);
      setSelectedOption(null);

      try {
        const sitesToLoad = selectedActivity === "training" ? ["peyrefite"] : ["racou", "peyrefite"];
        const results = await Promise.all(
          sitesToLoad.flatMap((siteName) => months.map(async (item) => {
            const response = await fetch(
              `/api/booking/availability?month=${item.value}&site=${siteName}`,
              { cache: "no-store" }
            );
            const data = await response.json();
            if (!response.ok) {
              throw new Error(data.error || `Impossible de charger les disponibilités de ${item.label}.`);
            }
            return extractSlots(data);
          }))
        );
        const allSlots = results.flat();

        if (!cancelled) {
          setSlots(allSlots);
          if (!allSlots.length) {
            setError("Aucun créneau trouvé pour la saison de juin à septembre 2027.");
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
  }, [selectedActivity]);

  const datesForMonth = useMemo(() => Array.from(new Set(
    slots.filter((slot) => slot.date.startsWith(selectedMonth) && slot.options.some((option) => option.enabled && option.activity === selectedActivity)).map((slot) => slot.date)
  )).sort(), [slots, selectedMonth, selectedActivity]);

  const sitesForDate = useMemo(() => Array.from(new Set(
    slots.filter((slot) => slot.date === selectedDate && slot.options.some((option) => option.enabled && option.activity === selectedActivity)).map((slot) => slot.site)
  )), [slots, selectedDate, selectedActivity]);

  const visibleSlots = useMemo(
    () => slots.filter((slot) => slot.date === selectedDate && slot.site === site),
    [slots, selectedDate, site]
  );

  const groupedWeeks = useMemo(() => {
    const groups: Record<string, BookingSlot[]> = {};

    for (const slot of visibleSlots) {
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
  }, [visibleSlots]);

  useEffect(() => {
    setExpandedWeeks(groupedWeeks.map(([weekKey]) => weekKey));
  }, [site, groupedWeeks]);

  function chooseActivity(activity: string) {
    setSelectedActivity(activity);
    setSite(activity === "training" ? "peyrefite" : "");
    setSelectedDate("");
    setSlots([]);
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
        person.age === null || person.age < 7 || person.age > 17 ||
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
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
        <button
          type="button"
          onClick={() => setLanguage(language === "fr" ? "en" : "fr")}
          aria-label={language === "fr" ? "Translate into English" : "Traduire en français"}
          title={language === "fr" ? "Translate into English" : "Traduire en français"}
          style={{ padding: 4, border: 0, background: "transparent", cursor: "pointer", lineHeight: 0 }}
        >
          {language === "fr" ? (
            <svg width="28" height="19" viewBox="0 0 60 30" role="img" aria-label="Drapeau du Royaume-Uni" style={{ borderRadius: 2, boxShadow: "0 0 1px #567" }}>
              <rect width="60" height="30" fill="#012169" />
              <path d="M0 0 L60 30 M60 0 L0 30" stroke="#FFFFFF" strokeWidth="6" />
              <path d="M0 0 L60 30 M60 0 L0 30" stroke="#C8102E" strokeWidth="2.5" />
              <path d="M30 0 V30 M0 15 H60" stroke="#FFFFFF" strokeWidth="10" />
              <path d="M30 0 V30 M0 15 H60" stroke="#C8102E" strokeWidth="5" />
            </svg>
          ) : (
            <svg width="28" height="19" viewBox="0 0 60 30" role="img" aria-label="Drapeau français" style={{ borderRadius: 2, boxShadow: "0 0 1px #567" }}>
              <rect width="20" height="30" fill="#002395" />
              <rect x="20" width="20" height="30" fill="#FFFFFF" />
              <rect x="40" width="20" height="30" fill="#ED2939" />
            </svg>
          )}
        </button>
      </div>
      <header style={styles.header}>
        <img
          src="https://image.jimcdn.com/app/cms/image/transf/dimension%3D1040x10000%3Aformat%3Djpg/path/sff20fd8675eb3704/image/ia2b76c50418a8710/version/1668079663/image.jpg"
          alt="Bandeau du site Plongez avec Bernard Parra"
          style={styles.bannerImage}
        />
      </header>

      <section style={styles.panel}>
        <h2>{tr("1. Choisissez votre activité", "1. Choose your activity")}</h2>

        {!selectedActivity ? (
          <div style={styles.activityGrid}>
            {[
              { id: "baptism", label: tr("Baptême de plongée", "Scuba diving baptism"), detail: tr("Dès 8 ans · À partir de 99 €", "From age 8 · From €99") },
              { id: "snorkeling", label: tr("Randonnée palmée", "Snorkelling trip"), detail: tr("Dès 7 ans · À partir de 49 €", "From age 7 · From €49") },
              { id: "exploration", label: tr("Exploration", "Guided dive"), detail: tr("À partir de 69 € · Peyrefite", "From €69 · Peyrefite") },
              { id: "training", label: tr("Formation", "Training"), detail: tr("À partir de 79 € · Peyrefite", "From €79 · Peyrefite") },
            ].map((activity) => (
              <button
                key={activity.id}
                type="button"
                onClick={() => chooseActivity(activity.id)}
                style={styles.activityChoice}
              >
                {activity.id === "snorkeling" && <img src="data:image/webp;base64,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" alt={tr("Randonnée palmée en Méditerranée", "Snorkelling in the Mediterranean")} style={{ width: "100%", height: 110, objectFit: "cover", borderRadius: 8 }} />}
                <strong>{activity.label}</strong>
                <small>{activity.detail}</small>
              </button>
            ))}
          </div>
        ) : (
          <>
            <div style={styles.selectedActivity}>
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <strong>{tr("Activité choisie :", "Selected activity:")}</strong>{" "}
                <span>{({ baptism: tr("Baptême de plongée", "Scuba diving baptism"), snorkeling: tr("Randonnée palmée", "Snorkelling trip"), exploration: tr("Exploration", "Guided dive"), training: tr("Formation", "Training") } as Record<string, string>)[selectedActivity]}</span>
                {selectedActivity === "exploration" || selectedActivity === "training" ? (
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) 150px", gap: 10, flex: "1 1 100%", width: "100%", maxWidth: 1100 }}>
                    <div style={{ padding: "13px 16px", minHeight: 76, display: "flex", flexDirection: "column", justifyContent: "center", border: "1px solid #b8ccd5", borderRadius: 8, background: "white", color: "#477184", textAlign: "center" }}>
                      <strong style={{ display: "block", color: "#075675" }}>{tr("Plage de Peyrefite – Cerbère", "Peyrefite Beach – Cerbère")}</strong>
                      {tr("Jeudi et vendredi", "Thursday and Friday")}
                    </div>
                    <div style={{ padding: "13px 16px", minHeight: 76, display: "flex", flexDirection: "column", justifyContent: "center", border: selectedActivity === "exploration" ? "1px solid #e8a9ba" : "1px solid #d8e5eb", borderRadius: 8, background: selectedActivity === "exploration" ? "#f9d6df" : "#f7fafb", color: selectedActivity === "exploration" ? "#477184" : "#8a9ba2", textAlign: "center" }}>
                      <strong style={{ display: "block", color: selectedActivity === "exploration" ? "#075675" : "inherit" }}>{tr("Plage du Racou – Argelès-sur-Mer", "Le Racou Beach – Argelès-sur-Mer")}</strong>
                      {selectedActivity === "exploration" ? tr("Mardi", "Tuesday") : tr("Non disponible", "Not available")}
                    </div>
                    <button type="button" onClick={() => chooseActivity("")} style={{ ...styles.changeActivity, minHeight: 76, alignSelf: "stretch", padding: "5px 4px", fontSize: 16, fontWeight: 700, lineHeight: 1.2 }}><span>{tr("Changer", "Change")}<br />{tr("d’activité", "activity")}</span></button>
                  </div>
                ) : (
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) 150px", gap: 10, flex: "1 1 100%", width: "100%", maxWidth: 1100 }}>
                    <div style={{ padding: "13px 16px", minHeight: 76, display: "flex", flexDirection: "column", justifyContent: "center", border: "1px solid #e8a9ba", borderRadius: 8, background: "#f9d6df", color: "#477184", textAlign: "center" }}>
                      <strong style={{ display: "block", color: "#075675" }}>{tr("Plage du Racou – Argelès-sur-Mer", "Le Racou Beach – Argelès-sur-Mer")}</strong>
                      {tr("Mardi", "Tuesday")}
                    </div>
                    <div style={{ padding: "13px 16px", minHeight: 76, display: "flex", flexDirection: "column", justifyContent: "center", border: "1px solid #9fc7d5", borderRadius: 8, background: "white", color: "#477184", textAlign: "center" }}>
                      <strong style={{ display: "block", color: "#075675" }}>{tr("Plage de Peyrefite – Cerbère", "Peyrefite Beach – Cerbère")}</strong>
                      {tr("Jeudi et vendredi", "Thursday and Friday")}
                    </div>
                    <button type="button" onClick={() => chooseActivity("")} style={{ ...styles.changeActivity, minHeight: 76, alignSelf: "stretch", padding: "5px 4px", fontSize: 16, fontWeight: 700, lineHeight: 1.2 }}><span>{tr("Changer", "Change")}<br />{tr("d’activité", "activity")}</span></button>
                  </div>
                )}
              </div>
            </div>

        <h3 id="date-selection" style={styles.stepTitle}>{tr("2. Choisissez une date", "2. Choose a date")}</h3>
        {loading && <p>{tr("Chargement des dates disponibles...", "Loading available dates...")}</p>}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8, margin: "16px 0" }}>
          {months.map((month) => {
            const active = selectedMonth === month.value;
            return <button key={month.value} type="button" aria-pressed={active} onClick={() => { setSelectedMonth(month.value); setSelectedDate(""); setSite(selectedActivity === "training" ? "peyrefite" : ""); setSelectedSlot(null); setSelectedOption(null); }} style={{ padding: "10px 8px", borderRadius: 8, border: active ? "2px solid #087da5" : "1px solid #b8ccd5", background: active ? "#dff4fa" : "white", color: "#16475c", fontWeight: active ? 700 : 500, cursor: "pointer" }}>{isEn ? month.labelEn : month.label}</button>;
          })}
        </div>
        {selectedMonth && <>
          <p style={{ ...styles.label, marginTop: 14, textAlign: "center" }}>{tr("Sélectionnez une date :", "Select a date:")}</p>
          {datesForMonth.length > 0 ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", justifyItems: "center", gap: 8, marginTop: 8 }}>
              {datesForMonth.map((date) => {
                const active = selectedDate === date;
                const dayColors = getDayColors(date);
                const dayBackground = dayColors.background;
                const dayBorder = dayColors.border;
                return <button key={date} type="button" aria-pressed={active} onClick={() => { setSelectedDate(date); setSite(selectedActivity === "training" ? "peyrefite" : (slots.find((slot) => slot.date === date && slot.options.some((option) => option.enabled && option.activity === selectedActivity))?.site ?? "")); setSelectedSlot(null); setSelectedOption(null); }} style={{ padding: "11px 10px", borderRadius: 8, border: active ? "2px solid #087da5" : `1px solid ${dayBorder}`, background: dayBackground, color: "#16475c", fontWeight: active ? 700 : 500, cursor: "pointer", textAlign: "center", width: "100%", textTransform: "capitalize" }}>{formatDateShort(date, language)}</button>;
              })}
            </div>
          ) : !loading && <p style={{ color: "#477184" }}>{tr("Aucune date disponible pour cette activité ce mois-ci.", "No dates available for this activity this month.")}</p>}
        </>}

        {selectedDate && site && <>
        <h3 style={styles.stepTitle}>{tr("4. Choisissez un horaire", "4. Choose a time")}</h3>



        {!loading && selectedActivity && !visibleSlots.some((slot) =>
          slot.options.some((option) => option.enabled && option.activity === selectedActivity)
        ) && (
          <p>{tr("Aucune date ne propose cette activité pour la saison et le lieu sélectionnés.", "No dates are available for this activity in the selected month and location.")}</p>
        )}

        {!loading && (
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12, alignItems: "start" }}>
          {groupedWeeks.map(([weekKey, weekSlots], weekIndex) => {
            const activityWeekSlots = weekSlots.filter((slot) =>
              slot.options.some((option) => option.enabled && option.activity === selectedActivity)
            );
            if (!activityWeekSlots.length) return null;
            const isExpanded = expandedWeeks.includes(weekKey);
            const days: Record<string, BookingSlot[]> = {};

            for (const slot of activityWeekSlots) {
              if (!days[slot.date]) days[slot.date] = [];
              days[slot.date].push(slot);
            }

            return (
              <div key={weekKey}>
                {true && (
                  <>
                    {Object.entries(days)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([date, daySlots]) => (
                      <div key={date} style={{ ...styles.day, background: getDayColors(date).background, border: `1px solid ${getDayColors(date).border}`, borderRadius: 10, padding: "12px 14px" }}>
                        <h3 style={styles.dayTitle}>{formatDate(date, language)}</h3>

                        {([tr("Matin", "Morning"), tr("Après-midi", "Afternoon")] as const).map((period) => {
                          const periodSlots = daySlots
                            .filter((slot) => slot.options.some((option) => option.enabled && option.activity === selectedActivity))
                            .filter((slot) => selectedActivity !== "baptism" || slot.startTime.slice(0, 5) !== "12:00")
                            .filter((slot) =>
                              period === tr("Matin", "Morning")
                                ? slot.startTime < "12:30"
                                : slot.startTime >= "12:30"
                            )
                            .sort((a, b) => a.startTime.localeCompare(b.startTime));

                          if (!periodSlots.length) return null;

                          return (
                            <div key={period} style={styles.period}>
                              {period !== tr("Matin", "Morning") && (
                                <h4 style={styles.periodTitle}>{period}</h4>
                              )}
                              <div style={{ ...styles.timeGrid, gridTemplateColumns: `repeat(${periodSlots.length}, minmax(90px, 1fr))`, overflowX: "auto" }}>
                                {periodSlots.map((slot) => (
                                  <div key={slot.id} style={selectedActivity === "baptism" ? { minWidth: 0 } : styles.timeCard}>
                                    {selectedActivity !== "baptism" && (
                                      <strong style={styles.timeCardTitle}>
                                        {slot.startTime.slice(0, 5)}
                                      </strong>
                                    )}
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
                                                    ...(selectedActivity === "baptism"
                                                      ? { flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 1, padding: "5px 4px", textAlign: "center" as const }
                                                      : {}),
                                                    ...(selectedOption?.id === option.id &&
                                                    selectedSlot?.id === slot.id
                                                      ? styles.optionSelected
                                                      : {}),
                                                    ...(!canBook ? styles.disabled : {}),
                                                  }}
                                                >
                                                  {selectedActivity === "baptism" ? (
                                                    <>
                                                      <strong style={{ fontSize: 18 }}>{slot.startTime.slice(0, 5)}</strong>
                                                      <span>{tr("Choisir ce créneau", "Select this time slot")}</span>
                                                    </>
                                                  ) : (
                                                    <>
                                                      <span>{displayActivityLabel(option.activityLabel, language)}</span>
                                                      <strong>{euro(option.priceCents)}</strong>
                                                    </>
                                                  )}
                                                  <small style={{ width: "100%", fontSize: 11, opacity: 0.8 }}>
                                                    {option.available === null
                                                      ? "Disponibilité à confirmer"
                                                      : `${option.available} ${tr("places disponibles", "places available")}`}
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
                                                <span>{tr("Formation", "Training")}</span>
                                                <strong>{tr("À partir de 79 €", "From €79")}</strong>
                                                <small style={{ width: "100%", fontSize: 11, opacity: 0.8 }}>
                                                  {tr("Choisir un programme", "Choose a course")}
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
                  </>
                )}
              </div>
            );
          })}
          </div>
        )}
        </>}
          </>
        )}
      </section>

      {selectedSlot && !selectedOption &&
        selectedSlot.options.some((option) => option.enabled && option.activity === "training") && (
          <section style={styles.panel}>
            <h2>{tr("Choisir votre formation", "Choose your training course")}</h2>
            <p>
              <strong>{tr("Date :", "Date:")}</strong> {formatDate(selectedSlot.date, language)} ·
              <strong> {tr("Heure :", "Time:")}</strong> {selectedSlot.startTime.slice(0, 5)}
            </p>
            <p>{tr("Sélectionnez le programme souhaité :", "Select your preferred course:")}</p>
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
                    <span>{displayActivityLabel(option.activityLabel, language)}</span>
                    <strong>{euro(option.priceCents)}</strong>
                    <small style={{ width: "100%", fontSize: 11, opacity: 0.8 }}>
                      {option.available === null
                        ? tr("Disponibilité à confirmer", "Availability to be confirmed")
                        : `${option.available} ${tr("places disponibles", "places available")}`}
                    </small>
                  </button>
                );
              })}
          </section>
        )}

      {selectedSlot && selectedOption && (
        <section style={styles.panel}>
          <h2>{tr("Votre réservation", "Your booking")}</h2>

          <div style={styles.bookingSummary}>
            <div>
              <strong>Date :</strong>
              <div>{formatDate(selectedSlot.date)}</div>
            </div>
            <div>
              <strong>Heure :</strong>
              <div>{selectedSlot.startTime.slice(0, 5)}</div>
            </div>
            <div>
              <strong>{tr("Lieu :", "Location:")}</strong>
              <div>{selectedSlot.siteLabel}</div>
            </div>
            <div>
              <strong>{tr("Activité :", "Activity:")}</strong>
              <div>{selectedOption.activityLabel}</div>
            </div>
            <div>
              <strong>{tr("Tarif par personne :", "Price per person:")}</strong>
              <div>{euro(selectedOption.priceCents)}</div>
            </div>
            {selectedActivity !== "baptism" && (
              <div>
                <label style={styles.label}>{tr("Nombre de participants", "Number of participants")}</label>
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
              </div>
            )}
          </div>

          {participants.map((person, index) => (
            <div key={index} style={styles.person}>
              <h3>{tr("Participant", "Participant")} {index + 1}</h3>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
                <div>
                  <label style={styles.label}>{tr("Prénom *", "First name *")}</label>
                  <input style={styles.input} value={person.firstName} onChange={(e) => updateParticipant(index, "firstName", e.target.value)} />
                </div>
                <div>
                  <label style={styles.label}>{tr("Nom *", "Last name *")}</label>
                  <input style={styles.input} value={person.lastName} onChange={(e) => updateParticipant(index, "lastName", e.target.value)} />
                </div>
                <div>
                  <label style={styles.label}>{tr("Téléphone *", "Phone *")}</label>
                  <input style={styles.input} type="tel" value={person.phone} onChange={(e) => updateParticipant(index, "phone", e.target.value)} />
                </div>
                <div>
                  <label style={styles.label}>{tr("Adresse e-mail *", "Email address *")}</label>
                  <input style={styles.input} type="email" value={person.email} onChange={(e) => updateParticipant(index, "email", e.target.value)} />
                </div>
                <div style={{ gridColumn: "1 / -1", display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 12 }}>
                <div>
                  <label style={styles.label}>{tr("Taille de combinaison *", "Wetsuit size *")}</label>
                  <select style={styles.input} value={person.clothingSize} onChange={(e) => updateParticipant(index, "clothingSize", e.target.value)}>
                    <option value="">{tr("Choisir une taille", "Choose a size")}</option>
                    {["XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL"].map((size) => (
                      <option key={size} value={size}>{size}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={styles.label}>{tr("Pointure des palmes *", "Fin size *")}</label>
                  <select style={styles.input} value={person.finSize} onChange={(e) => updateParticipant(index, "finSize", e.target.value)}>
                    <option value="">{tr("Choisir une pointure", "Choose a size")}</option>
                    {Array.from({ length: 17 }, (_, i) => i + 32).map((size) => (
                      <option key={size} value={String(size)}>{size}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={styles.label}>{tr("Âge du mineur *", "Minor's age *")}</label>
                  <select style={styles.input} value={person.age ?? ""} onChange={(e) => updateParticipant(index, "age", e.target.value)}>
                    <option value="">{tr("Choisir l'âge", "Choose age")}</option>
                    {Array.from({ length: 11 }, (_, i) => i + 7).map((age) => (
                      <option key={age} value={age}>{age} {tr("ans", "years")}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={styles.label}>{tr("Code promo", "Promo code")}</label>
                  <input
                    style={{ ...styles.input, height: 44 }}
                    type="text"
                    placeholder={tr("Exemple : ete2027", "For example: ete2027")}
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value)}
                  />
                </div>
                </div>
                {(selectedActivity === "exploration" || selectedActivity === "training") && (
                  <div>
                    <label style={styles.label}>{tr("Votre niveau de plongée *", "Your diving level *")}</label>
                    <select style={styles.input} value={person.divingLevel} onChange={(e) => {
                      updateParticipant(index, "divingLevel", e.target.value);
                      if (e.target.value !== "Autre niveau") updateParticipant(index, "otherDivingLevel", "");
                    }}>
                      <option value="">{tr("Choisissez votre niveau", "Choose your level")}</option>
                      <option value="PE12">PE12</option>
                      <option value="Niveau 1">{tr("Niveau 1", "Level 1")}</option>
                      <option value="Niveau 2">{tr("Niveau 2", "Level 2")}</option>
                      <option value="Niveau 3">{tr("Niveau 3", "Level 3")}</option>
                      <option value="Open Water">Open Water</option>
                      <option value="Advanced">Advanced</option>
                      <option value="Autre niveau">{tr("Autre niveau", "Other level")}</option>
                    </select>
                  </div>
                )}
                {person.divingLevel === "Autre niveau" && (
                  <div>
                    <label style={styles.label}>{tr("Précisez votre niveau", "Please specify your level")}</label>
                    <input style={styles.input} placeholder={tr("Précisez votre niveau", "Please specify your level")} maxLength={80} value={person.otherDivingLevel} onChange={(e) => updateParticipant(index, "otherDivingLevel", e.target.value)} />
                  </div>
                )}
              </div>
            </div>
          ))}

          <h3 style={styles.total}>
            Total : {euro(
              (promoCode.trim().toLowerCase() === "ete2027" &&
              selectedOption.campingPriceCents !== null
                ? selectedOption.campingPriceCents
                : selectedOption.priceCents) * participants.length
            )}
          </h3>

          <p style={styles.small}>
            {tr("Une confirmation par e-mail vous sera envoyée.", "A confirmation email will be sent to you.")}
          </p>

          <button
            style={styles.payButton}
            disabled={sending}
            onClick={checkout}
          >
            {sending ? tr("Préparation du paiement...", "Preparing payment...") : tr("Réserver et payer en ligne", "Book and pay online")}
          </button>

          <p style={styles.small}>
            {tr("Votre réservation sera finalisée après validation du paiement.", "Your booking will be confirmed once payment has been completed.")}
          </p>
        </section>
      )}

      <footer style={styles.footer}>
        {tr("KLIMA'quatique - Ecole de plongée - été 2027", "Diving Association – Côte Vermeille – 2027 Season")}
      </footer>
    </main>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    maxWidth: 980,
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
    borderRadius: 14,
    marginBottom: 24,
    overflow: "hidden",
  },
  bannerImage: {
    display: "block",
    width: "100%",
    height: "auto",
    borderRadius: 14,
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
    gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
    gap: 12,
    marginTop: 18,
  },
  bookingSummary: {
    display: "grid",
    gridTemplateColumns: "repeat(5, minmax(0, 1fr))",
    alignItems: "center",
    justifyItems: "center",
    textAlign: "center",
    gap: 10,
    margin: "16px 0 22px",
    padding: 12,
    background: "#f3f8fa",
    borderRadius: 10,
    fontSize: 16,
  },
  activityChoice: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 86,
    padding: 16,
    border: "1px solid #9fc7d5",
    borderRadius: 10,
    background: "#f1f9fb",
    color: "#16475c",
    cursor: "pointer",
    textAlign: "center",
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
  reserveInline: {
    border: 0,
    borderRadius: 7,
    padding: "7px 12px",
    background: "#087da5",
    color: "white",
    fontWeight: 700,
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
    fontWeight: 700,
    textAlign: "center",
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
    fontSize: 18,
    fontWeight: 700,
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
