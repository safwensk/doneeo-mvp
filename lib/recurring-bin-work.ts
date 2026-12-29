import type { planCompoundHouseholdWork } from "./compound-household";
import { confirmedDishwasherAddress, extractStreetAddresses, type EquipmentRequirement, type PlannerAnalysis, type PlannerQuestion, type TaskPrimitive } from "./planner";
import { readServiceRecurrence } from "./recurrence";
import { requestedPlanOutcomes } from "./plan-scope";

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/[’‘]/g, "'").toLowerCase();
const recyclingBins = /\b(?:recycling (?:bins?|carts?)|bacs? (?:de |a |au )?recyclage)\b/;
const curb = /\b(?:curb(?:side)?|kerb(?:side)?|trottoir|bord (?:de la rue|du chemin))\b/;
const putOut = /\b(?:put|roll|move|take|bring|wheel|place|set|sortir|sorte?|mette?|mettre|placer|deplace[rnz]*)\b/;
const bringIn = /\b(?:bring|take|roll|wheel|move|put)\b[^.;]{0,45}\b(?:back|in(?:side)?)\b|\b(?:return|ramen\w*|rentr\w*|rapport\w*)\b/;
const collection = /\b(?:collect(?:e|ion)|emptied|vides?|ramassage|pickup|pick-up)\b/;
const holiday = /\b(?:noel|christmas|holidays?|(?:jour|jours) ferie[s]?)\b/;
const verify = /\b(?:verifi\w*|verify|check|confirm\w*|consult\w*)\b/;
const negative = /\b(?:don't|do not|not to|never|no need|sans|ne|n'|pas)\s*(?:.{0,14}\s)?(?:put|roll|move|take|bring|return|set|place|verif\w*|check|sort\w*|mett\w*|rentr\w*|ramen\w*|rapport\w*)\b/;
const ownedBarrier = /\b(?:j'ai|nous avons|i have|we have|i own|we own)\s+(?:(?:deja|already|une?|the|a|petite?|small|safety|traffic)\s+){0,5}(?:barrier(?:e)?|barricade)\b/;
const busyPath = /\b(?:si|if|when|lorsque|quand)\b[^.;!?]{0,70}\b(?:achaland\w*|passant\w*|busy|crowded)\b/;
const clock = /\b(?:\d{1,2}\s*(?:h(?:\s*\d{2})?\b|:[0-5]\d\b|[ap]\.?m\.?)|midi|minuit|noon|midnight)\b/;
const date = /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2}(?:er)?\s+(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)|(?:jan(?:uary)?|feb(?:ruary)?|march|april|may|june|july|august|sept(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2})\b/;
const countWords: Record<string, number> = { one: 1, un: 1, two: 2, deux: 2, three: 3, trois: 3, four: 4, quatre: 4, five: 5, cinq: 5, six: 6, seven: 7, sept: 7, eight: 8, huit: 8, nine: 9, neuf: 9, ten: 10, dix: 10 };
const countToken = `(?:[1-9]\\d?|${Object.keys(countWords).join("|")})`;
const sourceCount = new RegExp(`\\b(${countToken})\\s+(?:recycling (?:bins?|carts?)|bacs? (?:de |a |au )?recyclage)\\b`);
const accessPlace = /\b(?:shed|garage|locker|alley|courtyard|driveway|bin room|remise|cabanon|ruelle|cour|local (?:des|a) bacs)\b/;
function replyBinCount(answer: string) {
  const match = answer.match(new RegExp("^(?:(?:about|approximately|environ)\\s+)?(" + countToken + ")[.!]?$"))
    ?? answer.match(new RegExp("\\b(" + countToken + ")\\s+(?:(?:recycling|wheeled|blue|grands?|bleus?)\\s+)*(?:bins?|carts?|bacs?)\\b"));
  return match?.[1];
}

export function binAnswerProblem(id: string, value: unknown): string | undefined {
  if (!["bin_count", "bin_visit_windows", "bin_first_date"].includes(id)) return;
  const answer = typeof value === "string" ? fold(value.trim()) : "";
  if (id === "bin_count" && !replyBinCount(answer)) {
    return "How many bins should the helper handle on each visit? / Combien de bacs faut-il déplacer à chaque passage?";
  }
  if (id === "bin_first_date" && !date.test(answer)) return "Enter the first collection date, for example 2026-12-10. / Indiquez la date de la première collecte.";
  if (id === "bin_visit_windows") {
    const hasReturn = /\b(?:return|come back|bring back|second|evening|afternoon|back in|after (?:the )?(?:pickup|collection)|retour|repasser|rentrer|soir|apres-midi|apres (?:la )?collecte|puis)\b/.test(answer);
    const hasFirst = /\b(?:set.?out|put.{0,16}out|before|morning|first|sortir|avant|matin|premier|premiere)\b/.test(answer) || clock.test(answer.split(/\b(?:return|come back|second|retour|puis)\b/)[0]);
    const pairedTimes = new RegExp(clock.source + "[^.;/]*[,;/]" + "[^.;/]*" + clock.source).test(answer);
    if (!(hasFirst && hasReturn || pairedTimes || /\b(?:anytime|any time|flexible|a toute heure|n'importe quand)\b/.test(answer))) {
      return "Which windows work for set-out and for returning after collection? / Quelles plages conviennent pour la sortie et pour le retour après la collecte?";
    }
  }
}

/** Two attendances on one property. The city collection in between is an external event. */
export function planRecurringBinWork(
  analysis: PlannerAnalysis,
  _catalog: Record<string, EquipmentRequirement>,
): (NonNullable<ReturnType<typeof planCompoundHouseholdWork>> & { visitSchedule: NonNullable<PlannerAnalysis["visitSchedule"]> }) | undefined {
  const source = fold(analysis.sourceText);
  if (!recyclingBins.test(source) || !curb.test(source) || !readServiceRecurrence(source).recurring) return;
  // Account for each requested instruction. Extra work remains with the compound planner.
  const parts = analysis.sourceText.replace(/\b([ap])\.m\.(?=\s+[A-Z])/g, "$1m.").replace(/\b([ap])\.m\./gi, "$1m").split(/\s*(?:[.;!?\n]+|,?\s+(?:and then|then|puis|ensuite|also|plus|et aussi|and|et)\s+)/iu).map(part => part.trim()).filter(Boolean);
  const words = parts.map(fold);
  const out = words.findIndex(part => recyclingBins.test(part) && putOut.test(part) && curb.test(part) && !negative.test(part));
  const back = words.findIndex((part, index) => index > out && bringIn.test(part) && !negative.test(part)
    && /\b(?:them|bins?|carts?|les|bacs?)\b/.test(part) && collection.test(part));
  if (out < 0 || back <= out) return;
  if (!requestedPlanOutcomes(analysis.sourceText).some(outcome => outcome.binLeg === "return")) return;
  const check = words.findIndex(part => holiday.test(part) && collection.test(part) && verify.test(part) && !negative.test(part));
  const barrier = words.findIndex(part => ownedBarrier.test(part) && busyPath.test(part));
  for (const [index, part] of words.entries()) {
    if ([out, back, check, barrier].includes(index)) continue;
    if (/^(?:start(?:ing)?|begin(?:ning)?|a partir du|a compter du|des le)\s+/.test(part) && date.test(part)) continue;
    if (extractStreetAddresses(parts[index]).length === 1 && /^(?:(?:the )?address is |(?:l')?adresse est |at |au )?\d/.test(part)) continue;
    return;
  }

  const french = /\bbacs?\b/.test(words[out]);
  const text = (fr: string, en: string) => french ? fr : en;
  const answers = analysis.extractedAnswers;
  const questions: PlannerQuestion[] = [];
  const ask = (id: string, label: string) => { questions.push({ id, label, type: "text", required: true }); };
  if (!confirmedDishwasherAddress("service_address", answers.service_address) && !extractStreetAddresses(analysis.sourceText).length) {
    ask("service_address", text("À quelle adresse se trouvent les bacs?", "What is the street address where the bins are kept?"));
  }
  const countValue = replyBinCount(fold(String(answers.bin_count ?? ""))) ?? source.match(sourceCount)?.[1];
  const count = countValue ? (countWords[countValue] ?? Number(countValue)) : undefined;
  if (!count) ask("bin_count", text("Combien de bacs de recyclage faut-il déplacer à chaque passage?", "How many recycling bins need moving each time?"));
  const storageFromRequest = [out, back].map(index => parts[index]).find(part => accessPlace.test(fold(part)));
  const storage = typeof answers.bin_storage_access === "string" ? answers.bin_storage_access.trim() : "";
  const accessKnown = /\b(?:unlocked|open access|no key|sans cle|non verrouill\w*|acces libre)\b/.test(source);
  if (!storage && (!storageFromRequest || !accessKnown)) ask("bin_storage_access", storageFromRequest
    ? text("Comment accéder au rangement indiqué pour les deux passages?", "How can the helper access the bin storage you mentioned on both visits?")
    : text("Où les bacs sont-ils rangés et comment accéder à cet endroit pour les deux passages?", "Where are the bins stored and how can the helper access that spot on both visits?"));
  const datedClause = words.find((part, index) => index !== check && date.test(part));
  const firstDate = [answers.bin_first_date, answers.schedule, datedClause].flatMap(value => typeof value === "string" ? fold(value).match(date)?.[0] ?? [] : [])[0];
  if (!firstDate) {
    ask("bin_first_date", text("À quelle date commence la série de collectes?", "What date should the first collection cycle start?"));
  }
  const windows = typeof answers.bin_visit_windows === "string" ? answers.bin_visit_windows.trim() : "";
  const requestedWindows = windows || (clock.test(words[out]) && clock.test(words[back])
    ? [parts[out], parts[back]].map(part => part.match(/(?:\b(?:by|before|after|between|from|avant|après|entre|de|à)\s+)(?=\d)[^.;]*$/i)?.[0] ?? part).join(" / ") : undefined);
  if (!requestedWindows) ask("bin_visit_windows", text(
    "Quelles plages d’accès conviennent pour sortir les bacs, puis repasser une fois la collecte terminée? Doneeo vérifiera l’horaire de collecte.",
    "What access windows work for putting the bins out and coming back after collection? Doneeo will check the collection timing.",
  ));

  const details = (items: (string | undefined)[]) => items.filter(Boolean).join(" ");
  const baseMinutes = Math.max(10, Math.ceil((count ?? 1) * 2 / 5) * 5);
  const subject = text("les bacs de recyclage", "the recycling bins");
  let setOut = text(`Sortir ${subject} et les placer au bord du trottoir avant la collecte.`, `Move ${subject} to the curb before collection.`);
  const returnToStorage = text(`Rentrer ${subject} après la collecte et les ramener à leur rangement sur place.`, `Return ${subject} to their on-site storage after collection.`);
  if (barrier >= 0) setOut += text(" Placer la barrière fournie par le client seulement si le passage est achalandé.", " Use the customer's barrier only if the walkway is busy.");
  const locationDetails = storage || storageFromRequest?.match(/(?:from|dans|depuis)\s+(.+?)(?:\s+(?:to the curb|au bord|au trottoir)\b|$)/i)?.[1];
  const planDetails = details([
    count ? text(`Nombre de bacs : ${count}.`, `Bin count: ${count}.`) : undefined,
    locationDetails && text(`Rangement et accès : ${locationDetails}`, `Storage and access: ${locationDetails}`),
    requestedWindows && text(`Plages d’accès proposées : ${requestedWindows}`, `Requested access windows: ${requestedWindows}`),
  ]);
  const equipment: EquipmentRequirement[] = [{ id: "curbside_bins", name: text("Bacs sur place", "Bins on site"), purpose: text("Sortir et rentrer les bacs sur place", "Set out and return the property's bins"), suppliedOnSite: true, required: true, rentalEstimate: 0 }];
  if (barrier >= 0) equipment.push({
    id: "safety_barrier", name: "Safety barrier kit", purpose: "Mark the walkway when busy using the customer's available barrier", suppliedOnSite: true, required: false, rentalEstimate: 0,
  });
  const phase = (id: string, label: string, minutes: number, dependencies: string[], field: boolean): TaskPrimitive => ({
    id, label, domain: field ? "transport_handling" : "organization", ...(field ? { itemId: "curbside_bins" } : { coordinatedByDoneeo: true, itemId: "collection_schedule" }),
    quantity: 1, unitMinutes: minutes, personMinutes: minutes, parallelizable: false,
    minimumCrew: 1, recommendedCrew: 1, qualification: "general_helper", dependencies,
  });
  const phases: TaskPrimitive[] = [];
  if (check >= 0) {
    const occasion = /\b(?:noel|christmas)\b/.test(words[check]) ? text("de Noël", "for Christmas") : text("du jour férié", "for the holiday");
    phases.push(phase("bin_collection_check", text(`Vérifier avec la municipalité l’horaire de collecte ${occasion} avant de fixer les heures des deux passages concernés.`,
      `Check the municipal collection schedule ${occasion} before fixing either attendance time for the affected cycle.`), 0, [], false));
  }
  phases.push(phase("bin_set_out", setOut, baseMinutes, phases.map(item => item.id), true));
  phases.push(phase("bin_return", details([returnToStorage, planDetails]), baseMinutes, ["bin_set_out"], true));
  return {
    taskDetails: phases.map(primitive => ({ primitive, phases: [primitive], requiresVehicle: false,
      resourceIds: primitive.id === "bin_set_out" ? equipment.map(item => item.id) : primitive.id === "bin_return" ? ["curbside_bins"] : [],
      completionGate: primitive.id === "bin_return" ? text("Effectuer le second passage une fois les bacs vidés. Confirmer leur remise au rangement.",
        "Attend again once collection has emptied the bins. Confirm they are back in storage.") : undefined })),
    visitSchedule: { visitsPerCycle: 2, firstDate, requestedWindows, attendancePhaseIds: ["bin_set_out", "bin_return"], returnCondition: text("Une fois les bacs vidés", "After the bins are emptied") },
    equipment, questions, routeNodes: [], items: [subject], localTaskModel: undefined,
  };
}
