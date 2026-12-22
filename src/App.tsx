
import { useEffect, useMemo, useState } from "react";

type Participant = {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  camping: string;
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
  { value: "2027-05", label: "Mai 2027", labelEn: "May 2027" },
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
  camping: "",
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
  if (weekday === 4) return { background: "#d9f2df", border: "#82c995" };
  if (weekday === 5) return { background: "#9fc9f2", border: "#5b9bd5" };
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
  const [selectedActivity, setSelectedActivity] = useState<string | null>(null);
  const isTrainingSelection = selectedActivity === "training" || selectedActivity === "discovery" || selectedActivity === "exploration-training";
  const optionMatchesActivity = (option: BookingOption) =>
    selectedActivity === "discovery"
      ? option.activity === "training" && option.trainingProgram === "decouverte"
      : selectedActivity === "exploration-training"
        ? option.activity === "exploration" || option.activity === "training"
        : option.activity === selectedActivity;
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
  const [baptismAssignments, setBaptismAssignments] = useState<Array<{ slot: BookingSlot; option: BookingOption }>>([]);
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
        const sitesToLoad = ["racou", "peyrefite"];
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
            setError("Aucun créneau trouvé pour la période de mai à septembre 2027.");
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

  const datesForMonth = useMemo(() => {
    const today = new Date();
    const todayKey = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")].join("-");
    return Array.from(new Set(
      slots.filter((slot) => {
        const weekday = new Date(slot.date + "T12:00:00").getDay();
        return slot.date >= "2027-05-04" && slot.date <= "2027-09-30" && slot.date >= todayKey &&
          (weekday === 2 || weekday === 4 || weekday === 5) &&
          slot.options.some((option) => option.enabled && optionMatchesActivity(option));
      }).map((slot) => slot.date)
    )).sort();
  }, [slots, selectedActivity]);

  const sitesForDate = useMemo(() => Array.from(new Set(
    slots.filter((slot) => slot.date === selectedDate && slot.options.some((option) => option.enabled && optionMatchesActivity(option))).map((slot) => slot.site)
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
    setSite("");
    setSelectedDate("");
    setSlots([]);
    setSelectedSlot(null);
    setSelectedOption(null);
    setBaptismAssignments([]);
    setParticipants([emptyParticipant()]);
    setError("");
  }

  function chooseOption(slot: BookingSlot, option: BookingOption) {
    setSelectedSlot(slot);
    setSelectedOption(option);
    setParticipants([emptyParticipant()]);
    setBaptismAssignments(
      selectedActivity === "baptism" ? [{ slot, option }] : []
    );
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
  const nextBaptismAssignment = useMemo(() => {
    if (selectedActivity !== "baptism" || !baptismAssignments.length) return null;
    const last = baptismAssignments[baptismAssignments.length - 1]!;
    const [lastHour, lastMinute] = last.slot.startTime.split(":").map(Number);
    const earliestStart = lastHour * 60 + lastMinute + last.option.durationMinutes;
    return slots
      .filter((slot) => slot.date === last.slot.date && slot.site === last.slot.site)
      .sort((a, b) => a.startTime.localeCompare(b.startTime))
      .map((slot) => ({
        slot,
        option: slot.options.find((item) => item.activity === "baptism" && item.enabled && item.bookable && (item.available ?? 0) > 0) ?? null,
      }))
      .find(({ slot, option }) => {
        const [hour, minute] = slot.startTime.split(":").map(Number);
        return hour * 60 + minute >= earliestStart && Boolean(slot.enabled && option);
      }) ?? null;
  }, [slots, selectedActivity, baptismAssignments]);

  function addBaptismParticipant() {
    if (!nextBaptismAssignment || participants.length >= 12) return;
    setParticipants((current) => [...current, emptyParticipant()]);
    setBaptismAssignments((current) => [
      ...current,
      {
        slot: nextBaptismAssignment.slot,
        option: nextBaptismAssignment.option!,
      },
    ]);
    setError("");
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
        person.age === null || person.age < (selectedActivity === "baptism" ? 8 : 7) || person.age > 17 ||
        ((selectedActivity === "exploration" || isTrainingSelection) &&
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
      const groupedBaptism = selectedActivity === "baptism" && participants.length > 1;
      const response = await fetch(
        groupedBaptism ? "/api/booking/checkout-group" : "/api/booking/checkout",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            groupedBaptism
              ? {
                  promoCode,
                  bookings: participants.map((person, index) => ({
                    slotId: baptismAssignments[index]!.slot.id,
                    optionId: baptismAssignments[index]!.option.id,
                    participant: {
                      firstName: person.firstName,
                      lastName: person.lastName,
                      phone: person.phone,
                      email: person.email,
                      clothingSize: person.clothingSize,
                      finSize: person.finSize,
                      age: person.age,
                      camping: person.camping,
                    },
                  })),
                }
              : {
                  slotId: selectedSlot.id,
                  optionId: selectedOption.id,
                  promoCode,
                  participants: participants.map((person) => ({
                    ...person,
                    divingLevel:
                      selectedActivity === "exploration" || isTrainingSelection
                        ? person.divingLevel === "Autre niveau"
                          ? person.otherDivingLevel.trim()
                          : person.divingLevel
                        : null,
                  })),
                }
          ),
        }
      );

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
              { id: "baptism", label: tr("Baptême de plongée", "Scuba diving baptism"), detail: tr("Dès 8 ans", "From age 8"), price: tr("À partir de 99 €", "From €99") },
              { id: "snorkeling", label: tr("Randonnée palmée", "Snorkelling trip"), detail: tr("Dès 7 ans", "From age 7"), price: tr("À partir de 49 €", "From €49") },
              { id: "exploration-training", label: tr("Exploration et formation", "Guided dives and training"), detail: tr("Peyrefite et Racou", "Peyrefite and Racou"), price: tr("À partir de 69 €", "From €69") },
              { id: "discovery", label: tr("Stage Découverte", "Discovery course"), detail: tr("Racou et Peyrefite", "Racou and Peyrefite"), price: "129 €" },
            ].map((activity) => (
              <button
                key={activity.id}
                type="button"
                onClick={() => chooseActivity(activity.id)}
                style={styles.activityChoice}
              >
                {activity.id === "baptism" && <img src="/bapteme-card.webp" alt="Baptême de plongée" style={{ width: "100%", maxWidth: 210, height: 170, objectFit: "cover", borderRadius: 8 }} />}
                {activity.id === "discovery" && <img src="/Stage%20D%C3%A9couverte.jpg" alt="Stage Découverte" style={{ width: "100%", maxWidth: 210, height: 170, objectFit: "cover", borderRadius: 8 }} />}
                {activity.id === "snorkeling" && <img src="data:image/webp;base64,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" alt={tr("Randonnée palmée en Méditerranée", "Snorkelling in the Mediterranean")} style={{ width: "100%", maxWidth: 210, height: 170, objectFit: "cover", borderRadius: 8 }} />}
                {activity.id === "exploration-training" && <div style={{ width: "100%", maxWidth: 210, height: 170, overflow: "hidden", borderRadius: 8 }}><img src="/Explo.webp" alt="Exploration et formation de plongée" style={{ display: "block", width: "100%", height: "100%", objectFit: "cover" }} /></div>}
                <strong style={{ display: "block", width: "100%", fontSize: 14, lineHeight: 1.2 }}>{activity.label}</strong>
                <small style={{ display: "block", width: "100%", maxWidth: 145, fontSize: 12, lineHeight: 1.25 }}>{activity.detail}</small>
                <strong style={{ display: "block", width: "100%", fontSize: 13, lineHeight: 1.2 }}>{activity.price}</strong>
                
              </button>
            ))}
          </div>
        ) : (
          <>
            <div style={styles.selectedActivity}>
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <strong>{tr("Activité choisie :", "Selected activity:")}</strong>{" "}
                <span>{({ baptism: tr("Baptême de plongée", "Scuba diving baptism"), snorkeling: tr("Randonnée palmée", "Snorkelling trip"), exploration: tr("Exploration", "Guided dive"), training: tr("Formation", "Training"), discovery: tr("Stage Découverte", "Discovery course") } as Record<string, string>)[selectedActivity]}</span>
                {isTrainingSelection ? (
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) 150px", gap: 10, flex: "1 1 100%", width: "100%", maxWidth: 1100 }}>
                    <button type="button" onClick={() => { setSite("racou"); setSelectedSlot(null); setSelectedOption(null); }} aria-pressed={site === "racou"} style={{ padding: "13px 16px", minHeight: 76, display: "flex", flexDirection: "column", justifyContent: "center", border: site === "racou" ? "2px solid #e8a9ba" : "1px solid #d8e5eb", borderRadius: 8, background: site === "racou" ? "#f9d6df" : "white", color: "#477184", textAlign: "center", cursor: "pointer" }}>
                      <strong style={{ display: "block", color: "#075675" }}>{tr("Plage du Racou – Argelès-sur-Mer", "Le Racou Beach – Argelès-sur-Mer")}</strong>
                      {tr("Mardi à 14 h 00", "Tuesday at 2:00 pm")}
                    </button>
                    <button type="button" onClick={() => { setSite("peyrefite"); setSelectedSlot(null); setSelectedOption(null); }} aria-pressed={site === "peyrefite"} style={{ padding: "13px 16px", minHeight: 76, display: "flex", flexDirection: "column", justifyContent: "center", border: site === "peyrefite" ? "2px solid #9fc7d5" : "1px solid #d8e5eb", borderRadius: 8, background: site === "peyrefite" ? "#dff4fa" : "white", color: "#477184", textAlign: "center", cursor: "pointer" }}>
                      <strong style={{ display: "block", color: "#075675" }}>{tr("Plage de Peyrefite – Cerbère", "Peyrefite Beach – Cerbère")}</strong>
                      {tr("Mardi à 14 h · Jeudi et vendredi à 11 h / 12 h", "Tuesday at 2 pm · Thursday and Friday at 11 am / 12 pm")}
                    </button>
                    <button type="button" onClick={() => chooseActivity("")} style={{ ...styles.changeActivity, minHeight: 76, alignSelf: "stretch", padding: "5px 4px", fontSize: 16, fontWeight: 700, lineHeight: 1.2 }}><span>{tr("Changer", "Change")}<br />{tr("d’activité", "activity")}</span></button>
                  </div>
                ) : selectedActivity === "exploration" ? (
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) 150px", gap: 10, flex: "1 1 100%", width: "100%", maxWidth: 1100 }}>
                    <div style={{ padding: "13px 16px", minHeight: 76, display: "flex", flexDirection: "column", justifyContent: "center", border: "1px solid #b8ccd5", borderRadius: 8, background: "white", color: "#477184", textAlign: "center" }}>
                      <strong style={{ display: "block", color: "#075675" }}>{tr("Plage de Peyrefite – Cerbère", "Peyrefite Beach – Cerbère")}</strong>
                      {tr("Jeudi et vendredi", "Thursday and Friday")}
                    </div>
                    <div style={{ padding: "13px 16px", minHeight: 76, display: "flex", flexDirection: "column", justifyContent: "center", border: "1px solid #e8a9ba", borderRadius: 8, background: "#f9d6df", color: "#477184", textAlign: "center" }}>
                      <strong style={{ display: "block", color: "#075675" }}>{tr("Plage du Racou – Argelès-sur-Mer", "Le Racou Beach – Argelès-sur-Mer")}</strong>
                      {tr("Mardi", "Tuesday")}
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
<p style={{ ...styles.label, marginTop: 14, textAlign: "center" }}>{tr("Sélectionnez une date :", "Select a date:")}</p>
{datesForMonth.length > 0 ? (
  <div style={{ maxHeight: 240, overflowY: "auto", overscrollBehavior: "contain", padding: "4px 8px 8px 0", marginTop: 8 }}>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 8 }}>
      {datesForMonth.map((date) => {
        const active = selectedDate === date;
        const dayColors = getDayColors(date);
        return <button key={date} type="button" aria-pressed={active} onClick={() => { setSelectedDate(date); setSite(slots.some((slot) => slot.date === date && slot.site === site && slot.options.some((option) => option.enabled && optionMatchesActivity(option))) ? site : (slots.find((slot) => slot.date === date && slot.options.some((option) => option.enabled && optionMatchesActivity(option)))?.site ?? "")); setSelectedSlot(null); setSelectedOption(null); }} style={{ padding: "11px 8px", borderRadius: 8, border: active ? "2px solid #087da5" : "1px solid " + dayColors.border, background: dayColors.background, color: "#16475c", fontWeight: active ? 700 : 500, cursor: "pointer", textAlign: "center", width: "100%", textTransform: "capitalize" }}>{formatDateShort(date, language)}</button>;
      })}
    </div>
  </div>
) : !loading && <p style={{ color: "#477184" }}>{tr("Aucune date disponible pour cette activité sur la période du 4 mai au 30 septembre 2027.", "No dates available for this activity between May 4 and September 30, 2027.")}</p>}
{selectedDate && site && <>
        <h3 style={styles.stepTitle}>{tr("4. Choisissez un horaire", "4. Choose a time")}</h3>



        {!loading && selectedActivity && !visibleSlots.some((slot) =>
          slot.options.some((option) => option.enabled && optionMatchesActivity(option))
        ) && (
          <p>{tr("Aucune date ne propose cette activité pour la saison et le lieu sélectionnés.", "No dates are available for this activity in the selected month and location.")}</p>
        )}

        {!loading && (
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12, alignItems: "start" }}>
          {groupedWeeks.map(([weekKey, weekSlots], weekIndex) => {
            const activityWeekSlots = weekSlots.filter((slot) =>
              slot.options.some((option) => option.enabled && optionMatchesActivity(option))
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
                            .filter((slot) => slot.options.some((option) => option.enabled && optionMatchesActivity(option)))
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
                              <div style={{ ...styles.timeGrid, gridTemplateColumns: `repeat(${periodSlots.length}, minmax(90px, 1fr))`, overflowX: "auto" }}>
                                {periodSlots.map((slot) => (
                                  <div key={slot.id} style={selectedActivity === "baptism" ? { minWidth: 0 } : styles.timeCard}>
                                    {selectedActivity !== "baptism" && selectedActivity !== "snorkeling" && selectedActivity !== "exploration" && selectedActivity !== "training" && selectedActivity !== "exploration-training" && selectedActivity !== "discovery" && (
                                      <strong style={styles.timeCardTitle}>
                                        {slot.startTime.slice(0, 5)}
                                      </strong>
                                    )}
                                    <div style={styles.timeCardOptions}>
                                      {(() => {
                                        const isGroupedTraining =
                                          (selectedActivity === "training" || selectedActivity === "exploration-training") &&
                                          ["11:00", "12:00"].includes(slot.startTime.slice(0, 5));
                                        const trainingOptions = slot.options.filter(
                                          (option) => option.enabled && option.activity === "training" && (selectedActivity !== "discovery" || option.trainingProgram === "decouverte")
                                        );
                                        const visibleOptions = slot.options.filter(
                                          (option) =>
                                            option.enabled &&
                                            optionMatchesActivity(option) &&                                            !(isGroupedTraining && option.activity === "training")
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
                                                    flexDirection: "column",
                                                    alignItems: "center",
                                                    justifyContent: "center",
                                                    gap: 4,
                                                    padding: "10px 8px",
                                                    textAlign: "center",
                                                    ...(selectedOption?.id === option.id &&
                                                    selectedSlot?.id === slot.id
                                                      ? styles.optionSelected
                                                      : {}),
                                                    ...(!canBook ? styles.disabled : {}),
                                                  }}
                                                >
                                                  <>
                                                    <strong>{slot.startTime.slice(0, 5)}</strong>
                                                    <span>{displayActivityLabel(option.activityLabel, language)}</span>
                                                    <strong>{euro(option.priceCents)}</strong>
                                                  </>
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
                                                  flexDirection: "column",
                                                  alignItems: "center",
                                                  justifyContent: "center",
                                                  gap: 4,
                                                  padding: "10px 8px",
                                                  textAlign: "center",
                                                  ...(selectedSlot?.id === slot.id && !selectedOption
                                                    ? styles.optionSelected
                                                    : {}),
                                                  ...(!groupCanBook ? styles.disabled : {}),
                                                }}
                                              >
                                                <strong>{slot.startTime.slice(0, 5)}</strong>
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
              <div>{selectedActivity === "baptism" && baptismAssignments.length > 1
                ? baptismAssignments.map((item) => item.slot.startTime.slice(0, 5)).join(" · ")
                : selectedSlot.startTime.slice(0, 5)}</div>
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
              <h3>
                {tr("Participant", "Participant")} {index + 1}
                {selectedActivity === "baptism" && baptismAssignments[index] && (
                  <span style={{ fontWeight: 500, marginLeft: 10, color: "#087da5" }}>
                    {tr("Créneau :", "Time:")} {baptismAssignments[index]!.slot.startTime.slice(0, 5)}
                  </span>
                )}
              </h3>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
                <div>
                  <label style={styles.label}>{tr("Prénom *", "First name *")}</label>
                  <input style={styles.input} value={person.firstName} onChange={(e) => updateParticipant(index, "firstName", e.target.value)} />
                </div>
                <div>
                  <label style={styles.label}>{tr("Nom *", "Last name *")}</label>
                  <input style={styles.input} value={person.lastName} onChange={(e) => updateParticipant(index, "lastName", e.target.value)} />
                </div>
                <div style={{ gridColumn: "1 / -1", display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 12 }}>
                  <div>
                    <label style={styles.label}>{tr("Téléphone *", "Phone *")}</label>
                    <input style={styles.input} type="tel" value={person.phone} onChange={(e) => updateParticipant(index, "phone", e.target.value)} />
                  </div>
                  <div>
                    <label style={styles.label}>{tr("Adresse e-mail *", "Email address *")}</label>
                    <input style={styles.input} type="email" value={person.email} onChange={(e) => updateParticipant(index, "email", e.target.value)} />
                  </div>
                  <div>
                    <label style={styles.label}>{tr("Campings", "Campsites")}</label>
                    <select style={styles.input} value={person.camping} onChange={(e) => updateParticipant(index, "camping", e.target.value)}>
                      <option value="">{tr("Choisir votre camping", "Choose your campsite")}</option>
                      {[
                        "Le Dauphin",
                        "Le Littoral",
                        "Le Pearl",
                        "La Chapelle",
                        "Les Galets",
                        "Le Soleil",
                        "Le Front de Mer",
                        "Les Marsouins",
                        "Club Goélia",
                        "L'Étoile d'Or",
                        "Le Catalan",
                        "Saint André",
                        "Le Lagon",
                      ].map((camping) => <option key={camping} value={camping}>{camping}</option>)}
                    </select>
                  </div>
                </div>
                <div style={{ gridColumn: "1 / -1", display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 12 }}>
                <div>
                  <label style={styles.label}>{tr("Taille de combinaison *", "Wetsuit size *")}</label>
                  <select style={styles.input} value={person.clothingSize} onChange={(e) => updateParticipant(index, "clothingSize", e.target.value)}>
                    <option value="">{tr("Choisir une taille", "Choose a size")}</option>
                    {["8 ans", "10 ans", "12 ans", "14 ans", "XS", "S", "M", "L", "XL", "XXL", "XXXL"].map((size) => (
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
                    {Array.from(
                      { length: 18 - (selectedActivity === "baptism" ? 8 : 7) },
                      (_, i) => i + (selectedActivity === "baptism" ? 8 : 7)
                    ).map((age) => (
                      <option key={age} value={age}>{age} {tr("ans", "years")}</option>
                    ))}
                  </select>
                </div>
                {index === 0 && (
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
                )}
                </div>
                {(selectedActivity === "exploration" || isTrainingSelection) && (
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
          {selectedActivity === "baptism" && (
            <div style={{ marginTop: 18 }}>
              <button
                type="button"
                onClick={addBaptismParticipant}
                disabled={!nextBaptismAssignment || participants.length >= 12 || sending}
                style={{
                  ...styles.addParticipantButton,
                  opacity: !nextBaptismAssignment || participants.length >= 12 ? 0.5 : 1,
                  cursor: !nextBaptismAssignment || participants.length >= 12 ? "not-allowed" : "pointer",
                }}
              >
                + {tr("Ajouter un participant", "Add a participant")}
              </button>
              <p style={styles.small}>
                {nextBaptismAssignment
                  ? tr("Le participant ajouté sera placé sur le prochain créneau disponible.", "The added participant will be assigned to the next available time slot.")
                  : tr("Aucun créneau suivant disponible pour ce jour.", "No following time slot is available for this day.")}
              </p>
            </div>
          )}

          <h3 style={styles.total}>
            Total : {euro(
              selectedActivity === "baptism"
                ? baptismAssignments.reduce((total, item) => {
                    const price = promoCode.trim().toLowerCase() === "ete2027" && item.option.campingPriceCents !== null
                      ? item.option.campingPriceCents
                      : item.option.priceCents;
                    return total + price;
                  }, 0)
                : (promoCode.trim().toLowerCase() === "ete2027" &&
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
    gap: 8,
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
    gap: 5,
    minWidth: 0,
    minHeight: 330,
    padding: "22px 10px",
    border: "1px solid #9fc7d5",
    borderRadius: 10,
    background: "#f1f9fb",
    color: "#16475c",
    cursor: "pointer",
    textAlign: "center",
    fontSize: 12,
    lineHeight: 1.2,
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
  addParticipantButton: {
    display: "block",
    width: "100%",
    padding: "13px 16px",
    border: "1px solid #087da5",
    borderRadius: 9,
    background: "#eef8fb",
    color: "#075675",
    fontSize: 16,
    fontWeight: 700,
    cursor: "pointer",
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