import { revisePlanSource } from "./customer-plan-review";
import { confirmedNumberedStopAddress, type PlannerAnalysis, type PlannerQuestion } from "./planner";

type Facts = Record<string, string | boolean>;
type Edit = NonNullable<PlannerAnalysis["planEdits"]>[number];
export type Amendments = {
  additions: string[];
  corrections: Record<string, string>;
  pending: PlannerQuestion[];
  deliveryOrigin?: "local" | "external";
};
const action = /^(?:(?:please|also|then|after that|and|i need(?: someone)? to|can you|ensuite|aussi|puis|il faut)\s+)*(?:pick\s*up|carry|bring|move|deliver|remove|install|assemble|repair|mount|paint|clean|organize|wash|feed|walk|water|ramasser|livrer|porter|monter|installer|nettoyer|déplacer|transporter)\b/i;
const unknown = /^(?:unknown|not sure|unsure|i(?:'m| am) not sure|i do(?:n['’]t| not) know|je (?:ne )?sais pas|aucune idée|inconnu|n\/a)[.!? ]*$/i;
export function isUncertain(value: unknown) { return typeof value === "string" && unknown.test(value.trim()); }

const recovery: Record<string, string> = {
  sofa_details: "Can you check the seller’s listing for the couch dimensions or an approximate size and weight?",
  pickup_contact: "Can you coordinate the handoff yourself, or can the seller provide a contact method and pickup window?",
  stop_1_access: "Could the seller describe the path to the vehicle, including stairs, doors and loading access?",
  stop_2_access: "What can you verify about the route from parking to the final room, including stairs or elevator access?",
  schedule: "Which day or time window could work, even approximately?",
  handling_size_weight: "Can you estimate the heaviest item using its packaging, listing or contents?",
};

export function applyIntakeChanges(input: {
  original: string; previous: PlannerAnalysis | null; stored: Facts; submitted: Facts;
  edits: Edit[]; newEdit?: Edit;
}) {
  const { original, previous, stored, submitted, edits, newEdit } = input;
  const old = previous?.decisionState?.amendments;
  const updates: Amendments = structuredClone(old ?? { additions: [], corrections: {}, pending: [] });
  const answers: Facts = { ...stored, ...submitted };
  let recompute = false;
  const addQuestion = (id: string, label: string, help?: string, taskBlockId?: string) => {
    updates.pending = updates.pending.filter(q => q.id !== id);
    updates.pending.push({ id, label, type: "text", help, taskBlockId, required: true });
    delete answers[id];
    recompute = true;
  };
  const addWork = (clause: string) => {
    if (!updates.additions.includes(clause)) updates.additions.push(clause);
    recompute = true;
  };
  const offeredDolly = (line: string) => /\b(?:i|we)\s+(?:already )?(?:have|own|can provide) (?:my |a |our |the )?(?:hand truck|dolly)\b/i.test(line);
  const trackDolly = (line: string) => {
    answers.dolly_offer = line;
    const deliveryOnly = /\b(?:apartment|delivery|dropoff|destination|at home)\b/i.test(line);
    if (deliveryOnly) answers.dolly_delivery_only = true;
    else delete answers.dolly_delivery_only;
    delete answers.equipment_dolly;
    addQuestion("dolly_rating", "What type of dolly is it and what load rating is shown on its label?",
      "Please confirm the quantity, condition and where it will be available. Doneeo will cover any other stops.");
  };
  if (!previous && offeredDolly(original) && /move|transport|carry|bring|pick\s*up/i.test(original)) trackDolly(original);
  const addressChange = (line: string) => {
    const destination = line.match(/\b(?:change\s+(?:the\s+)?(?:delivery|drop[ -]?off|destination)(?: address)?\s+to|(?:new\s+)?delivery address (?:is|will be)|deliver (?:it )?instead to|nouvelle adresse de livraison)\s*[:–-]?\s*([^;\n]+)/i);
    const accessChange = /\b(?:elevator|lift|ascenseur)\b.{0,25}\b(?:broken|unavailable|out of service|panne|hors service)\b/i.test(line);
    if (!destination && !accessChange) return false;
    const pickup = !destination && /\b(?:seller|pickup)\b/i.test(line);
    const marketplaceSofa = /market\s*place|seller/i.test(original) && /sofa|couch|loveseat/i.test(original);
    const prefix = pickup ? "stop_1" : "stop_2";
    const id = marketplaceSofa || previous?.questions.some(q => q.id === prefix + "_address") || Object.hasOwn(answers, prefix + "_address")
      ? prefix + "_address" : pickup ? "pickup_address" : Object.hasOwn(answers,"service_address") ? "service_address" : "delivery_address";
    const accessId = marketplaceSofa ? prefix + "_access" : previous?.handlingAndDelivery
      ? pickup ? "delivery_pickup_access" : "delivery_dropoff_access" : prefix + "_access";
    if (destination) {
      for (const attr of ["floor", "elevator", "vehicle_access", "access"]) delete answers[prefix + "_" + attr];
    } else {
      updates.corrections[accessId] = line;
      answers[prefix + "_elevator"] = false;
    }
    delete answers[accessId];
    if (destination) {
      const [raw, ...rest] = destination[1].split(/\.\s+(?=(?:there|it|the|we|no|\d|access|stairs|ground|third|second)\b)/i);
      const address = raw.trim().replace(/[.!]$/, "");
      if (confirmedNumberedStopAddress(address)) {
        answers[id] = address;
        updates.corrections[id] = address;
        if (rest.length && /\b(?:stairs|flights|floor|elevator|steps|escaliers?)\b/i.test(rest.join(" "))) answers[accessId] = rest.join(" ");
      } else addQuestion(id, "What is the corrected delivery street address and city?");
    }
    if (!answers[accessId]) addQuestion(accessId, pickup
      ? "What is the new carrying path at pickup?"
      : "With the change, what is the route from the vehicle to the final room?", "Include floors, stairs, tight turns and parking.");
    recompute = true;
    return true;
  };

  for (const [id, value] of Object.entries(submitted)) {
    if (["dolly_delivery_only", "dolly_offer"].includes(id)) {
      if (Object.hasOwn(stored,id)) answers[id] = stored[id];
      else delete answers[id];
      continue;
    }
    const pending = updates.pending.find(q => q.id === id);
    if (!pending && ["replacement_scope", "change_details", "delivery_origin"].includes(id)) {
      if (Object.hasOwn(stored, id)) answers[id] = stored[id];
      else delete answers[id];
      continue;
    }
    updates.pending = updates.pending.filter(q => q.id !== id);
    if (typeof value !== "string") continue;
    const priorQuestion = previous?.questions.find(q => q.id === id);
    if (previous?.twoLegRoute && (id === "route_review" ||
      (/^(?:(?:stop_\d+|second_pickup)_access|(?:sofa|refrigerator|television|mattress)_details)$/.test(id) && isUncertain(value)))) continue;
    if (/access|fit|clearance/.test(id) && /(?:not sure|don['’]t know|unsure|unknown|ne sais pas).{0,70}(?:fit|elevator|stairs|door|passer|ascenseur)/i.test(value)) {
      addQuestion(id, "Can you verify the narrowest opening and the available clearance for the item?",
        "For an elevator, include the door width and cabin dimensions. If unavailable, keep this open for review.", priorQuestion?.taskBlockId);
      continue;
    }
    if (isUncertain(value) && (recovery[id] || pending || (priorQuestion?.type === "text" && /access|dimension|weight|handoff|contact|condition|clearance/.test(id)))) {
      addQuestion(id, recovery[id] || pending?.label || priorQuestion!.label,
        "An estimate or a description is fine. If this needs checking, confirm the detail with the person at the site before proceeding.", priorQuestion?.taskBlockId);
      continue;
    }
    if (id === "replacement_scope") {
      // This is an explicit replacement, including any additions made during intake.
      const retained = value.trim();
      if (retained.length < 4 || /^(?:yes|no|none|ok|nothing|non|oui)[.!]?$/i.test(retained)) {
        addQuestion(id, "Which tasks should remain? Please list the work to keep, in order.");
        continue;
      }
      updates.additions = [];
      delete answers.scope_details;
      delete answers.task_details;
      for (const key of Object.keys(answers)) {
        if (/^(?:equipment_|resource_|customer_help__)/.test(key)) delete answers[key];
        if (!/\b(?:boxes|boîtes)\b/i.test(retained) && /^handling_(?:origin|contents|size_weight|access|destination)$/.test(key)) delete answers[key];
        if (!/\b(?:mount|hang|shelves|fixer)\b/i.test(retained) && /^(?:wall_type|shelf_scope|mount_hardware_status|concealed_services)$/.test(key)) delete answers[key];
        if (!/\b(?:sofa|couch|divan)\b/i.test(retained) && /^sofa_/.test(key)) delete answers[key];
        if (!/\b(?:pick\s*up|deliver|bring|transport|ramasser|livrer)\b/i.test(retained) &&
            /^(?:stop_\d+_|route_handoff_|pickup_|delivery_)/.test(key)) delete answers[key];
      }
      answers[id] = retained;
      recompute = true;
      continue;
    }
    if (id === "change_details") {
      if (action.test(value)) addWork(value);
      else if (!addressChange(value)) addQuestion(id, "Which task should change, and what should we do instead?");
      delete answers[id];
      continue;
    }
    if (id === "scope_details" || id === "task_details") continue;
    // Keep the requested answer even when a second sentence changes the order.
    const parts = value.trim().split(/(?:[.;!?]\s+|,\s+(?=(?:also|then|actually|instead|aussi|ensuite)\b)|\s+(?=(?:and also|and then|also|et aussi|puis)\s+))/i);
    const kept: string[] = [];
    for (const [i, part] of parts.entries()) {
      if (id !== "dolly_rating" && offeredDolly(part) && previous?.equipment.some(item => item.id === "dolly")) {
        trackDolly(part);
        continue;
      }
      if ((i > 0 || /^(?:also|actually|instead|change|new delivery|aussi|ensuite)\b/i.test(part)) && addressChange(part)) continue;
      const extra = part.replace(/^(?:and |et )?(?:also|then|aussi|ensuite|puis),?\s+/i, "");
      // A load orientation is a handling requirement. An echoed task in a reply
      // is not a request for a second visit.
      const handling = id === "route_load_fit" && /^(?:transport(?:er)?|carry|porter|bring) (?:it |them |le |les )?(?:flat|upright|vertically|horizontally|à plat|debout|verticalement|horizontalement)\b/i.test(extra)
        && !/\b(?:to (?:a|the|another)|chez |jusqu|ensuite|afterwards|puis|another|second)\b/i.test(extra);
      const echo = previous?.operations?.rows.some(row => row.source.trim().toLowerCase() === extra.trim().toLowerCase())
        && !/\b(?:again|twice|repeat|encore|de nouveau|une autre fois)\b/i.test(value);
      if (echo || handling) { kept.push(part); continue; }
      if ((i > 0 || extra !== part) && action.test(extra) && !/^(?:bring|carry) (?:it|them) (?:through|via|up|down)\b/i.test(extra)) addWork(extra);
      else kept.push(part);
    }
    if (kept.length < parts.length) {
      if (kept.length) answers[id] = kept.join(". ");
      else if (Object.hasOwn(stored, id)) answers[id] = stored[id];
      else delete answers[id];
    }
    if (pending) recompute = true;
    if (typeof answers[id] === "string" && /^stop_\d+_access$/.test(id)
      && /\b(?:no stairs|step.free)\b/i.test(value) && /\b(?:one|two|three|four|\d+) (?:flights?|stairs?|steps?)\b/i.test(value)) {
      addQuestion(id, "You mentioned both step-free access and stairs. Which path will be available for this stop?",
        "Confirm whether any stairs remain on the carrying route.", priorQuestion?.taskBlockId);
    }
  }
  if (newEdit && !addressChange(newEdit.revision)) {
    if (/^(?:also|additionally|aussi)\b/i.test(newEdit.revision)) addWork(newEdit.revision);
    else if (/\b(?:remove (?:this|the) (?:step|task)|do not|don['’]t|cancel|leave it boxed|ne pas)\b/i.test(newEdit.revision)
      || newEdit.stepId !== "onsite_box_move" && /\binstead\b/i.test(newEdit.revision)) {
      // Do not turn a negative instruction into a positive keyword match.
      updates.corrections[newEdit.stepId] = newEdit.revision;
      addQuestion("replacement_scope", "What work should remain in the revised order?", "List the remaining tasks in order. We’ll check them again before you confirm.");
    }
  }
  if (answers.dolly_delivery_only && answers.dolly_rating) {
    // A delivery-side offer cannot remove the seller's supply or pickup trip.
    delete answers.equipment_dolly;
  }
  const confirmed = typeof answers.replacement_scope === "string" ? answers.replacement_scope : original;
  const base = [confirmed, answers.task_details, answers.scope_details, ...updates.additions].filter(s => typeof s === "string" && s.trim()).join("\n\n");
  let source = revisePlanSource(base, edits.filter(edit => updates.corrections[edit.stepId] !== edit.revision));
  // A destination alone is not evidence of an indoor move or of a pickup.
  if (/\b(?:dishwasher|fridge|washer|sofa|couch|television|tv|appliance)\b.{0,40}\bdelivered to\b/i.test(base)
    && !/\b(?:pick\s*up|from|already (?:here|onsite|on site))\b/i.test(base)) {
    if (answers.delivery_origin === "Pickup at another address") {
      const item = base.match(/\b(?:dishwasher|fridge|washer|sofa|couch|television|tv|appliance)\b/i)![0];
      source = "Pick up a " + item + " from the seller and deliver it to my home. " + base;
      updates.deliveryOrigin = "external";
    } else if (answers.delivery_origin === "Already at the property") updates.deliveryOrigin = "local";
    else {
      updates.pending = updates.pending.filter(q => q.id !== "delivery_origin");
      updates.pending.unshift({ id: "delivery_origin", type: "choice", required: true,
        label: "Is the item already on your property, or should Doneeo collect it somewhere else?",
        options: ["Pickup at another address","Already at the property"] });
    }
  }
  if (previous?.sourceText !== source && previous) recompute = true;
  return { source, answers, recompute, updates };
}

export function attachIntakeChanges(analysis: PlannerAnalysis, change: ReturnType<typeof applyIntakeChanges>): PlannerAnalysis {
  if (change.updates.additions.some(clause => /\b(?:boxes|boîtes)\b/i.test(clause)) && analysis.routeNodes.length > 1) {
    analysis = { ...analysis, questions: analysis.questions.map(q => q.id === "handling_origin"
      ? { ...q, label: "Are the boxes at the delivery address? Which room should we collect them from?",
        help: "If they’re elsewhere, include that pickup address so we can check the route." } : q) };
  }
  const { pending } = change.updates;
  if (!pending.length || !analysis.intelligence || analysis.rulesGate?.status === "blocked") return analysis;
  const questions = [...pending, ...analysis.questions.filter(q => !pending.some(p => p.id === q.id))];
  return { ...analysis, questions, planConfirmed: false,
    rulesGate: analysis.rulesGate && { ...analysis.rulesGate, status: "needs_information", summary: pending[0].label },
    intelligence: { ...analysis.intelligence, estimate: { ...analysis.intelligence.estimate, ready: false },
      unresolved: questions.filter(q => q.required !== false).map(q => q.label) } };
}
