import type { planCompoundHouseholdWork } from "./compound-household";
import { mixedItemHandoffs, requestedPlanOutcomes } from "./plan-scope";
import { confirmedNumberedStopAddress, extractStreetAddresses, type EquipmentRequirement, type PlannerAnalysis, type PlannerQuestion, type TaskPrimitive } from "./planner";

type Answers = PlannerAnalysis["extractedAnswers"];
const names: Record<string, string> = { sofa: "sofa", refrigerator: "fridge", television: "TV", mattress: "mattress" };
const shared = "At the first delivery address";
const separate = "At a different address";
const access = /\b(?:stairs?|staircase|flights?|steps?|elevator|lift|ground floor|floor|step[- ]free|escaliers?|étage|ascenseur|rez-de-chaussée)\b/i;

export function transferRequest(source: string) {
  if (!/\b(?:sofa|sectional|couch|divan|canap[eé]|fridge|refrigerator|frigo|r[eé]frig[eé]rateur|tv|television|mattress)\b/i.test(source)) return;
  const outcomes = requestedPlanOutcomes(source);
  if (!mixedItemHandoffs(outcomes) || !outcomes.every(o => Object.hasOwn(names, o.itemIds[0]))) return;
  const items = [outcomes[0].itemIds[0], outcomes[2].itemIds[0]];
  const places = outcomes.map((o, i) => {
    // An implicit pickup and delivery can come from one clause. A destination
    // in that clause is never evidence of the pickup address.
    if (i % 2 === 0 && o.clause === outcomes[i+1].clause) return "";
    return extractStreetAddresses(o.clause)[0] || "";
  });
  // Scope measurements to the item being moved. A sofa's dimensions never
  // answer the fridge question, even if both loads use the same vehicle.
  const sizes = items.map((id, i) => {
    const text = outcomes.slice(2*i, 2*i+2).map(o => o.clause).join(" ");
    const measured = /\b\d+(?:[.,]\d+)?[ -]?(?:inches?|in|cm|ft|feet|pouces?)\b|\b\d+["″]/i;
    const seats = /\b(?:one|two|three|four|five|un|deux|trois|quatre|[1-9])[ -]?(?:seat(?:er)?s?|places?)\b/i;
    return (id === "sofa" && seats.test(text)) || measured.test(text);
  });
  return { items, places, sizes };
}
type Transfer = NonNullable<ReturnType<typeof transferRequest>>;

function value(a: Answers, key: string) {
  return typeof a[key] === "string" ? a[key].trim() : "";
}
function address(raw: string) {
  const street = raw.replace(/^(?:at|from|à)\s+/i, "").split(/(?:[,;]\s*|\s+[-–]\s+|\s+)(?=(?:(?:\d+\s*(?:st|nd|rd|th|e)|first|second|third|no|only|with|one|two|three)\s+){0,2}(?:stairs?|staircase|flights?|steps?|elevator|ground floor|floor|step[- ]free|escaliers?|étage|ascenseur|rez-de-chaussée)\b)/i)[0];
  return confirmedNumberedStopAddress(street) || "";
}
const key = (s: string) => s.toLowerCase().replace(/[.,]/g, "").replace(/\s+/g, " ").trim();

function routeFor(pair: Transfer, a: Answers) {
  const [first, second] = pair.items.map(id => names[id]);
  const [start, middle, other, end] = pair.places;
  const stop = (id: string) => address(value(a, id));
  const firstFrom = stop("stop_1_address") || stop("route_handoff_1_address") || start;
  const firstTo = stop("stop_2_address") || stop("route_handoff_2_address") || middle;
  const last = stop("stop_3_address") || end;
  const alternate = stop("route_handoff_2_address");
  const origin = stop("second_pickup_address") || stop(second === "fridge" ? "fridge_location" : "second_item_location") || other;
  const choice = value(a, "second_pickup_location");
  const from = choice === shared ? firstTo : origin;
  const conflict = alternate && firstTo && key(firstTo) !== key(alternate);
  const choices: string[] = [];
  if (conflict) {
    // Legacy drafts stored both a global stop order and a two-stop route for
    // just the first item. Preserve the access facts belonging to each site.
    if (last && key(last) === key(alternate)) {
      const site = (s: string, n: number) => {
        const description = [s, value(a, "stop_" + n + "_access")].filter(Boolean).join(" · ");
        return description.length <= 105 ? description : "Stop " + n + " · " + s.slice(0, 90) + "…";
      };
      const b = site(firstTo, 2), c = site(last, 3);
      choices.push("Deliver the " + first + " and collect the " + second + " at " + b + " → deliver the " + second + " to " + c,
        "Deliver the " + first + " and collect the " + second + " at " + c + " → deliver the " + second + " to " + b);
    } else choices.push("First address · " + firstTo.slice(0, 260), "Second address · " + alternate.slice(0, 260));
    choices.push("A different route");
  }
  const same = !!from && key(firstTo) === key(from);
  const complete = !!(firstFrom && firstTo && from && last && !conflict &&
    key(firstFrom) !== key(firstTo) && key(from) !== key(last));
  return { firstFrom, firstTo, from, last, same, complete, choices, alternate };
}

// Reconcile aliases at the write boundary. Never let a stale AI snapshot
// reintroduce a discarded address after the customer chooses the route.
export function resolveTransferAnswers(pair: Transfer, a: Answers, submitted: Answers) {
  for (const id of ["stop_1_address", "stop_2_address", "stop_3_address", "second_pickup_address"]) {
    const raw = value(a, id);
    if (!Object.hasOwn(a, id)) continue;
    const place = address(raw);
    if (!place) {
      if (Object.hasOwn(submitted, id)) return "Please include the street number and street name for this stop.";
      delete a[id];
      continue;
    }
    a[id] = place;
    if (access.test(raw)) a[id.replace(/address$/, "access")] = raw.replace(place, "").replace(/^[ ,;–-]+/, "") || raw;
  }
  if (Object.hasOwn(submitted, "second_pickup_location")) {
    if (![shared, separate].includes(value(a, "second_pickup_location"))) return "Choose where the second item will be collected.";
    delete a.second_pickup_address;
    delete a.second_pickup_access;
  }
  const route = routeFor(pair, a);
  if (Object.hasOwn(submitted, "route_review")) {
    const index = route.choices.indexOf(value(a, "route_review"));
    if (index < 0) return "Please select a current route option.";
    const reversed = route.last && key(route.last) === key(route.alternate);
    if (index === 2) {
      for (const id of ["stop_2_address", "stop_3_address", "stop_2_access", "stop_3_access", "second_pickup_location", "second_pickup_address", "second_pickup_access"]) delete a[id];
    } else if (reversed) {
      if (index === 1) {
        for (const suffix of ["address", "access", "floor", "elevator", "vehicle_access"]) {
          const b = "stop_2_" + suffix, c = "stop_3_" + suffix;
          const old = a[b];
          if (a[c] !== undefined) a[b] = a[c]; else delete a[b];
          if (old !== undefined) a[c] = old; else delete a[c];
        }
      }
      a.second_pickup_location = shared;
      delete a.second_pickup_address;
    } else if (index === 1) {
      a.stop_2_address = route.alternate;
      delete a.stop_2_access;
    }
    if (reversed || index === 2) {
      delete a.fridge_location;
      delete a.second_item_location;
      delete a.destination_floor;
    }
    delete a.route_handoff_2_address;
    delete a.route_review;
  }
  const { firstFrom, firstTo, from, last, choices } = routeFor(pair, a);
  if (choices.length) return;
  if (firstFrom && key(firstFrom) === key(firstTo)) {
    if (submitted.stop_2_address || submitted.stop_1_address) return "The first delivery needs a different address or unit from its pickup.";
    delete a.stop_2_address;
  }
  if (from && key(from) === key(last)) {
    if (submitted.stop_3_address || submitted.second_pickup_address || submitted.second_pickup_location)
      return "The second delivery needs a different address or unit from its pickup.";
    delete a.stop_3_address;
  }
}

export function planTransfers(analysis: PlannerAnalysis, catalog: Record<string, EquipmentRequirement>): ReturnType<typeof planCompoundHouseholdWork> {
  const pair = transferRequest(analysis.sourceText);
  if (!pair) return;
  const a = analysis.extractedAnswers;
  const [first, second] = pair.items.map(id => names[id]);
  const { firstFrom, firstTo, from, last, same, complete, choices } = routeFor(pair, a);
  const questions: PlannerQuestion[] = [];
  function ask(step: number, id: string, label: string, help?: string, options?: string[]) {
    if (value(a, id)) return;
    questions.push({ id, label, help, type: options ? "choice" : "text", required: true, options,
      taskBlockId: "task_" + step + "_transport_handling" });
  }
  const addressHelp = "Include the street number, city and unit. Add the floor and stairs or elevator if you know them.";
  if (choices.length) {
    ask(1, "route_review", "I have two different addresses for the " + first + " delivery. Which route is right?",
      "The " + first + " pickup stays the same. You can also enter a different route.", choices);
  } else {
    if (!firstFrom) ask(1, "stop_1_address", "Where should we collect the " + first + "?", addressHelp);
    if (!firstTo) ask(2, "stop_2_address", "Where should we deliver the " + first + "?", addressHelp);
    if (!from) {
      if (a.second_pickup_location === separate) ask(3, "second_pickup_address", "Where should we collect the " + second + "?", addressHelp);
      else ask(3, "second_pickup_location", "Is the " + second + " at the " + first + " delivery address?", firstTo, [shared, separate]);
    }
    if (!last) ask(4, "stop_3_address", "Where should we deliver the " + second + "?", addressHelp);
    const path = (step: number, id: string, place: string, title: string) => {
      if (!place || access.test(place) || a[id + "_floor"] && a[id + "_elevator"] !== undefined) return;
      ask(step, id + "_access", "Are there stairs or an elevator at the " + title + "?",
        place + " · Include the floor and any tight turns. If unsure, say so and we’ll flag it for checking.");
    };
    path(1, "stop_1", firstFrom, first + " pickup");
    path(2, "stop_2", firstTo, first + " delivery" + (same ? " and " + second + " pickup" : ""));
    if (!same) path(3, "second_pickup", from, second + " pickup");
    path(4, "stop_3", last, second + " delivery");
    for (const [i, item] of pair.items.entries()) {
      const step = 1 + 2*i;
      const hint = item === "sofa" ? "The number of seats and whether it comes apart are enough."
        : item === "refrigerator" ? "A model or approximate width is enough." : "An estimate is fine.";
      if (!pair.sizes[i]) ask(step, item + "_details", "What size is the " + names[item] + "?", hint + " If unknown, we’ll check before loading.");
      if (item === "refrigerator") {
        ask(step, "refrigerator_condition", "Will the fridge be ready to move?", undefined,
          ["Used and disconnected", "New and boxed", "New but unboxed", "Disconnection still needed"]);
        ask(step+1, "refrigerator_destination_scope", "What should we do with the fridge at delivery?", undefined,
          ["Place only", "Place, level and connect power", "Water connection or other installation needed"]);
      }
    }
  }

  const routeNodes: PlannerAnalysis["routeNodes"] = complete
    ? (same ? [firstFrom, firstTo, last] : [firstFrom, firstTo, from, last]).map(location => ({ location, actions: [] }))
    : [];
  const resourceIds = ["vehicle", "straps", "blankets", "dolly", "ppe"];
  if (pair.items.includes("refrigerator") && /level/i.test(value(a, "refrigerator_destination_scope"))) resourceIds.push("level");
  const phases: TaskPrimitive[] = [];
  const taskDetails = [0,1,2,3].map(i => {
    const itemId = pair.items[Math.floor(i / 2)];
    const pickup = i % 2 === 0;
    const workAction = pickup ? "pickup" : "delivery";
    const locationIndex = same && i >= 2 ? i-1 : i;
    const fridge = itemId === "refrigerator";
    const power = fridge && /connect power/i.test(value(a, "refrigerator_destination_scope"));
    const label = (pickup ? "Pick up the " : "Deliver the ") + names[itemId]
      + (fridge && pickup ? " and secure it upright" : power ? ", level it and connect power when ready" : "");
    if (complete) routeNodes[locationIndex].actions.push(label);
    const minutes = fridge ? 35 : 25;
    const primitive: TaskPrimitive = {
      id: "transfer_" + itemId + "_" + workAction, label, domain: "transport_handling",
      workAction, itemId, ...(complete ? { locationIndex } : {}),
      quantity: 1, unitMinutes: minutes, personMinutes: 2*minutes, parallelizable: false,
      minimumCrew: 2, recommendedCrew: 2, qualification: "skilled_executor",
      dependencies: i ? [phases[i-1].id] : [],
    };
    phases.push(primitive);
    const completionGate = pickup
      ? "Confirm release, dimensions, weight, stairs and doorway clearance at both ends before loading. Get approval before removing doors or handles."
        + (fridge ? " Confirm disconnection and protect the fridge during upright transport." : "")
      : "Verify placement and condition with the recipient." + (power ? " Follow manufacturer settling instructions and use a suitable existing outlet only." : "");
    return { primitive, phases: [primitive], completionGate, resourceIds, requiresVehicle: true };
  });
  return { taskDetails, equipment: resourceIds.map(id => catalog[id]).filter(Boolean), questions, routeNodes,
    items: [first, second], localTaskModel: undefined };
}
