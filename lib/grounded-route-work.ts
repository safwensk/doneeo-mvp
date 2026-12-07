import type { planCompoundHouseholdWork } from "./compound-household";
import { requestedPlanOutcomes } from "./plan-scope";
import { confirmedDishwasherAddress, extractStreetAddresses, type EquipmentRequirement, type PlannerAnalysis, type PlannerQuestion, type TaskPrimitive } from "./planner";

type RouteTask = {
  label: string;
  place: string;
  stop: number;
  action: "pickup" | "delivery";
};

const fold = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/’/g, "'");
const handoffPlace = /\s+(?:at|from|to|in|[àa]|au|aux|chez|vers)\s+(.+)$/i;
const returnWork = /^(?:(?:me|nous|les?)\s+)?(?:bring back|deliver back|ramen\w*|rapport\w*)\b/;

export const groundedRouteAddressId = /^route_handoff_[1-5]_address$/;

export function planGroundedRouteWork(
  analysis: PlannerAnalysis,
  catalog: Record<string, EquipmentRequirement>,
): ReturnType<typeof planCompoundHouseholdWork> {
  if (analysis.handlingAndDelivery) return;
  const [pickup, dropoff, ...after] = requestedPlanOutcomes(analysis.sourceText);
  if (pickup?.action !== "pickup" || dropoff?.action !== "delivery"
    || !after.length || after.length > 3 || after.some(outcome => outcome.action !== "delivery")) return;
  const source = fold(analysis.sourceText);
  if (/\b(?:same (?:building|property|address)|meme (?:batiment|propriete|adresse))\b/.test(source)) return;
  const french = /\b(?:peux-tu|pourrais-tu|recuper\w*|ramass\w*|depos\w*|rapport\w*)\b/.test(source);
  const laundry = after.length === 1 && returnWork.test(fold(after[0].clause))
    && /\b(?:laundromat|laundry|buanderie|linge|lavage)\b/.test(source)
    && /\b(?:laundromat|buanderie)\b/.test(fold(dropoff.clause));
  const bulky = /\b(?:workbenches|etablis|desks|bureaux|tables|furniture|meubles)\b/.test(fold(pickup.clause));
  if (!laundry && !bulky) return;
  const crew = laundry ? 1 : 2;
  const questions: PlannerQuestion[] = [];
  const ask = (id: string, label: string) => {
    if (!analysis.extractedAnswers[id]) questions.push({ id, label, type: "text", required: true });
  };
  const drying = analysis.sourceText.match(/(?:no hot drying|(?:do not|don't) (?:use )?(?:heat|hot drying)|pas de s[ée]chage chaud)[^.!?;]*/i)?.[0];
  let route: RouteTask[];
  if (laundry) {
    const reception = french ? "l’entrée du client" : "the customer’s entrance";
    const laundromat = french ? "la buanderie" : "the laundromat";
    route = [
      { label: french ? "Ramasser les sacs de lavage à l’entrée" : "Collect the laundry bags at the entrance", place: reception, stop: 1, action: "pickup" },
      { label: (french ? "Déposer le linge sale à la buanderie" : "Drop off the laundry at the laundromat")
        + (drying ? ` — ${drying}` : ""), place: laundromat, stop: 2, action: "delivery" },
      { label: french ? "Rapporter le linge plié à l’entrée du client" : "Bring back the folded laundry to the customer’s entrance", place: reception, stop: 1, action: "delivery" },
    ];
    ask("laundry_service_handoff", french
      ? "La buanderie lave-t-elle et plie-t-elle le linge, ou faut-il prévoir ce service avec la collecte?"
      : "Does the laundromat wash and fold the laundry, or should that service be included with the pickup?");
  } else {
    const stops = [pickup, dropoff, ...after];
    const places = stops.map(outcome => outcome.clause.match(handoffPlace)?.[1].trim());
    if (places.some(place => !place) || new Set(places.map(place => fold(place ?? ""))).size !== places.length) return;
    route = stops.map((outcome, index) => ({
      label: outcome.clause,
      place: places[index]!,
      stop: index + 1,
      action: index === 0 ? "pickup" : "delivery",
    }));
    ask("route_load_fit", french
      ? "Quelles sont les dimensions et le poids approximatifs des articles, et y a-t-il des escaliers à l’un des arrêts?"
      : "What are the approximate dimensions and weights of the items, and are there stairs at any stop?");
  }

  const addresses = new Map<number, string>();
  for (const task of route) {
    if (addresses.has(task.stop)) continue;
    const id = `route_handoff_${task.stop}_address`;
    const address = confirmedDishwasherAddress("service_address", analysis.extractedAnswers[id])
      || extractStreetAddresses(task.place)[0] || "";
    addresses.set(task.stop, address);
    if (!address) questions.push({ id, type: "text", required: true, label: french
      ? `Quelle est l’adresse civique pour cet arrêt : ${task.place}?`
      : `What is the street address for this stop: ${task.place}?` });
  }
  const completeRoute = [...addresses.values()].every(Boolean);
  const routeNodes = completeRoute ? route.map(task => ({
    location: addresses.get(task.stop)!,
    actions: [task.label],
  })) : [];
  questions.push(...analysis.questions.filter(question => /^(?:schedule|preferred_visits|deadline|frequency)$/.test(question.id)));
  if (!analysis.scheduleWindow && !questions.some(question => /^(?:schedule|preferred_visits)$/.test(question.id))) {
    ask("schedule", french ? "Quelle date et quelle plage horaire faut-il prévoir?" : "What date and time window should Doneeo plan for?");
  }
  const resourceIds = laundry ? ["ppe"] : ["vehicle", "straps", "blankets", "dolly", "ppe"];
  const taskDetails = route.map((task, index) => {
    const minutes = laundry ? 15 : 25;
    const primitive: TaskPrimitive = {
      id: `route_handoff_${index + 1}`, label: task.label, domain: "transport_handling",
      workAction: task.action, ...(completeRoute ? { locationIndex: index } : {}),
      quantity: 1, unitMinutes: minutes, personMinutes: minutes * crew, parallelizable: false,
      minimumCrew: crew, recommendedCrew: crew, qualification: crew > 1 ? "skilled_executor" : "general_helper",
      dependencies: index > 0 ? [`route_handoff_${index}`] : [],
    };
    return { primitive, phases: [primitive], completionGate: undefined, resourceIds, requiresVehicle: !laundry };
  });
  return {
    taskDetails, equipment: resourceIds.map(id => catalog[id]).filter(Boolean), questions, routeNodes,
    items: laundry ? ["laundry bags"] : [pickup.clause], localTaskModel: undefined,
  };
}
