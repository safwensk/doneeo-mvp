export type RecurrenceUnit = "day" | "week" | "month";

export type RecurrenceCadence = {
  unit: RecurrenceUnit;
  interval: number;
  visitsPerPeriod: number;
  weekdays?: Weekday[];
  visitCount?: number;
};

export type ServiceRecurrence = { recurring: boolean; frequency: string; cadence?: RecurrenceCadence };

const weekdayNames = {
  monday: ["mondays?", "lundis?"],
  tuesday: ["tuesdays?", "mardis?"],
  wednesday: ["wednesdays?", "mercredis?"],
  thursday: ["thursdays?", "jeudis?", "thurs?"],
  friday: ["fridays?", "vendredis?"],
  saturday: ["saturdays?", "samedis?"],
  sunday: ["sundays?", "dimanches?"],
} as const;
type Weekday = keyof typeof weekdayNames;
const weekday = Object.values(weekdayNames).flat().join("|");
const words: Record<string, number> = {
  one: 1, un: 1, une: 1, two: 2, deux: 2, three: 3, trois: 3, four: 4, quatre: 4, five: 5, cinq: 5,
  six: 6, seven: 7, sept: 7, eight: 8, huit: 8, nine: 9, neuf: 9, ten: 10, dix: 10,
  eleven: 11, onze: 11, twelve: 12, douze: 12,
};
const count = String.raw`([1-9]\d?|${Object.keys(words).join("|")})`;
const visit = "visits?|visites?|passages?|dates?";
const units = "days?|weeks?|months?|jours?|semaines?|mois";
const oneTime = /\b(?:one[- ]time|one[- ]off|(?:just|only) once(?!\s+(?:a|per|each)\s+(?:day|week|month))|single visit|one visit only|non[- ]recurring|no (?:repeat|recurring) (?:visits?|service)|une seule fois(?!\s+(?:par|chaque)\s+(?:jour|semaine|mois))|une visite seulement|une fois seulement(?!\s+(?:par|chaque)\s+(?:jour|semaine|mois))|sans recurrence|pas de (?:recurrence|visites recurrentes?))\b/;
const recurringService = /\b(?:recurring|ongoing|recurrent(?:e|es|s)?)\s+(?:service|visits?|visites?|support|help|cleaning|maintenance|entretien|menage|care|appointments?)\b|\b(?:on a recurring basis|sur une base recurrente|de facon recurrente|a repetition)\b/;
const pendingFrequency = "Recurring schedule to confirm";

function fold(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/[’‘]/g, "'").toLowerCase();
}

function toCount(value?: string) {
  if (!value) return undefined;
  const parsed = words[value] ?? Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function toUnit(value: string): RecurrenceUnit {
  if (/^(?:day|jour)/.test(value)) return "day";
  if (/^(?:month|mois)/.test(value)) return "month";
  return "week";
}

function includesWeekday(text: string) {
  return (Object.entries(weekdayNames) as [Weekday, readonly string[]][]).flatMap(([day, variants]) =>
    new RegExp(`\\b(?:${variants.join("|")})\\b`).test(text) ? [day] : []);
}

function cadenceIn(text: string): RecurrenceCadence | undefined {
  const everyOtherWeekday = new RegExp(String.raw`\b(?:every\s+(?:other|second)\s+(?:${weekday}|week)|(?:aux?|tous les|toutes les)\s+(?:2|deux)\s+(?:${weekday}|semaines?)|(?:${weekday})\s+sur\s+(?:2|deux)|biweekly|bi-weekly|fortnightly|quinzaine)\b`);
  if (everyOtherWeekday.test(text)) return { unit: "week", interval: 2, visitsPerPeriod: 1 };

  const interval = text.match(new RegExp(String.raw`\b(?:every|each|tous les|toutes les|aux?)\s+${count}\s+(${units})\b`));
  if (interval) return { unit: toUnit(interval[2]), interval: toCount(interval[1]) ?? 1, visitsPerPeriod: 1 };

  const perPeriod = text.match(new RegExp(String.raw`\b(once|twice|thrice|(?:${count.slice(1, -1)})\s+(?:times?|fois))\s+(?:a|per|each|par|chaque)\s+(${units})\b`));
  if (perPeriod) {
    const number = perPeriod[1].replace(/\s+(?:times?|fois)$/, "");
    const visitsPerPeriod = ({ once: 1, twice: 2, thrice: 3 } as Record<string, number>)[number] ?? toCount(number) ?? 1;
    return { unit: toUnit(perPeriod[2]), interval: 1, visitsPerPeriod };
  }

  if (/\b(?:monthly|mensuell?e?s?|every month|each month|tous les mois|chaque mois)\b/.test(text)) {
    return { unit: "month", interval: 1, visitsPerPeriod: 1 };
  }
  if (/\b(?:daily|quotidien(?:ne|nes|s)?|every day|each day|tous les jours|chaque jour)\b/.test(text)) {
    return { unit: "day", interval: 1, visitsPerPeriod: 1 };
  }

  const weekly = new RegExp(String.raw`\b(?:weekly|hebdomadaires?|every week|each week|chaque semaine|toutes les semaines|(?:each|every|chaque|tous les)\s+(?:${weekday})|${count}\s+(?:${weekday})\s+(?:in a row|de suite))\b`);
  const countedWeekdays = new RegExp(String.raw`\b${count}\s+(?:${weekday})\b`).exec(text);
  const lastingWeeksOnAWeekday = new RegExp(String.raw`\b(?:le|les|on)\s+(?:${weekday})\b[^.!?;]{0,65}\b(?:for|pendant|pour)\s+${count}\s+(?:weeks?|semaines?)\b`);
  if (weekly.test(text) || (toCount(countedWeekdays?.[1]) ?? 0) >= 2 || lastingWeeksOnAWeekday.test(text)) {
    return { unit: "week", interval: 1, visitsPerPeriod: 1 };
  }
}

function finiteVisits(text: string, cadence: RecurrenceCadence) {
  const explicit = text.match(new RegExp(String.raw`\b${count}(?:\s+(?:monthly|weekly|daily|mensuelles?|hebdomadaires?)(?:\s+[a-z]+){0,2})?\s+(?:${visit})\b`));
  const weekdays = text.match(new RegExp(String.raw`\b${count}\s+(?:${weekday})\b`));
  const times = /\b(three|quatre|cinq|trois|deux|two|four|five|six|sept|huit|neuf|dix|[2-9]|[1-9]\d)\s+(?:times?|fois)\s*(?=[,.;]|$)/.exec(text);
  const specificCount = toCount(explicit?.[1]) ?? toCount(weekdays?.[1]) ?? toCount(times?.[1]);
  if (specificCount !== undefined && specificCount > 1) return specificCount;

  const duration = text.match(new RegExp(String.raw`\b(?:for|pendant|pour)\s+${count}\s+(${units})\b|\b${count}[- ](day|week|month)\s+(?:(?:family|business)\s+)?(?:trip|vacation|holiday|period)\b`));
  if (!duration || toUnit(duration[2] ?? duration[4]) !== cadence.unit || cadence.interval !== 1) return undefined;
  const periods = toCount(duration[1] ?? duration[3]);
  return periods === undefined ? undefined : periods * cadence.visitsPerPeriod;
}

function frequencyLabel(cadence: RecurrenceCadence) {
  const { unit, interval, visitsPerPeriod, weekdays, visitCount } = cadence;
  const days = weekdays?.map(day => day[0].toUpperCase() + day.slice(1)).join(" and ");
  const visits = visitsPerPeriod === 1 ? "" : visitsPerPeriod === 2 ? "Twice" : `${visitsPerPeriod} times`;
  const label = visits ? `${visits} per ${unit}`
    : unit === "week" && days && interval <= 2 ? `Every ${interval === 2 ? "other " : ""}${days}`
      : interval > 1 ? `Every ${interval} ${unit}s`
        : unit === "day" ? "Daily" : unit === "week" ? "Weekly" : days ? `Monthly · ${days}` : "Monthly";
  return visitCount === undefined ? label : `${label} · ${visitCount} visits`;
}

/** The request defines the cadence. A reply can clarify an explicitly recurring request. */
export function readServiceRecurrence(source: string, frequencyReply?: unknown): ServiceRecurrence {
  const text = fold(source);
  if (oneTime.test(text)) return { recurring: false, frequency: "One-time" };
  let cadence = cadenceIn(text);
  const explicitRecurring = Boolean(cadence) || recurringService.test(text.trim());
  if (!explicitRecurring) return { recurring: false, frequency: "One-time" };
  if (!cadence && typeof frequencyReply === "string") cadence = cadenceIn(fold(frequencyReply));
  if (!cadence) return { recurring: true, frequency: pendingFrequency };
  const weekdays = includesWeekday(text);
  const visitCount = finiteVisits(text, cadence);
  const schedule = { ...cadence, ...(weekdays.length ? { weekdays } : {}), ...(visitCount !== undefined ? { visitCount } : {}) };
  return { recurring: true, frequency: frequencyLabel(schedule), cadence: schedule };
}

const frenchClock = String.raw`(?:[0-2]?\d\s*h(?:\s*[0-5]\d)?|midi|minuit)`;
const englishRange = /\b(\d{1,2})(?::([0-5]\d))?\s*(?:([ap])\.?m\.?\s*)?(?:–|—|-|\bto\b)\s*(\d{1,2})(?::([0-5]\d))?\s*([ap])\.?m\.?\b/;

function asClock(value: string) {
  if (value === "midi") return "12:00 PM";
  if (value === "minuit") return "12:00 AM";
  const [hour, minute] = value.split("h").map(part => Number(part.trim()));
  if (!Number.isInteger(hour) || hour < 0 || hour >= 24) return undefined;
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/** An explicit visit window can answer timing without creating a calendar date. */
export function readRecurringVisitWindow(source: string) {
  const weekdays = readServiceRecurrence(source).cadence?.weekdays;
  if (weekdays?.length !== 1) return undefined;
  const [day] = weekdays;
  const text = fold(source);
  const beforeTime = String.raw`\b(?:${weekdayNames[day].join("|")})\b[^.!?;]{0,40}?\b`;
  const frenchRange = new RegExp(String.raw`${beforeTime}de\s+(${frenchClock})\s+a\s+(${frenchClock})\b`).exec(text);
  if (frenchRange) {
    const [arrivalTime, deadlineTime] = frenchRange.slice(1).map(asClock);
    if (arrivalTime && deadlineTime) return { day, arrivalTime, deadlineTime };
  }
  const frenchStart = new RegExp(String.raw`${beforeTime}a\s+(${frenchClock})\b`).exec(text);
  if (frenchStart) {
    const arrivalTime = asClock(frenchStart[1]);
    if (arrivalTime) return { day, arrivalTime };
  }
  const timed = text.match(englishRange);
  if (!timed) return undefined;
  const firstHour = Number(timed[1]);
  const lastHour = Number(timed[4]);
  if (Math.min(firstHour, lastHour) < 1 || Math.max(firstHour, lastHour) > 12) return undefined;
  // A shared suffix is only unambiguous when the range increases on the same half of the clock.
  if (!timed[3] && (firstHour % 12) > (lastHour % 12)) return undefined;
  return { day, arrivalTime: `${firstHour}:${timed[2] ?? "00"} ${(timed[3] ?? timed[6]).toUpperCase()}M`,
    deadlineTime: `${lastHour}:${timed[5] ?? "00"} ${timed[6].toUpperCase()}M` };
}
