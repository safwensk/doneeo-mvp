import type { PlannerAnalysis } from "../../lib/planner";
import { clockToMinutes } from "./schedule-format";

export type QuoteTiming = {
  serviceMinutes: number;
  preparationMinutes: number;
  rentalReturnMinutes: number;
  arrivalTime?: string;
  preparationStart?: string;
  deadlineMarginMinutes?: number;
  equipmentNeedsConfirmation: boolean;
};

type TimingInput = {
  serviceMinutes: number;
  setupMinutes: number;
  purchaseMinutes: number;
  rentalPickupMinutes: number;
  rentalReturnMinutes: number;
  equipmentNeedsConfirmation: boolean;
};

function clockLabel(value: number) {
  const normalized = ((value % 1440) + 1440) % 1440;
  const hour = Math.floor(normalized / 60);
  return (hour % 12 || 12) + ":" + String(normalized % 60).padStart(2, "0") + (hour >= 12 ? " PM" : " AM");
}

// Only explicit supplier constraints constrain a sample quote. Unknown opening
// hours, stock, calendar slots and rental handling times remain provisional.
const clock = String.raw`(?:\d{1,2}(?::[0-5]\d)?\s*[ap]\.?m\.?|\d{1,2}\s*h(?:\s*[0-5]\d)?|[0-2]?\d:[0-5]\d)`;
const pickupRestriction = new RegExp(String.raw`\b(?:(?:rental (?:supplier|store|counter|desk)|rental shop)\s+(?:only\s+)?opens?\s+at|(?:rental|equipment)\s+pick[- ]?up\s+(?:(?:is\s+)?(?:only\s+)?(?:available\s+)?(?:at|after|from)|(?:cannot|can't)\s+start\s+before)|(?:comptoir|magasin)\s+de\s+location\s+ouvre\s+(?:a|seulement a)|retrait\s+(?:de la location|du materiel)\s+(?:seulement|possible|autorise)\s+(?:a partir de|apres|a))\s+(${clock})\b`, "i");
const returnRestriction = new RegExp(String.raw`\b(?:(?:rental|equipment) return\s+(?:is\s+)?(?:due\s+)?(?:by|before)|(?:retour|restitution)\s+(?:de la location|du materiel)\s+(?:au plus tard a|avant))\s+(${clock})\b`, "i");
const overnightCompletion = new RegExp(String.raw`\b(?:finish|complete|end|terminer|finir)\b[^.!?;]{0,25}\b(?:by|at|before|a|avant)\s+${clock}\s+(?:(?:the|le)\s+)?(?:next (?:day|morning)|following (?:day|morning)|lendemain)\b`, "i");

function statedTime(source: string, pattern: RegExp) {
  const value = pattern.exec(source.normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'"))?.[1];
  if (!value) return null;
  const french = /^(\d{1,2})\s*h\s*([0-5]\d)?$/i.exec(value.trim());
  return clockToMinutes(french ? french[1].padStart(2, "0") + ":" + (french[2] ?? "00") : value);
}

export function evaluateQuoteTiming(analysis: PlannerAnalysis, input: TimingInput): {
  timing: QuoteTiming;
  conflict?: { kind: "schedule" | "rental"; message: string };
} {
  const { serviceMinutes, setupMinutes, purchaseMinutes, rentalPickupMinutes, rentalReturnMinutes, equipmentNeedsConfirmation } = input;
  const preparationMinutes = setupMinutes + purchaseMinutes + rentalPickupMinutes;
  const timing: QuoteTiming = { serviceMinutes, preparationMinutes, rentalReturnMinutes, equipmentNeedsConfirmation };
  const reject = (kind: "schedule" | "rental", message: string) => ({ timing, conflict: { kind, message } });
  // These visit windows are independent. A single continuous-duration check
  // cannot verify both against a calendar or make them one attendance.
  if (analysis.visitSchedule) return { timing };
  const schedule = analysis.scheduleWindow;
  const opens = clockToMinutes(schedule?.accessWindow?.opensAt ?? "");
  const closes = clockToMinutes(schedule?.accessWindow?.closesAt ?? "");
  const requestedArrival = clockToMinutes(schedule?.arrivalTime ?? "");
  const requestedDeadline = clockToMinutes(schedule?.deadlineTime ?? "");
  const overnight = /\b(?:overnight (?:access|job|service|work|shift)|travail de nuit)\b/i.test(analysis.sourceText)
    || overnightCompletion.test(analysis.sourceText);
  // With a finish-by request, work backwards and include any earlier rental cutoff.
  const finishBy = Math.min(requestedDeadline ?? Infinity, closes ?? Infinity);
  const returnBy = rentalReturnMinutes ? statedTime(analysis.sourceText, returnRestriction) : null;
  const latest = Math.min(finishBy, returnBy === null ? Infinity : returnBy - rentalReturnMinutes) - serviceMinutes;
  const baseArrival = requestedArrival ?? opens ?? (Number.isFinite(latest) ? latest : null);
  if (baseArrival !== null && baseArrival < 0) {
    return reject("schedule", "This finish time requires an earlier day. Confirm the start date before comparing teams.");
  }
  const rollover = (value: number, anchor: number) => overnight && value < anchor ? value + 1440 : value;
  if (opens !== null && closes !== null && rollover(closes, opens) <= opens) {
    return reject("schedule", "The site access window has conflicting hours. Confirm when the venue opens and closes.");
  }
  if (baseArrival === null) return { timing };

  const fixedArrival = schedule?.arrivalIsFlexible !== true;
  const arrival = opens === null ? baseArrival : rollover(baseArrival, opens);
  const bounds = [
    ...(closes !== null ? [rollover(closes, opens ?? baseArrival)] : []),
    ...(requestedDeadline !== null ? [rollover(requestedDeadline, opens ?? baseArrival)] : []),
  ];
  const deadline = bounds.length ? Math.min(...bounds) : null;
  if (fixedArrival && opens !== null && arrival < opens) {
    return reject("schedule", "The requested arrival is before the site opens. Choose an arrival time within the access window.");
  }
  if (deadline !== null && deadline <= arrival) {
    return reject("schedule", "The deadline is at or before the planned arrival. Correct the arrival or deadline before comparing teams.");
  }

  const pickupOpening = rentalPickupMinutes ? statedTime(analysis.sourceText, pickupRestriction) : null;
  // Purchase/setup can be scheduled before collection. Once the rental is
  // collected, the estimated pickup trip must finish before service starts.
  const earliestWithRental = pickupOpening === null ? null : pickupOpening + rentalPickupMinutes;
  if (fixedArrival && earliestWithRental !== null && earliestWithRental > arrival) {
    return reject("rental", "The rental cannot reach the crew by the requested arrival. Use equipment already on hand, arrange an earlier pickup, or revise the arrival time.");
  }
  const effectiveArrival = Math.max(arrival, opens ?? arrival, earliestWithRental ?? arrival);
  const startPreparation = effectiveArrival - preparationMinutes;
  if (preparationMinutes > 0) timing.preparationStart = clockLabel(startPreparation) + (startPreparation < 0 ? " the previous day" : "");
  timing.arrivalTime = clockLabel(effectiveArrival);
  const rentalReturnDeadline = returnBy;
  if (rentalReturnDeadline !== null && effectiveArrival + serviceMinutes + rentalReturnMinutes > rollover(rentalReturnDeadline, opens ?? baseArrival)) {
    return reject("rental", "The rental would be returned after its stated return deadline. Arrange a later return or choose equipment already on hand.");
  }
  if (deadline === null) return { timing };

  timing.deadlineMarginMinutes = deadline - effectiveArrival - serviceMinutes;
  if (timing.deadlineMarginMinutes >= 0) return { timing };
  const extra = -timing.deadlineMarginMinutes;
  const delayedByRental = earliestWithRental !== null && earliestWithRental > arrival;
  const breakdown = delayedByRental
    ? "The rental pickup leaves too little time for the work and travel."
    : "The work, travel and handoffs do not fit the requested window.";
  return reject(delayedByRental && deadline - arrival >= serviceMinutes ? "rental" : "schedule",
    breakdown + " This option needs " + extra + " more min. Allow a wider window or revise the plan.");
}
