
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

function formatDate(date: string, language: "fr" | "en" = "fr") {
  return new Date(`${date}T12:00:00`).toLocaleDateString(language === "en" ? "en-GB" : "fr-FR", {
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
        const sitesToLoad = selectedActivity === "exploration" || selectedActivity === "training" ? ["peyrefite"] : ["racou", "peyrefite"];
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
    setSite(activity === "exploration" || activity === "training" ? "peyrefite" : "");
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
        <label style={{ fontSize: 13, color: "#477184" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, marginRight: 8 }}>
            <svg width="20" height="14" viewBox="0 0 20 14" role="img" aria-label="Drapeau français" style={{ borderRadius: 2, boxShadow: "0 0 1px #567" }}>
              <rect width="6.67" height="14" fill="#0055A4" /><rect x="6.67" width="6.66" height="14" fill="#FFFFFF" /><rect x="13.33" width="6.67" height="14" fill="#EF4135" />
            </svg>
            <svg width="20" height="14" viewBox="0 0 60 30" role="img" aria-label="Drapeau britannique" style={{ borderRadius: 2, boxShadow: "0 0 1px #567" }}>
              <rect width="60" height="30" fill="#012169" />
              <path d="M0 0L60 30M60 0L0 30" stroke="#FFFFFF" strokeWidth="6" />
              <path d="M0 0L60 30M60 0L0 30" stroke="#C8102E" strokeWidth="2.5" />
              <path d="M30 0V30M0 15H60" stroke="#FFFFFF" strokeWidth="10" />
              <path d="M30 0V30M0 15H60" stroke="#C8102E" strokeWidth="5.5" />
            </svg>
            <span>Language / Langue</span>
          </span>
          <select aria-label="Language / Langue" value={language} onChange={(e) => setLanguage(e.target.value as "fr" | "en")} style={{ padding: "6px 9px", borderRadius: 7, border: "1px solid #b8ccd5", background: "white", color: "#17364a" }}>
            <option value="fr">Français</option><option value="en">English</option>
          </select>
        </label>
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
              { id: "exploration", label: tr("Exploration – matériel inclus", "Guided dive – equipment included"), detail: tr("À partir de 69 € · Peyrefite", "From €69 · Peyrefite") },
              { id: "training", label: tr("Formation", "Training"), detail: tr("À partir de 79 € · Peyrefite", "From €79 · Peyrefite") },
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
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <strong>{tr("Activité choisie :", "Selected activity:")}</strong>{" "}
                <span>{({ baptism: tr("Baptême de plongée", "Scuba diving baptism"), snorkeling: tr("Randonnée palmée", "Snorkelling trip"), exploration: tr("Exploration – matériel inclus", "Guided dive – equipment included"), training: tr("Formation", "Training") } as Record<string, string>)[selectedActivity]}</span>
                {selectedActivity === "exploration" || selectedActivity === "training" ? (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, flex: "1 1 100%", maxWidth: 520 }}>
                    <div style={{ padding: "9px 12px", border: "1px solid #b8ccd5", borderRadius: 8, background: "white", color: "#477184", textAlign: "center" }}>
                      <strong style={{ display: "block", color: "#075675" }}>{tr("Peyrefite", "Peyrefite")}</strong>
                      {tr("Jeudi et vendredi", "Thursday and Friday")}
                    </div>
                    <div style={{ padding: "9px 12px", border: "1px solid #d8e5eb", borderRadius: 8, background: "#f7fafb", color: "#8a9ba2", textAlign: "center" }}>
                      <strong style={{ display: "block" }}>{tr("Le Racou", "Le Racou")}</strong>
                      {tr("Non disponible", "Not available")}
                    </div>
                  </div>
                ) : (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, flex: "1 1 100%", maxWidth: 520 }}>
                    <div style={{ padding: "9px 12px", border: "1px solid #9fc7d5", borderRadius: 8, background: "white", color: "#477184", textAlign: "center" }}>
                      <strong style={{ display: "block", color: "#075675" }}>{tr("Le Racou", "Le Racou")}</strong>
                      {tr("Mardi", "Tuesday")}
                    </div>
                    <div style={{ padding: "9px 12px", border: "1px solid #9fc7d5", borderRadius: 8, background: "white", color: "#477184", textAlign: "center" }}>
                      <strong style={{ display: "block", color: "#075675" }}>{tr("Peyrefite", "Peyrefite")}</strong>
                      {tr("Jeudi et vendredi", "Thursday and Friday")}
                    </div>
                  </div>
                )}
                <button type="button" onClick={() => document.getElementById("date-selection")?.scrollIntoView({ behavior: "smooth", block: "start" })} style={styles.reserveInline}>{tr("Réserver", "Book")}</button>
              </div>
              <button type="button" onClick={() => chooseActivity("")} style={styles.changeActivity}>{tr("Changer", "Change")}</button>
            </div>

        <h3 id="date-selection" style={styles.stepTitle}>{tr("2. Choisissez une date", "2. Choose a date")}</h3>
        {loading && <p>{tr("Chargement des dates disponibles...", "Loading available dates...")}</p>}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8, margin: "16px 0" }}>
          {months.map((month) => {
            const active = selectedMonth === month.value;
            return <button key={month.value} type="button" aria-pressed={active} onClick={() => { setSelectedMonth(month.value); setSelectedDate(""); setSite(selectedActivity === "exploration" || selectedActivity === "training" ? "peyrefite" : ""); setSelectedSlot(null); setSelectedOption(null); }} style={{ padding: "10px 8px", borderRadius: 8, border: active ? "2px solid #087da5" : "1px solid #b8ccd5", background: active ? "#dff4fa" : "white", color: "#16475c", fontWeight: active ? 700 : 500, cursor: "pointer" }}>{month.label}</button>;
          })}
        </div>
        {selectedMonth && <>
          <p style={{ ...styles.label, marginTop: 14 }}>{tr("Sélectionnez une date :", "Select a date:")}</p>
          {datesForMonth.length > 0 ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 8, marginTop: 8 }}>
              {datesForMonth.map((date) => {
                const active = selectedDate === date;
                return <button key={date} type="button" aria-pressed={active} onClick={() => { setSelectedDate(date); setSite(selectedActivity === "exploration" || selectedActivity === "training" ? "peyrefite" : ""); setSelectedSlot(null); setSelectedOption(null); }} style={{ padding: "11px 10px", borderRadius: 8, border: active ? "2px solid #087da5" : "1px solid #b8ccd5", background: active ? "#dff4fa" : "white", color: "#16475c", fontWeight: active ? 700 : 500, cursor: "pointer", textAlign: "left", textTransform: "capitalize" }}>{formatDate(date, language)}</button>;
              })}
            </div>
          ) : !loading && <p style={{ color: "#477184" }}>{tr("Aucune date disponible pour cette activité ce mois-ci.", "No dates available for this activity this month.")}</p>}
        </>}

        {selectedDate && <>
        <h3 style={styles.stepTitle}>{tr("3. Choisissez un lieu", "3. Choose a dive site")}</h3>
        <label style={styles.label}>{selectedActivity === "exploration" || selectedActivity === "training" ? tr("Lieu de plongée (Peyrefite uniquement)", "Dive site (Peyrefite only)") : tr("Lieu de plongée", "Dive site")}</label>
        <select style={styles.input} value={site} onChange={(e) => { setSite(e.target.value); setSelectedSlot(null); setSelectedOption(null); }} disabled={selectedActivity === "exploration" || selectedActivity === "training"}>
          <option value="">{tr("Sélectionnez un lieu", "Choose a dive site")}</option>
          {sitesForDate.map((siteName) => <option key={siteName} value={siteName}>{siteName === "racou" ? tr("Le Racou – Argelès-sur-Mer", "Le Racou – Argelès-sur-Mer") : tr("Plage de Peyrefite – Cerbère", "Peyrefite Beach – Cerbère")}</option>)}
        </select>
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
              <div key={weekKey} style={styles.week}>
                <div style={{ display: "flex", alignItems: "stretch", gap: 8, padding: 8, background: "#edf7fa" }}>
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() =>
                      setExpandedWeeks((current) =>
                        isExpanded
                          ? current.filter((key) => key !== weekKey)
                          : [...current, weekKey]
                      )
                    }
                    style={{ ...styles.weekToggle, flex: 1, width: "auto", padding: 8 }}
                  >
                    <span>
                      <strong>{tr("Semaine", "Week")} {weekIndex + 1}</strong>
                      <small style={styles.weekRange}>
                        {formatWeekRange(weekKey, language)}
                      </small>
                    </span>
                    <strong>{isExpanded ? "−" : "+"}</strong>
                  </button>
                  {selectedActivity === "baptism" && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedBaptismWeeks((current) =>
                          current.includes(weekKey)
                            ? current.filter((key) => key !== weekKey)
                            : [...current, weekKey]
                        )
                      }
                      style={{
                        ...styles.option,
                        flex: 1,
                        alignSelf: "center",
                        minHeight: 54,
                        justifyContent: "center",
                        fontSize: 14,
                      }}
                    >
                      <strong>{tr("Baptême de plongée – 99 €", "Scuba diving baptism – €99")}</strong>
                      <span>{expandedBaptismWeeks.includes(weekKey)
                        ? tr("Masquer les horaires", "Hide time slots")
                        : tr("Choisir un jour et un horaire", "Choose a day and time")}</span>
                    </button>
                  )}
                  {selectedActivity === "snorkeling" && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSnorkelingWeeks((current) =>
                          current.includes(weekKey)
                            ? current.filter((key) => key !== weekKey)
                            : [...current, weekKey]
                        )
                      }
                      style={{
                        ...styles.option,
                        flex: 1,
                        alignSelf: "center",
                        minHeight: 54,
                        justifyContent: "center",
                        fontSize: 14,
                      }}
                    >
                      <strong>{tr("Randonnée palmée – 49 €", "Snorkelling trip – €49")}</strong>
                      <span>{expandedSnorkelingWeeks.includes(weekKey)
                        ? tr("Masquer les horaires", "Hide time slots")
                        : tr("Choisir un jour et un horaire", "Choose a day and time")}</span>
                    </button>
                  )}
                </div>

                {isExpanded && (
                  <>
                    {(selectedActivity !== "baptism" || expandedBaptismWeeks.includes(weekKey)) &&
                      (selectedActivity !== "snorkeling" || expandedSnorkelingWeeks.includes(weekKey)) &&
                      Object.entries(days)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([date, daySlots]) => (
                      <div key={date} style={styles.day}>
                        <h3 style={styles.dayTitle}>{formatDate(date, language)}</h3>

                        {([tr("Matin", "Morning"), tr("Après-midi", "Afternoon")] as const).map((period) => {
                          const periodSlots = daySlots
                            .filter((slot) => slot.options.some((option) => option.enabled && option.activity === selectedActivity))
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
                                                      <strong>{slot.startTime.slice(0, 5)}</strong>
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
                                                      : `${option.available} ${tr("place(s) disponible(s)", "place(s) available")}`}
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
                        : `${option.available} ${tr("place(s) disponible(s)", "place(s) available")}`}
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
                  <input style={styles.input} type="number" value={person.finSize} onChange={(e) => updateParticipant(index, "finSize", e.target.value)} />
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
                </div>
                  <div>
                    <label style={styles.label}>{tr("Code promo (tarif camping)", "Promo code (camping rate)")}</label>
                    <input
                      style={styles.input}
                      type="text"
                      placeholder={tr("Exemple : ete2027", "For example: ete2027")}
                      value={promoCode}
                      onChange={(e) => setPromoCode(e.target.value)}
                    />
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
        {tr("Association plongée – Côte Vermeille – Saison 2027", "Diving Association – Côte Vermeille – 2027 Season")}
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
    gridTemplateColumns: "repeat(6, minmax(0, 1fr))",
    alignItems: "center",
    gap: 10,
    margin: "16px 0 22px",
    padding: 12,
    background: "#f3f8fa",
    borderRadius: 10,
    fontSize: 13,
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
