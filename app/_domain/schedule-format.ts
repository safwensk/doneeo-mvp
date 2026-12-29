// Extracted from app/page.tsx — behavior unchanged.
import type { PlannerAnalysis } from "../../lib/planner";

export function recurringVisitScheduleLabel(analysis?: PlannerAnalysis | null) {
  const visit = analysis?.visitSchedule;
  if (!visit || !analysis) return;
  return [analysis.recurrence.frequency, visit.firstDate, visit.visitsPerCycle + " visits per cycle",
    visit.requestedWindows, visit.returnCondition, "Both visits pending calendar confirmation"].filter(Boolean).join(" · ");
}

export function quoteScheduleLabel(analysis?: PlannerAnalysis | null, arrivalTime?: string) {
  if (!analysis) return;
  const recurring = recurringVisitScheduleLabel(analysis);
  if (recurring) return recurring;
  const window = analysis.scheduleWindow;
  if (window?.arrivalIsFlexible && arrivalTime) return window.dateLabel + " · proposed start at " + arrivalTime;
  if (window?.arrivalTime) return window.arrivalLabel;
}

export function addMinutesToSchedule(schedule: string, minutes: number) {
  const start = clockToMinutes(schedule);
  if (start === null) return minutes === 0 ? schedule : `${schedule} + ${minutes} min`;
  const date = new Date(2000, 0, 1, 0, start + minutes);
  return date.toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" });
}

export function clockToMinutes(value: string) {
  const match = value.match(/(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)/i);
  if (!match) {
    const clock = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
    return clock ? Number(clock[1]) * 60 + Number(clock[2]) : null;
  }
  const meridiem = match[3].replaceAll(".", "").toLowerCase();
  return Number(match[1]) % 12 * 60 + (meridiem === "pm" ? 720 : 0) + Number(match[2] || 0);
}

export function formatPlanDuration(duration: string) {
  const match = /^(?:(\d+)h)?(\d+)$/.exec(duration);
  if (!match) return duration;
  const minutes = Number(match[2]);
  if (!match[1]) return `${minutes}m`;
  return minutes ? `${match[1]}h ${minutes}m` : `${match[1]}h`;
}
