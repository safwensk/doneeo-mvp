import { confirmedDishwasherAddress, extractScheduleWindow, normalizeIntakeForInference, type EquipmentRequirement, type JobIntelligence, type PlannerAnalysis, type PlannerQuestion, type TaskPrimitive } from "./planner";
import { customerParticipationFromText, normalizeCustomerParticipationAnswer } from "./customer-participation";
import { hasClearLevelCarryPath, hasKnownLimitedWeight, taskHelpAnswerKey } from "./task-participation";

export type HandlingAndDelivery = {
  onsiteAddress: string;
  pickupHint: string;
  deliveryHint: string;
};

const localBlock = "onsite_handling";
const deliveryBlock = "item_delivery";
const localHelpKey = taskHelpAnswerKey(localBlock);
const screenDimension = /\b(\d{2,3})\s*(?:[- ]?(?:inch(?:es)?|in)\b|pouces?\b|")/i;
const itemWeight = /\b\d+(?:[.,]\d+)?\s*(?:kg|lbs?|pounds?)\b/i;

function screenedSize(value: unknown) {
  return String(value ?? "").match(screenDimension)?.[1];
}

function answeredText(value: unknown) {
  return typeof value === "string" && value.trim().length > 0;
}

export const handlingDeliveryAddressIds = ["onsite_address", "pickup_address", "delivery_address"] as const;
export function confirmedHandlingDeliveryAddress(id: typeof handlingDeliveryAddressIds[number], value: unknown) {
  const street = confirmedDishwasherAddress("service_address", value);
  if (street || id !== "pickup_address" || typeof value !== "string") return street;
  // A branch can identify a public pickup. A city or a private seller does not.
  return /\b(?:Costco|IKEA|Walmart|Home Depot|Rona)\s+[\p{L}\p{N}]/iu.test(value)
    ? confirmedDishwasherAddress("pickup_address", value) : "";
}

function parseFrenchHandlingAndDelivery(source: string) {
  const boundary = /\b(?:then|pis\s+(?=(?:faut|il faut|je veux|r[ée]cup[ée]rer|ramasser|aller chercher)\b))\s*/i.exec(source);
  if (!boundary) return;
  const local = source.slice(0, boundary.index).trim();
  const delivery = source.slice(boundary.index + boundary[0].length).trim();
  const movement = local.match(
    /\b(?:bouger|d[ée]plac(?:er|e|ez)|port(?:er|e|ez)|transport(?:er|e|ez))\s+(?:(?:un|le|mon|notre|ma|la)\s+)?(?<item>sofa|canap[ée]|divan|fauteuil|commode|table)\s+(?:(?:du|de (?:la|mon|ma))\s+(?<origin>salon|salle de s[ée]jour|bureau|chambre|garage|sous-sol)\s+(?:au|[aà] (?:la|mon|ma))\s+(?<destination>salon|salle de s[ée]jour|bureau|chambre|garage|sous-sol)|d['’]une pi[eè]ce [aà] l['’]autre)\b/iu,
  );
  if (!movement?.groups) return;
  const transfer = delivery.match(
    /^(?:(?:il\s+)?faut\s+|je\s+(?:veux|voudrais)\s+|peux-tu\s+)?(?:aller\s+)?(?:ramasser|r[ée]cup[ée]rer|chercher|prendre|pick\s*up)\s+(?:(?:une?|la|le|ma|mon|notre)\s+)?(?:t[ée]l[ée](?:vision)?|tv|[ée]cran)(?:\s+(?:de\s+)?\d{2,3}\s*pouces?)?\s+(?:chez|du|au|[aà]|de|from|in|at)\s+(?<pickup>.+?)[,\s]+(?:pis|puis|then|et|and)\s+(?:l[ae]\s+|l['’])?(?:livrer|porter|amener|apporter|deliver)(?:\s+(?:it|la|le))?\s+(?:[aà]|vers|au|chez|to)\s+(?<dropoff>[^,;.!?]+)(?<tail>.*)$/iu,
  );
  if (!transfer?.groups) return;
  // The specialized plan has three phases. Any additional outcome stays
  // with the general planner so this parser cannot silently drop it.
  if (/\b(?:then|pis|et|also|next)\s+(?:il faut\s+|faut\s+)?(?:laver|nettoyer|installer|monter|ramasser|livrer|peindre|r[ée]parer|jeter|move|clean|install|repair|carry)\b/i.test(transfer.groups.tail)) return;
  const pickupHint = transfer.groups.pickup.replace(/^(?:un |le |une |la )?(?:vendeu[rs][e]?|particulier)\s+[aà]\s+/i, "").trim();
  const deliveryHint = transfer.groups.dropoff.trim();
  const roomLabels: Record<string, string> = {
    "salon": "the living room", "salle de séjour": "the living room", "salle de sejour": "the living room",
    "bureau": "the office", "chambre": "the bedroom", "garage": "the garage", "sous-sol": "the basement",
  };
  const origin = roomLabels[movement.groups.origin?.toLowerCase() ?? ""];
  const destination = roomLabels[movement.groups.destination?.toLowerCase() ?? ""];
  const localPath = origin && destination ? " from " + origin + " to " + destination : " from one room to another";
  const localNames: Record<string, string> = { fauteuil: "armchair", commode: "dresser", table: "table" };
  const localItem = localNames[movement.groups.item.toLowerCase()] ?? "sofa";
  return { local, delivery, tv: true, localItem, deliveredItem: "TV", localPath, pickupHint, deliveryHint };
}

function parseHandlingAndDelivery(sourceText: string) {
  const source = normalizeIntakeForInference(sourceText)
    .replace(/\bform\b(?=\s+(?:one room|the |[a-z]+\s+to\b))/gi, "from")
    .replace(/\benjou\b/gi, "Anjou")
    .replace(/\b(?:sherbook|sherbrook)\b/gi, "Sherbrooke");
  const french = parseFrenchHandlingAndDelivery(source);
  if (french) return french;
  // Split off the first transfer, keeping “pick up … and deliver it” together.
  const boundary = /\s*[,.;]?\s*(?:\b(?:and\s+then|then|after\s+(?:that|this)|afterwards|followed\s+by)\b|\band\s+(?=(?:take|bring|transport|deliver|pick\s*up|collect)\b))\s*/i.exec(source);
  if (!boundary || /\b(?:install|mount|assemble|repair|dispose|recycle)\b/i.test(source)) return;
  const local = source.slice(0, boundary.index).trim();
  const delivery = source.slice(boundary.index + boundary[0].length).trim();
  const items = /\b(?:couch|sofa|loveseat|armchair|dresser|desk|table|boxes)\b/i;
  const movement = local.match(/\b(?:mov(?:e|ing)|carr(?:y|ying)|shift(?:ing)?|relocat(?:e|ing))\s+(?:(?:a|the|my|our|this)\s+)?(?<item>(?:\d+\s+)?(?:couch|sofa|loveseat|armchair|dresser|desk|table|boxes))\b(?<details>.*)/i);
  if (!movement?.groups || !/\b(?:room|bedroom|living room|basement|upstairs|downstairs|garage|same (?:floor|level))\b/i.test(local)) return;
  const positions = movement.groups.details.match(/\bfrom\s+([^,;]+?)\s+(?:in)?to\s+(?:the\s+)?([^,;]+?)(?=\s+(?:at|no stairs|on the same)\b|$)/i);
  if (items.test(movement.groups.details)) return;
  const transferText = delivery.replace(/^(?:please\s+)?(?:(?:I\s+(?:also\s+)?(?:need|want|would like)|I['’]d like|can you|could you|would you)\s+)?(?:(?:someone|somebody|you|Doneeo|a helper)\s+to\s+)?(?:to\s+)?/i, "");
  const transfer = transferText.match(/^(?:take|bring|transport|deliver|pick\s*up|collect|move)\s+(?:(?:a|the|my|our|this)\s+)?(?<item>(?:\d{2,3}[- ]?(?:inch|in\.?|")\s+)?(?:tv|television|monitor|sofa|couch|table|dresser|boxes))\s+(?:from|in|at)\s+(?<pickup>.+?)(?:\s+to\s+|\s*,?\s+(?:and(?:\s+then)?|then)\s+(?:(?:deliver|bring|take)(?:\s+(?:it|them))?|drop(?:\s+(?:it|them))?\s+off)\s+(?:to|in|at)\s+)(?<delivery>.+)$/i);
  if (!transfer?.groups || /\b(?:and|then|also|next|plus)\s+(?:move|take|deliver|pick|bring|clean|paint|carry|organize|fix|replace|wash|load|unload|trim|remove)\b/i.test(transfer.groups.delivery)) return;
  const tv = /\b(?:tv|television|monitor)\b/i.test(transfer.groups.item);
  const deliveredItem = transfer.groups.item.replace(/\btv\b/gi, "TV");
  return {
    local, delivery, tv, localItem: movement.groups.item.toLowerCase(), deliveredItem,
    localPath: positions ? ` from ${positions[1].trim()} to ${positions[2].trim()}` : " within the property",
    pickupHint: transfer.groups.pickup.trim(),
    deliveryHint: transfer.groups.delivery.split(/;|[.!?]\s+(?=(?:the|it|there|we|i|please)\b)|[,\s]+(?:tomorrow|today|on (?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|at \d{1,2}:\d{2})\b/i)[0].replace(/[.!?]+$/, "").trim(),
  };
}

export function enrichHandlingAndDelivery(analysis: PlannerAnalysis): PlannerAnalysis | undefined {
  const scope = parseHandlingAndDelivery(analysis.sourceText);
  if (!scope) return;
  const answers = { ...analysis.extractedAnswers };
  const exactAddress = (value: unknown) => confirmedDishwasherAddress("service_address", value);
  const onsiteAddress = exactAddress(answers.onsite_address) || exactAddress(scope.local.match(/(?:\bat|à)\s+(\d[^.;!?]+)/i)?.[1]);
  const pickup = confirmedHandlingDeliveryAddress("pickup_address", answers.pickup_address) || confirmedHandlingDeliveryAddress("pickup_address", scope.pickupHint);
  const delivery = exactAddress(answers.delivery_address) || exactAddress(scope.deliveryHint);
  const onsiteAccess = scope.local.match(/\b(?:no stairs|same (?:floor|level)|level path|upstairs|downstairs|\d+ flights? of stairs)\b/i)?.[0];
  const sameFloor = /\b(?:m[êe]me (?:[ée]tage|niveau)|sans escalier)\b/i.test(scope.local);
  const screenSize = screenedSize(scope.delivery);
  const inlineWeight = scope.tv ? scope.delivery.match(/\b(?:tv|television|screen|t[ée]l[ée]|[ée]cran|it|elle)\s+(?:weighs?|p[èe]se)\s+(?:about |environ )?(\d+(?:[.,]\d+)?\s*(?:kg|lbs?|pounds?))\b/i)?.[1] : undefined;
  const packaged = /\b(?:in (?:its (?:original )?|the original )box|(?:originally |already )?boxed|in its packaging|dans sa bo[îi]te d['’]origine)\b/i.test(scope.delivery);
  const unpackaged = /\b(?:unboxed|not boxed|not in (?:its|the) (?:original )?box|without (?:its|a) box|sans (?:sa |la )?bo[îi]te|(?:n['’]a|a) (?:pas|plus|pu) (?:sa|de) bo[îi]te)\b/i.test(scope.delivery);
  if (onsiteAddress) answers.onsite_address = onsiteAddress;
  if (pickup) answers.pickup_address = pickup;
  if (delivery) answers.delivery_address = delivery;
  if (onsiteAccess && !answers.handling_access) answers.handling_access = onsiteAccess;
  if (sameFloor && typeof answers.handling_access === "string" && !/\bsame (?:floor|level)\b/i.test(answers.handling_access)) {
    answers.handling_access += " · Same floor";
  }
  if (screenSize && !answers.delivery_item_size) answers.delivery_item_size = screenSize + " inch";
  if (inlineWeight && !answers.delivery_item_weight && !itemWeight.test(String(answers.delivery_item_size ?? ""))) answers.delivery_item_weight = inlineWeight;
  if ((packaged || unpackaged) && answers.delivery_packaging === undefined) answers.delivery_packaging = !unpackaged;
  const localHelp = scope.local.split(/[.!?;\n]+/).some(statement =>
    !/\b(?:si|peut[ -][êe]tre|pas s[uû]r|[çc]a d[ée]pend)\b/i.test(statement)
    && /\bje\s+(?:peux|vais)\s+(?:tenir l['’]autre bout|(?:vous )?aider à (?:porter|soulever|d[ée]placer))\b/i.test(statement),
  );
  const localParticipation = normalizeCustomerParticipationAnswer(answers[localHelpKey])
    ?? customerParticipationFromText(scope.local)
    ?? (localHelp ? true : undefined)
    ?? normalizeCustomerParticipationAnswer(answers.customer_help);
  const customerCanHelp = localParticipation ?? null;
  if (localParticipation !== undefined) answers[localHelpKey] = localParticipation;
  const questions: PlannerQuestion[] = [];
  const ask = (id: string, label: string, block: string, help: string, type: PlannerQuestion["type"] = "text") => {
    const value = answers[id];
    if (typeof value !== "boolean" && !(typeof value === "string" && value.trim())) {
      questions.push({ id, label, type, help, taskBlockId: block, required: true });
    }
  };
  // Reject a locality-only answer as an exact address, while preserving the original hint.
  for (const [id, exact] of [["onsite_address", onsiteAddress], ["pickup_address", pickup], ["delivery_address", delivery]]) {
    if (!exact) delete answers[id];
  }
  ask("onsite_address", `What is the address for the ${scope.localItem} move?`, localBlock, "Include the building number and street.");
  ask("handling_access", `What is the carrying path for the ${scope.localItem}?`, localBlock, sameFloor
    ? "You confirmed the move stays on the same floor. Are there tight turns or narrow doors, or is the path clear?"
    : "Tell us about stairs, tight turns and narrow doors, or confirm a clear path on one level.");
  ask("handling_size_weight", `How large and heavy is the ${scope.localItem}?`, localBlock, "Include the approximate weight and whether it separates into lighter pieces.");
  if (customerCanHelp === null && /\b(?:help|assist|coup de main|aide|extra (?:pair of |set of )?hands?)\b/i.test(scope.local)) {
    ask(localHelpKey, `Would you like to help with the ${scope.localItem} move?`, localBlock, "Choose yes if you can be there to help with the indoor move. Doneeo still checks whether the carry is suitable for one helper and a customer.", "boolean");
  }
  ask("pickup_address", `What is the pickup address in ${scope.pickupHint}?`, deliveryBlock, `Enter the building number and street for the ${scope.deliveredItem} pickup, or the store and branch.`);
  ask("delivery_address", `What is the delivery address in ${scope.deliveryHint}?`, deliveryBlock, "Include the building number, street and unit if applicable.");
  if (scope.tv) {
    const sizeKnown = screenedSize(answers.delivery_item_size) || answeredText(answers.delivery_screen_size);
    const weightKnown = itemWeight.test(String(answers.delivery_item_size ?? "")) || answeredText(answers.delivery_item_weight);
    if (sizeKnown && !weightKnown) {
      ask("delivery_item_weight", "What is the approximate weight of the TV?", deliveryBlock, "Include kg or lb if you know the weight. You can also say it is unknown.");
    } else if (weightKnown && !sizeKnown) {
      ask("delivery_screen_size", "What is the TV screen size?", deliveryBlock, "Give the diagonal size in inches if known.");
    } else if (!sizeKnown && !weightKnown) {
      ask("delivery_item_size", `How large and heavy is the ${scope.deliveredItem}?`, deliveryBlock, "Give the screen size and an approximate weight if known.");
    }
  } else {
    ask("delivery_item_size", `How large and heavy is the ${scope.deliveredItem}?`, deliveryBlock, "Give the approximate dimensions and weight.");
  }
  if (scope.tv) ask("delivery_packaging", "Is the screen already in a fitted protective box?", deliveryBlock, "Doneeo can source a padded screen case if it is unpackaged.", "boolean");
  ask("delivery_pickup_access", "What is the carrying access at the pickup?", deliveryBlock, "Include floor, stairs or elevator, and loading access.");
  ask("delivery_dropoff_access", "What is the carrying access at delivery?", deliveryBlock, "Include floor, stairs or elevator, and unloading access.");
  const scheduleWindow = extractScheduleWindow(analysis.sourceText)
    || (typeof answers.schedule === "string" ? extractScheduleWindow(answers.schedule) : null) || analysis.scheduleWindow;
  if (!scheduleWindow) ask("schedule", "What date and time window should Doneeo plan for both tasks?", deliveryBlock, "Include any pickup deadline or fixed delivery window.");

  const tasks = [
    `Move the ${scope.localItem}${scope.localPath}`,
    `Pick up the ${scope.deliveredItem} in ${scope.pickupHint}`,
    `Deliver the ${scope.deliveredItem} to ${scope.deliveryHint}`,
  ];
  const routeNodes = [
    { location: pickup || scope.pickupHint, actions: [tasks[1]] },
    { location: delivery || scope.deliveryHint, actions: [tasks[2]] },
  ];
  const equipment: EquipmentRequirement[] = [
    { id: "blankets", name: "Moving blankets and surface protection", purpose: "Protect the item and the indoor carrying path", required: true, rentalEstimate: 12 },
    { id: "vehicle", name: "Suitable cargo vehicle", purpose: "Transport the delivery item securely", required: true, rentalEstimate: 85 },
    { id: "straps", name: "Cargo tie-downs", purpose: "Keep the item secure during transport", required: true, rentalEstimate: 10 },
  ];
  if (scope.tv && answers.delivery_packaging !== true) {
    equipment.push({ id: "screen_case", name: "Padded screen transport case", purpose: "Protect the unpackaged screen upright in the vehicle", required: true, rentalEstimate: 28 });
  }
  const intercity = /\bSherbrooke\b/i.test(scope.pickupHint + " " + scope.deliveryHint)
    && /\b(?:Anjou|Montr[eé]al)\b/i.test(scope.pickupHint + " " + scope.deliveryHint);
  const travelMinutes = intercity ? 120 : 45;
  return {
    ...analysis, category: "moving", title: `${scope.localItem[0].toUpperCase() + scope.localItem.slice(1)} move and ${scope.deliveredItem} delivery`,
    summary: `First move the ${scope.localItem} within the property. Then pick up the ${scope.deliveredItem} in ${scope.pickupHint} and deliver it to ${scope.deliveryHint} under the same order.`,
    safetyNote: "Check the indoor carry path and confirm the handling crew for each item. Protect and secure the delivery item before driving.",
    tasks, executionSteps: tasks, stops: routeNodes.map(node => node.location), routeNodes, questions, scheduleWindow,
    extractedAnswers: answers, equipment, items: [scope.localItem, scope.deliveredItem], customerCanHelp, preparation: [],
    skillRequirements: ["Safe furniture handling", "Fragile cargo handling and driving"],
    estimate: { ...analysis.estimate, travelMinutes, materialsSummary: equipment.map(item => item.name).join(", ") },
    understoodFacts: [
      `Room-to-room move: ${scope.localItem}${scope.localPath}${onsiteAddress ? ` at ${onsiteAddress}` : ""}`,
      ...(sameFloor ? ["The furniture move stays on the same floor"] : []),
      `Delivery: ${scope.deliveredItem} from ${pickup || scope.pickupHint} to ${delivery || scope.deliveryHint}`,
    ],
    handlingAndDelivery: { onsiteAddress, pickupHint: scope.pickupHint, deliveryHint: scope.deliveryHint },
  };
}

export function handlingDeliveryPhases(analysis: PlannerAnalysis) {
  const a = analysis.extractedAnswers;
  const help = normalizeCustomerParticipationAnswer(a[localHelpKey]) ?? normalizeCustomerParticipationAnswer(a.customer_help);
  const localSolo = help === true && Boolean(a.schedule || analysis.scheduleWindow)
    && hasClearLevelCarryPath(a.handling_access) && hasKnownLimitedWeight(a.handling_size_weight, 25)
    && !/\b(?:sleeper|sectional|oversized|awkward|fragile|valuable)\b/i.test(`${analysis.tasks[0]} ${a.handling_size_weight}`);
  const screenReply = String(a.delivery_screen_size ?? "").trim();
  const screenSize = Number(screenedSize(screenReply) || (/^\d{2,3}$/.test(screenReply) ? screenReply : screenedSize(a.delivery_item_size)));
  const weight = String(a.delivery_item_weight || a.delivery_item_size || "").replace(/(\d),(?=\d)/g, "$1.");
  const suitableScreen = a.delivery_packaging === true && screenSize > 0 && screenSize <= 43 && hasKnownLimitedWeight(weight, 18);
  const pickupSolo = suitableScreen && hasClearLevelCarryPath(a.delivery_pickup_access);
  const deliverySolo = suitableScreen && hasClearLevelCarryPath(a.delivery_dropoff_access);
  const carryMinutes = (access: unknown, ordinary: number) => /\b(?:stairs?|tight|narrow|remote)\b/i.test(String(access).replace(/\bno stairs?\b/gi, "")) ? ordinary + 10 : ordinary;
  const rows = [
    { id: "onsite_furniture_move", crew: 2, minutes: carryMinutes(a.handling_access, 25), resources: ["blankets"], role: "Furniture handling", completion: "Furniture is placed as requested and the carrying path is checked.", group: "in_home" as const },
    { id: "fragile_item_pickup", crew: pickupSolo ? 1 : 2, minutes: carryMinutes(a.delivery_pickup_access, 20), resources: ["vehicle", "straps", "screen_case"], role: "Pickup, condition check and loading", completion: "Confirm pickup authorization, record condition and secure the item for travel.", group: "transport" as const, action: "pickup" as const },
    { id: "fragile_item_delivery", crew: deliverySolo ? 1 : 2, minutes: carryMinutes(a.delivery_dropoff_access, 20), resources: ["vehicle", "screen_case"], role: "Unload and deliver", completion: "Check the delivered item’s condition and record receipt.", group: "transport" as const, action: "delivery" as const },
  ];
  const primitives: TaskPrimitive[] = rows.map((row, index) => ({
    id: row.id, label: analysis.tasks[index], quantity: 1, unitMinutes: row.minutes, personMinutes: row.minutes * row.crew,
    parallelizable: false, dependencies: index ? [rows[index - 1].id] : [], domain: "transport_handling",
    minimumCrew: row.crew, recommendedCrew: row.crew, qualification: "skilled_executor",
    locationIndex: index - 1, workAction: row.action,
  }));
  const workstreams: JobIntelligence["workstreams"] = rows.map((row, index) => ({
    id: row.id, sequence: index + 1, title: analysis.tasks[index], domain: "transport_handling", qualification: "skilled_executor",
    phaseIds: [row.id], resourceIds: row.resources.filter(id => analysis.equipment.some(item => item.id === id)),
    minimumCrew: row.crew, recommendedCrew: row.crew, likelyMinutes: row.minutes, rangeLow: Math.floor(row.minutes * .8), rangeHigh: Math.ceil(row.minutes * 1.4),
    completionGate: row.completion, serviceGroup: row.group, assignedRole: row.role, handoffRequired: false,
    ...(index === 0 && localSolo ? {
      customerContribution: {
        description: "Help the executor carry the furniture along the agreed clear, level path. The executor checks conditions and leads the move.",
        paidCrew: 1, paidMinutesSaved: row.minutes,
      },
    } : {}),
  }));
  const taskBlocks = [
    { id: localBlock, title: analysis.tasks[0], sequence: 1, workstreamIds: [rows[0].id] },
    { id: deliveryBlock, title: `Pickup and delivery · ${analysis.items[1]}`, sequence: 2, workstreamIds: rows.slice(1).map(row => row.id) },
  ];
  return { primitives, workstreams, taskBlocks, localSolo };
}
