import { isCompositeDishwasherRequest, marketplaceSofaIntake, type CustomerTaskBlock, type JobFact, type JobIntelligence, type PlannerAnalysis, type PlannerQuestion, type ResourceGap } from "./planner";
import { handlingDeliveryPhases } from "./handling-delivery";
import { tasksNeedingExecutionDetail, verifyPlanCoverage } from "./plan-scope";
import { isTaskHelpAnswer, planTaskParticipation } from "./task-participation";
import { recognizeHouseholdItems } from "./household-catalog";
import { onsiteContainerWork } from "./source-backed-work";
import { buildHouseholdWorkModel } from "./work-ontology";
import { explicitlyLicensedTrade, requestedCrew, requestedProviderTrades, staffTradeForTask, unrepresentedStaffing } from "./staffing-requirements";

function buildFacts(analysis: PlannerAnalysis): JobFact[] {
  const confirmedQuestions = new Map(analysis.answeredQuestions?.map(question => [question.id, question.label]) || []);
  const facts: JobFact[] = [{ key: "original_scope", label: "Customer request", value: analysis.sourceText, source: "customer_request", confidence: "confirmed" }];
  Object.entries(analysis.extractedAnswers).forEach(([key, value]) => {
    const label = confirmedQuestions.get(key);
    facts.push({ key, label: label || key.replaceAll("_", " "), value: typeof value === "boolean" ? (value ? "Yes" : "No") : value, source: label ? "customer_answer" : "derived", confidence: label ? "confirmed" : "inferred" });
  });
  analysis.understoodFacts.forEach((fact, index) => facts.push({ key: `interpreted_${index + 1}`, label: "Planning detail", value: fact, source: "derived", confidence: "inferred" }));
  analysis.routeNodes.forEach((node, index) => facts.push({ key: `stop_${index + 1}`, label: `Stop ${index + 1}`, value: `${node.location}: ${node.actions.join("; ")}`, source: "customer_request", confidence: "confirmed" }));
  if (analysis.scheduleWindow?.arrivalTime) facts.push({ key: "arrival_commitment", label: "Requested arrival", value: analysis.scheduleWindow.arrivalLabel, source: "customer_request", confidence: "confirmed" });
  if (analysis.scheduleWindow?.deadlineTime) facts.push({ key: "completion_deadline", label: "Completion deadline", value: analysis.scheduleWindow.deadlineLabel || analysis.scheduleWindow.deadlineTime, source: "customer_request", confidence: "confirmed" });
  return facts.filter((fact, index, all) => all.findIndex(candidate => candidate.key === fact.key && candidate.value === fact.value) === index).slice(0, 30);
}

function equipmentAnswer(analysis: PlannerAnalysis, id: string) {
  if (analysis.extractedAnswers["resource_customer_supply_" + id] === true) return true;
  const exact = analysis.extractedAnswers["equipment_" + id] ?? analysis.extractedAnswers[id];
  if (typeof exact === "boolean") return exact;
  const entries = Object.entries(analysis.extractedAnswers);
  return entries.find(([key]) => key === id || key.includes(id) || id.includes(key))?.[1];
}

// An ownership statement about straps does not establish that the customer
// also owns a transport case mentioned later in the same sentence.
const transportSupplies: Record<string, RegExp | undefined> = {
  straps: /\b(?:i|we) (?:already )?(?:have|own) (?:the |my |our |some )?(?:load |tie-down |moving )?straps\b|\b(?:j'ai|nous avons) (?:deja )?(?:des|les|mes|nos) sangles\b/,
  blankets: /\b(?:i|we) (?:already )?(?:have|own) (?:the |my |our |some )?(?:moving |protective )?blankets\b|\b(?:j'ai|nous avons) (?:deja )?(?:des|les|mes|nos) couvertures\b/,
  screen_case: /\b(?:i|we) (?:already )?(?:have|own) (?:a|the|my|our) (?:padded |protective )?(?:tv |screen |transport )?case\b|\b(?:j'ai|nous avons) (?:deja )?(?:une|la|ma|notre) caisse (?:rembourree|de transport)\b/,
};

function buildResources(analysis: PlannerAnalysis): ResourceGap[] {
  const source = analysis.sourceText.toLowerCase();
  const normalizedSource = source.normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'");
  return analysis.equipment.map(item => {
    const answer = item.id === "mounting_hardware" && analysis.extractedAnswers.mount_hardware_status === "All available"
      ? true
      : equipmentAnswer(analysis, item.id);
    const namedSupply = transportSupplies[item.id];
    const ownsTransportEquipment = item.id === "dolly" ? onsiteContainerWork(analysis.sourceText, analysis.verifiedTaskClauses)?.handTruck === true
      : item.id === "drill" && /(?:^|[.!?;])\s*(?:i|we) own (?:a (?:working |cordless )?)?drill(?=[,.!;]|$)/i.test(normalizedSource);
    const estimateWord = item.name.split(" ")[0].replace(/[.*+?^$\{\}()|[\]\\]/g, "\\$&");
    const localOffer = item.id === "dolly" && analysis.extractedAnswers.dolly_offer;
    const customerConfirmed = analysis.operations ? !localOffer && (answer === true || (answer !== false && item.suppliedOnSite === true))
      : !localOffer && (answer === true || answer !== false && (item.suppliedOnSite || (namedSupply ? namedSupply.test(normalizedSource) : ownsTransportEquipment
      || new RegExp(`(?:i|we) (?:have|already have)[^.]{0,35}${estimateWord}`, "i").test(source))));
    const customerMissing = answer === false || /(?:do not|don't|no) have (?:cleaning )?(?:equipment|tools|products|supplies)/i.test(source);
    const normalizedName = item.name.toLowerCase();
    const kind: ResourceGap["kind"] = item.id === "vehicle" || (!/hand truck|dolly/.test(normalizedName) && /vehicle|truck|van|transport/.test(normalizedName)) ? "vehicle" : item.supplyType === "consumable" ? "consumable" : /anchor|fastener|cleaner|degreaser|bags/.test(normalizedName) ? "material" : "equipment";
    if (customerConfirmed) return { id: item.id, name: item.name, kind, status: "customer_confirmed" as const, resolution: "Lock customer-owned item into the work order", estimatedCost: 0 };
    if (analysis.operations && item.required && (["folding_table", "work_platform"].includes(item.id) ||
      item.id === "pressure_washer" && /\b(?:rent(?:ed|al)?|louer|location)\b/.test(normalizedSource))) {
      return { id: item.id, name: item.name, kind, status: "rental_requested" as const,
        resolution: "Confirm quantity and quote, obtain approval, then arrange collection and return.", estimatedCost: item.rentalEstimate };
    }
    if (item.id === "carpet_extractor" && /\brent (?:the |a )?carpet (?:machine|extractor)\b/.test(normalizedSource)) {
      return { id: item.id, name: item.name, kind, status:"rental_requested" as const,
        resolution:"Confirm extractor availability, compatibility and pickup before approving the rental.", estimatedCost:item.rentalEstimate };
    }
    if (item.id === "screen_case" && normalizedSource.split(/[.;!?\n]/).some(sentence =>
      !/\b(?:if|unless|when needed|only if|si|au besoin|ne pas|don't|do not|no need)\b/.test(sentence)
      && /(?:^|[,]\s*|\b(?:please|svp|il faut|need to|besoin de|and|et)\s+)\s*(?:rent|louer)\s+(?:a |the |une |la )?(?:padded (?:screen |tv )?(?:case|crate)|caisse rembourree)\b/.test(sentence))) {
      return { id: item.id, name: item.name, kind, status: "rental_requested", resolution: "Doneeo will confirm the case fit, request approval for the rental and arrange pickup and return.", estimatedCost: item.rentalEstimate };
    }
    if (item.supplyType === "consumable" && customerMissing) return { id: item.id, name: item.name, kind, status: "purchase_required" as const, resolution: "Provider purchases it and Doneeo adds the approved receipt to the invoice", estimatedCost: item.rentalEstimate };
    return { id: item.id, name: item.name, kind, status: item.supplyType === "consumable" ? "purchase_required" as const : "executor_to_verify" as const, resolution: item.supplyType === "consumable" ? "Confirm customer stock; otherwise add purchase to invoice" : "Check matched executor inventory first; reserve rental only if the team has a gap", estimatedCost: item.supplyType === "consumable" ? item.rentalEstimate : 0 };
  });
}

function accessMinutes(analysis: PlannerAnalysis) {
  return Object.entries(analysis.extractedAnswers).reduce((total, [key, value]) => {
    if (/^(?:stop_\d+|second_pickup|delivery_pickup|delivery_dropoff|handling)_access$/.test(key) && typeof value === "string"
        && !analysis.extractedAnswers[key.replace(/_access$/, "_floor")]
        && /\b(?:stairs|flights?|escaliers?)\b/i.test(value)
        && !/\b(?:no stairs|step[- ]free|sans escalier|pas d.escalier)\b/i.test(value)) {
      return total + (/\b(?:four|fourth|4th|4|quatre)\b/i.test(value) ? 20 :
        /\b(?:three|third|3rd|3|trois)\b/i.test(value) ? 14 : 8);
    }
    if (/floor/.test(key) && typeof value === "string") return total + (/4th/.test(value) ? 20 : /3rd/.test(value) ? 14 : /2nd/.test(value) ? 8 : 0);
    if (/elevator/.test(key) && value === false) return total + 10;
    if (/vehicle_access/.test(key) && typeof value === "string") return total + (/remote/i.test(value) ? 15 : /limited/i.test(value) ? 8 : 0);
    return total;
  }, 0);
}

export function applyCustomerAnswers(analysis: PlannerAnalysis, answers: Record<string, string | boolean>) {
  const merged = { ...analysis.extractedAnswers, ...answers };
  const answeredFacts = analysis.questions.flatMap(question => {
    const value = answers[question.id];
    if (!(typeof value === "boolean" || (typeof value === "string" && value.trim()))) return [];
    return [`${question.label}: ${typeof value === "boolean" ? (value ? "Yes" : "No") : value}`];
  });
  const floorByStop = new Map<string, string>();
  Object.entries(merged).forEach(([key, value]) => {
    const match = key.match(/^(stop_\d+)_floor$/);
    if (match && typeof value === "string") floorByStop.set(match[1], value);
  });
  const questions = analysis.questions.filter(question => {
    const value = merged[question.id];
    if (typeof value === "boolean" || (typeof value === "string" && value.trim())) return false;
    if (question.id === "packaging_destination" && merged.packaging_removal === false) return false;
    const elevator = question.id.match(/^(stop_\d+)_elevator$/);
    if (elevator && /ground/i.test(floorByStop.get(elevator[1]) || "")) return false;
    return true;
  });
  const difficultAccess = Object.entries(merged).some(([key, value]) => (/elevator/.test(key) && value === false) || (/floor/.test(key) && typeof value === "string" && /3rd|4th/.test(value)));
  return {
    ...analysis,
    extractedAnswers: merged,
    questions,
    recommendedTeamSize: analysis.category === "moving" && difficultAccess ? Math.max(2, analysis.recommendedTeamSize) : analysis.recommendedTeamSize,
    understoodFacts: [...analysis.understoodFacts, ...answeredFacts].filter((fact, index, all) => all.findIndex(candidate => candidate.toLowerCase() === fact.toLowerCase()) === index).slice(0, 24),
  };
}

function questionDomain(id: string) {
  if (/^(?:wall_type|mounted_item|mount_|concealed_services)/.test(id)) return "mounting";
  if (/^(?:furniture_|parts_complete|packaging_)/.test(id)) return "furniture_assembly";
  if (/^(?:handling_|stop_|pickup_address|delivery_address)/.test(id)) return "transport_handling";
  if (/^(?:dishwasher_|old_dishwasher|range_|refrigerator_)/.test(id)) return "appliance_installation";
  if (/^(?:cleaning_|home_access|surface_notes|pets$)/.test(id)) return "cleaning";
  if (/^(?:water_shutoff|plumbing_)/.test(id)) return "plumbing";
  if (/^(?:electrical_|fixture_parts|work_height)/.test(id)) return "electrical";
  if (/^(?:paint_|painting_|surface_condition)/.test(id)) return "painting";
  if (/^yard_/.test(id)) return "yard_garden";
  if (/^(?:organization_|sorting_decisions|disposal_scope)/.test(id)) return "organization";
  if (/^maintenance_/.test(id)) return "general_maintenance";
}

function groupTaskIntake(analysis: PlannerAnalysis, workstreams: JobIntelligence["workstreams"]) {
  const dishwasherComposite = isCompositeDishwasherRequest(analysis.sourceText);
  const dishwasherBlockId = "dishwasher_pickup_installation";
  const boxBlockId = "onsite_boxes";
  const blocks = new Map<string, CustomerTaskBlock>();
  const firstBlockForDomain = new Map<string, string>();
  for (const stream of workstreams) {
    const dishwasher = dishwasherComposite && /\bdishwasher\b/i.test(stream.title);
    const boxes = stream.phaseIds.includes("onsite_box_move");
    const id = dishwasher ? dishwasherBlockId : boxes ? boxBlockId : stream.id;
    const block = blocks.get(id);
    if (block) block.workstreamIds.push(stream.id);
    else blocks.set(id, {
      id,
      sequence: blocks.size + 1,
      title: dishwasher ? "Pick up, deliver, and install the dishwasher" : stream.title,
      workstreamIds: [stream.id],
    });
    if (!firstBlockForDomain.has(stream.domain)) firstBlockForDomain.set(stream.domain, id);
  }
  const taskBlocks = [...blocks.values()];
  if (!taskBlocks.length) return { taskBlocks, questions: analysis.questions };

  const questions = analysis.questions.map(question => {
    const domain = questionDomain(question.id);
    const dishwasherQuestion = /^(?:dishwasher_|old_dishwasher|retailer_|stop_\d+_|pickup_address$|service_address$|delivery_address$|building_permission$)/.test(question.id);
    const boxQuestion = blocks.has(boxBlockId) && (
      /^(?:handling_|(?:onsite_)?box_)/.test(question.id)
      || (/\bbox(?:es)?\b/i.test(question.label) && !/packaging|dishwasher/i.test(question.label))
    );
    const taskBlockId = question.taskBlockId && blocks.has(question.taskBlockId) ? question.taskBlockId
      : boxQuestion ? boxBlockId
        : blocks.has(dishwasherBlockId) && dishwasherQuestion ? dishwasherBlockId
          : domain ? firstBlockForDomain.get(domain) : undefined;
    return { ...question, taskBlockId: taskBlockId || taskBlocks[0].id };
  }).sort((left, right) => analysis.twoLegRoute ? 0 : blocks.get(left.taskBlockId)!.sequence - blocks.get(right.taskBlockId)!.sequence);
  return { taskBlocks, questions };
}

export function guardPlanCoverage(analysis: PlannerAnalysis): PlannerAnalysis {
  const { intelligence, rulesGate } = analysis;
  if (!intelligence) return analysis;
  const incomplete = new Set(tasksNeedingExecutionDetail(analysis));
  const missing = [...new Set([...(analysis.operations?.missing ?? []), ...verifyPlanCoverage(analysis, intelligence.workstreams, intelligence.primitives),
    ...unrepresentedStaffing(analysis), ...incomplete])];
  if (!missing.length) return analysis;
  const detail = `This work still needs an executable plan: ${missing.join(" · ")}. Doneeo needs to review the complete scope before matching.`;
  const blockNow = rulesGate && rulesGate.status !== "needs_information";
  const otherBlock = rulesGate?.issues.some(issue => issue.severity === "block" && issue.code !== "scope.unplanned_outcome");
  const taskBlocks = (analysis.taskBlocks ?? []).filter(block => !block.id.startsWith("unplanned_scope_"))
    .map(block => incomplete.has(block.title) ? { ...block, workstreamIds: [] } : block);
  const existingTitles = new Set(taskBlocks.map(block => block.title.toLowerCase()));
  for (const title of new Set(missing)) {
    if (existingTitles.has(title.toLowerCase())) continue;
    taskBlocks.push({ id: `unplanned_scope_${taskBlocks.length + 1}`, sequence: taskBlocks.length + 1, title, workstreamIds: [] });
  }
  const questions = analysis.questions.filter(question => question.id !== "scope_details");
  if (blockNow && !questions.some(question => question.required !== false)
    && !otherBlock) {
    questions.push({ id: "scope_details", type: "text", required: false,
      label: "What correction or detail would help explain the work still missing from the plan?",
      help: "Your request and previous answers are saved. You can skip this question." });
  }
  return {
    ...analysis,
    planConfirmed: false,
    taskBlocks,
    questions,
    audit: {
      ...analysis.audit,
      checks: analysis.audit.checks.filter(check => check !== "Scope preserved"),
      issues: [...new Set([...analysis.audit.issues, "Requested task needs review"])],
    },
    intelligence: {
      ...intelligence,
      estimate: { ...intelligence.estimate, ready: false },
      unresolved: [...new Set([...intelligence.unresolved, detail])],
    },
    rulesGate: rulesGate ? {
      ...rulesGate,
      status: blockNow ? "blocked" : rulesGate.status,
      summary: blockNow && !otherBlock ? detail : rulesGate.summary,
      issues: [...rulesGate.issues.filter(issue => issue.code !== "scope.unplanned_outcome"),
        { code: "scope.unplanned_outcome", domain: "scope", severity: blockNow ? "block" : "warning", title: "Requested task needs review", detail }],
      domains: rulesGate.domains.map(domain => domain.id === "scope"
        ? { ...domain, status: blockNow ? "blocked" : "attention", detail } : domain),
    } : rulesGate,
  };
}

function buildHandlingDeliveryIntelligence(analysis: PlannerAnalysis): PlannerAnalysis {
  const { primitives, workstreams, taskBlocks, localSolo } = handlingDeliveryPhases(analysis);
  const executionMinutes = primitives.reduce((sum, phase) => sum + phase.unitMinutes, 0);
  const personMinutes = primitives.reduce((sum, phase) => sum + phase.personMinutes, 0);
  const minimum = Math.min(4, Math.max(...workstreams.map(stream => stream.minimumCrew),
    analysis.rulesGate?.requestedPaidCrew ?? 1, analysis.rulesGate?.requestedTotalCrew ?? 1));
  const routeMinutes = analysis.estimate.travelMinutes;
  const bufferMinutes = Math.max(15, Math.ceil((executionMinutes + routeMinutes) * .15 / 5) * 5);
  const totalMinutes = executionMinutes + routeMinutes + bufferMinutes;
  const unresolved = analysis.questions.filter(question => question.required !== false).map(question => question.label);
  const intelligence: JobIntelligence = {
    version: "2.1.0",
    facts: buildFacts(analysis),
    primitives,
    resources: buildResources(analysis),
    domains: [{ id: "transport_handling", label: "Furniture handling and delivery", qualification: "skilled_executor", phaseCount: primitives.length }],
    workstreams,
    fulfillment: {
      mode: "coordinated_specialists",
      singleCustomerOrder: true,
      rationale: "Doneeo can schedule separate local and delivery crews in sequence or use a crew qualified for every task.",
      groups: [
        { id: "in_home_unit", title: "Room-to-room move", executorRole: "Furniture handling", taskSequences: [1], vehicleRequired: false, handoffAfterTask: null },
        { id: "transport_unit", title: "Pickup and delivery", executorRole: "Driver and cargo handling", taskSequences: [2, 3], vehicleRequired: true, handoffAfterTask: null },
      ],
    },
    manpower: {
      minimum, recommended: minimum,
      alternatives: [{ people: minimum, estimatedMinutes: executionMinutes, label: "Safe crew for each task" }],
      reason: localSolo
        ? "The indoor move uses one helper and your agreed assistance on a clear, level path. The delivery crew is sized independently."
        : "The indoor move uses two handlers. The delivery crew is sized separately for item dimensions, packaging and access.",
    },
    estimate: {
      ready: !unresolved.length, personMinutes, executionMinutes, accessMinutes: 0, routeMinutes, bufferMinutes, totalMinutes,
      rangeLow: routeMinutes + workstreams.reduce((sum, stream) => sum + stream.rangeLow, 0),
      rangeHigh: routeMinutes + bufferMinutes + workstreams.reduce((sum, stream) => sum + stream.rangeHigh, 0),
      equation: `${executionMinutes} min task time + ${routeMinutes} min planned delivery travel + ${bufferMinutes} min buffer = ${totalMinutes} min`,
      assumptions: ["Delivery travel starts as a planning allowance and is refined when live routing is available.", "For a continuous crew, repositioning between the indoor job and the pickup is estimated separately."],
    },
    confidence: { level: unresolved.length ? "low" : "medium", score: unresolved.length ? 45 : 75, reason: unresolved.length ? "Confirm the remaining task details before comparing crews." : "Confirm route timing and crew availability before dispatch." },
    unresolved,
  };
  return guardPlanCoverage({ ...analysis, taskBlocks, intelligence, recommendedTeamSize: minimum, estimate: { ...analysis.estimate, serviceMinutesPerVisit: executionMinutes, people: minimum } });
}

export function buildJobIntelligence(analysis: PlannerAnalysis): PlannerAnalysis {
  if (analysis.handlingAndDelivery) return buildHandlingDeliveryIntelligence(analysis);
  const householdModel = buildHouseholdWorkModel(analysis);
  const crew = requestedCrew(analysis.sourceText);
  const requestedFloor = Math.min(4, Math.max(crew.paidMinimum, crew.totalMinimum));
  const namedTrades = requestedProviderTrades(analysis.sourceText);
  const unstaffed = householdModel.primitives;
  // For one requested activity, apply a stated headcount to its principal work
  // phase and charge those person-minutes without repricing setup and closeout.
  const staffedPhase = analysis.tasks.length === 1 && requestedFloor > 1
    ? [...unstaffed].sort((left, right) => (right.minimumCrew ?? 1) - (left.minimumCrew ?? 1) || right.unitMinutes - left.unitMinutes)[0]
    : undefined;
  const primitives = unstaffed.map(phase => phase.id === staffedPhase?.id && (phase.minimumCrew ?? 1) < requestedFloor ? {
    ...phase,
    minimumCrew: requestedFloor,
    recommendedCrew: Math.max(requestedFloor, phase.recommendedCrew ?? 1),
    personMinutes: Math.max(phase.personMinutes, phase.unitMinutes * requestedFloor),
  } : phase);
  const facts = buildFacts(analysis);
  const resources = buildResources(analysis);
  const reusableResourceIds: Record<string, string[]> = {
    transport_handling: ["vehicle", "straps", "blankets", "dolly", "ppe"],
    mounting: ["drill", "stud_finder", "level", "mounting_hardware", "ladder", "ppe"],
    furniture_assembly: ["assembly_tools", "level", "anti_tip", "ppe"],
    appliance_installation: ["dolly", "plumbing_tools", "plumbing_parts", "leak_protection", "appliance_install_tools", "appliance_connection_parts", "anti_tip", "level", "ppe"],
    plumbing: ["plumbing_tools", "plumbing_parts", "leak_protection", "ppe"],
    electrical: ["electrical_tools", "electrical_parts", "ladder", "ppe"],
    painting: ["painting_tools", "surface_protection", "prep_materials", "paint", "ladder", "ppe"],
    yard_garden: ["mower", "trimmer", "garden_tools", "yard_consumables", "ppe"],
    organization: ["bins_labels", "disposal_supplies", "dolly", "ppe"],
    cleaning: ["cleaning_equipment", "cleaning_products", "pressure_washer", "ppe"],
    elder_support: ["ppe"],
  };
  const knownResources = new Set(resources.map(resource => resource.id));
  const explicitTaskDomain = (title: string) => {
    const value = title.toLowerCase();
    // Classify the requested action before inspecting the item name. A route
    // title can contain "dishwasher" and even a street named "Test" without
    // becoming the installation task.
    if (/pick\s*up|transport|deliver|carry|boxes?|moving|\bplace\b/.test(value)) return "transport_handling";
    if (/^move\b.+\bwithin the property\b/.test(value)) return "transport_handling";
    if (/dish\s*washer|appliance|stove|range|oven|cooker|refrigerator|fridge|freezer|washing machine|washer|dryer/.test(value) && /install|connect|test/.test(value)) return "appliance_installation";
    if (/wall.mount|television|\btv\b|mount/.test(value)) return "mounting";
    if (/^clean\b/.test(value)) return "cleaning";
    if (/^organi[sz]e\b/.test(value)) return "organization";
    if (/^assemble\b/.test(value)) return "furniture_assembly";
    if (/\b(?:electrical|lighting) work\b|^replace\b.+\b(?:bulbs?|plug-in lamps?)\b/.test(value)) return "electrical";
    if (/\bplumbing work\b/.test(value)) return "plumbing";
    if (/^prepare, paint\b/.test(value)) return "painting";
    if (/\byard or garden work\b/.test(value)) return "yard_garden";
    if (/\bhome-support visit\b/.test(value)) return "elder_support";
    return null;
  };
  const taskDomain = (title: string, index: number) => {
    const explicit = explicitTaskDomain(title);
    if (explicit) return explicit;
    const priorExplicitDomains = new Set<string>(
      analysis.tasks.slice(0, index).map(explicitTaskDomain).filter(d => d !== null),
    );
    return householdModel.domainDetails[index]?.id || householdModel.domainDetails.find(domain => !priorExplicitDomains.has(domain.id))?.id || "general_maintenance";
  };
  const usedPhaseIds = new Set<string>();
  const phasesById = new Map(primitives.map(phase => [phase.id, phase]));
  const streams: JobIntelligence["workstreams"] = analysis.tasks.map((title, index) => {
    const plannedTask = householdModel.compound?.taskDetails[index];
    const domainId = plannedTask?.primitive.domain || taskDomain(title, index);
    const domain = householdModel.domainDetails.find(candidate => candidate.id === domainId)
      || { id: domainId, label: title, qualification: "skilled_executor", phaseCount: 1 };
    const value = title.toLowerCase();
    const taskItemId = recognizeHouseholdItems(title)[0]?.id;
    const taskWorkAction = /pick\s*up/.test(value) ? "pickup" : /transport|deliver/.test(value) ? "delivery" : /install|connect|commission/.test(value) ? "installation" : undefined;
    const targetedOccurrence = Math.min(...primitives
      .filter(phase => !usedPhaseIds.has(phase.id)
        && phase.workAction === taskWorkAction
        && (!taskItemId || phase.itemId === taskItemId))
      .map(phase => phase.occurrence || 1));
    const domainPhases = plannedTask ? plannedTask.phases.map(phase => phasesById.get(phase.id) ?? phase) : primitives.filter(phase => {
      if (usedPhaseIds.has(phase.id) || (phase.domain || "general_maintenance") !== domainId) return false;
      if (phase.workAction && taskWorkAction) {
        return phase.workAction === taskWorkAction
          && (!taskItemId || !phase.itemId || phase.itemId === taskItemId)
          && (!Number.isFinite(targetedOccurrence) || (phase.occurrence || 1) === targetedOccurrence);
      }
      if (domainId !== "transport_handling") return true;
      if (/boxes?|garage|within the property/.test(value)) return /^onsite_(?:box|handling)_/.test(phase.id);
      if (/pick\s*up/.test(value)) return /^pickup_release|^load_protect_secure/.test(phase.id);
      if (/transport|deliver/.test(value)) return /^unload_place/.test(phase.id);
      return true;
    });
    // Generic plans still receive every phase for their domain. In a split
    // plan, the explicit title filters above keep pickup, delivery and later
    // on-property box handling as separate workstreams.
    if (!domainPhases.length) {
      primitives.filter(phase => !usedPhaseIds.has(phase.id) && (phase.domain || "general_maintenance") === domainId)
        .forEach(phase => domainPhases.push(phase));
    }
    domainPhases.forEach(phase => usedPhaseIds.add(phase.id));
    const transportPickup = plannedTask?.requiresVehicle ?? (domainId === "transport_handling" && /pick\s*up|transport|deliver/.test(value) && !/boxes?|garage/.test(value));
    const serviceGroup = transportPickup ? "transport" as const : domainId === "transport_handling" && !analysis.routeNodes.length ? "shared" as const : "in_home" as const;
    const assignedRole = plannedTask?.primitive.coordinatedByDoneeo ? "Doneeo coordination"
      : plannedTask && /\b(?:walk the dog|promener le chien)\b/i.test(title) ? "Dog walker"
      : plannedTask && /\b(?:feed the cat|nourrir le chat)\b/i.test(title) ? "Pet care helper"
      : transportPickup ? plannedTask ? "Pickup and delivery executor" : "Driver and appliance-handling crew"
      : domainId === "appliance_installation" ? "Qualified appliance installer" : domainId === "mounting" ? "Wall-mounting specialist"
        : domainId === "transport_handling" ? "In-home handling crew" : `${domain.label} executor`;
    const taskResources = (plannedTask?.resourceIds ?? reusableResourceIds[domainId] ?? []).filter(id => knownResources.has(id))
      .filter(id => !(serviceGroup === "in_home" && id === "vehicle"))
      .filter(id => !(/boxes?|garage/.test(value) && ["straps", "vehicle"].includes(id)))
      .filter(id => !(/boxes?|garage/.test(value) && id === "blankets" && !/fragile|valuable|special handling/i.test(`${analysis.sourceText} ${analysis.extractedAnswers.handling_contents || ""}`)));
    const minimumCrew = Math.max(1, ...domainPhases.map(phase => phase.minimumCrew || 1));
    const recommendedCrew = Math.max(minimumCrew, ...domainPhases.map(phase => phase.recommendedCrew || 1));
    const operation = analysis.operations?.rows[index];
    const requiredTrades = operation?.policy.requiredTrades ?? namedTrades.filter(trade => domainPhases.some(phase =>
      staffTradeForTask(trade, domainId, `${title} ${phase.label}`)));
    const licensedTrade = requiredTrades.some(trade => ["Electrical", "Plumbing", "Gas appliance service"].includes(trade))
      || explicitlyLicensedTrade(analysis.sourceText, requiredTrades);
    const qualification = ["regulated_care_provider", "specialist_only", "licensed_professional"].includes(domain.qualification)
      ? domain.qualification : licensedTrade ? "licensed_professional" : requiredTrades.length ? "skilled_executor" : domain.qualification;
    const likelyMinutes = domainPhases.reduce((sum, phase) => sum + phase.unitMinutes, 0);
    const rangeLow = domainPhases.reduce((sum, phase) => sum + (phase.lowMinutes || Math.round(phase.unitMinutes * .75)), 0);
    const rangeHigh = domainPhases.reduce((sum, phase) => sum + (phase.highMinutes || Math.round(phase.unitMinutes * 1.5)), 0);
    return {
      id: operation ? "task_" + operation.id : `task_${index + 1}_${domainId}`,
      sequence: index + 1,
      title,
      domain: domainId,
      qualification: operation?.policy.qualification ?? qualification,
      ...(requiredTrades.length ? { requiredTrades } : {}),
      phaseIds: domainPhases.map(phase => phase.id),
      resourceIds: taskResources,
      minimumCrew,
      recommendedCrew,
      likelyMinutes,
      rangeLow,
      rangeHigh,
      completionGate: plannedTask?.completionGate ?? (index < analysis.tasks.length - 1
        ? `Confirm Task ${index + 1} is complete and the result is accepted before Task ${index + 2} begins.`
        : `Confirm Task ${index + 1} and the complete work order are finished and accepted.`),
      serviceGroup,
      assignedRole: operation?.policy.skill ?? assignedRole,
      handoffRequired: serviceGroup === "transport" && analysis.tasks.slice(index + 1).some(task => /install|mount|boxes?|garage/i.test(task)),
    };
  });
  const intake = groupTaskIntake(analysis, streams);
  const { taskBlocks } = intake;
  const participation = planTaskParticipation(analysis, taskBlocks, streams, primitives);
  const workstreams = streams.map(stream => {
    const customerContribution = participation.contributions.get(stream.id);
    const retainsPaidCrew = analysis.tasks.length !== 1 || customerContribution && customerContribution.paidCrew >= crew.paidMinimum;
    return customerContribution && retainsPaidCrew ? { ...stream, customerContribution } : stream;
  });
  const orderedPhaseIds = new Set(workstreams.flatMap(stream => stream.phaseIds));
  const orderedPrimitives = [...orderedPhaseIds].map(id => phasesById.get(id)!)
    .concat(primitives.filter(phase => !orderedPhaseIds.has(phase.id)));
  const sequence = new Map(taskBlocks.map(block => [block.id, block.sequence]));
  const compoundAddressQuestions = householdModel.compound?.questions.filter(question =>
    /^(?:service_address|compound_pickup_address|compound_donation_address)$/.test(question.id)
      && !intake.questions.some(item => item.id === question.id)) ?? [];
  const questions = [
    ...intake.questions.filter(question => !participation.replacesOrderQuestion || !isTaskHelpAnswer(question.id)),
    ...compoundAddressQuestions,
    ...participation.questions,
  ].sort((left, right) => analysis.twoLegRoute ? 0 : (sequence.get(left.taskBlockId || "") ?? 0) - (sequence.get(right.taskBlockId || "") ?? 0));
  const transportTaskSequences = workstreams.filter(stream => stream.serviceGroup === "transport").map(stream => stream.sequence);
  const inHomeTaskSequences = workstreams.filter(stream => stream.serviceGroup === "in_home").map(stream => stream.sequence);
  const coordinatedSpecialists = analysis.routeNodes.length > 1 && transportTaskSequences.length > 0 && inHomeTaskSequences.length > 0;
  const fulfillment: JobIntelligence["fulfillment"] = coordinatedSpecialists ? {
    mode: "coordinated_specialists",
    singleCustomerOrder: true,
    rationale: householdModel.compound
      ? "Doneeo schedules the external trip and the on-site work in the confirmed task order."
      : "A vehicle-equipped delivery crew and qualified in-home executors cover different requirements. Doneeo compares this handoff with a cross-qualified continuous team and recommends the lower-cost practical fit.",
    groups: [
      { id: "transport_unit", title: householdModel.compound ? "Pickup and delivery service" : "Retail pickup and delivery unit",
        executorRole: householdModel.compound ? "Driver and handling support" : "Driver plus appliance-handling support", taskSequences: transportTaskSequences, vehicleRequired: true, handoffAfterTask: Math.max(...transportTaskSequences) },
      { id: "in_home_unit", title: householdModel.compound ? "On-site work" : "In-home installation and finishing unit",
        executorRole: householdModel.compound ? "On-site task specialists" : householdModel.domains.includes("mounting") ? "Qualified appliance installer, wall-mounting lead and handling support" : "Qualified appliance installer and handling support", taskSequences: inHomeTaskSequences, vehicleRequired: false, handoffAfterTask: null },
    ],
  } : {
    mode: "single_team",
    singleCustomerOrder: true,
    rationale: "One matched team can cover the confirmed tasks without an internal service handoff.",
    groups: [{ id: "single_team", title: "Complete execution team", executorRole: "Best-fit executor team", taskSequences: workstreams.map(stream => stream.sequence),
      vehicleRequired: householdModel.compound ? householdModel.compound.taskDetails.some(task => task.requiresVehicle) : analysis.routeNodes.length > 1,
      handoffAfterTask: null }],
  };
  const personMinutes = primitives.reduce((sum, item) => sum + item.personMinutes, 0);
  const access = accessMinutes(analysis);
  const minimum = Math.max(householdModel.minimumCrew, requestedFloor,
    analysis.category === "moving" && (analysis.customerCanHelp === false || /heavy|large|stairs|appliance/.test(analysis.sourceText.toLowerCase())) ? 2 : 1);
  const recommended = Math.max(minimum, householdModel.recommendedCrew, analysis.recommendedTeamSize);
  const elapsedFor = (people: number) => {
    if (people < minimum) return Number.POSITIVE_INFINITY;
    const minutes = primitives.reduce((sum, item) => {
      const calibratedCrew = Math.max(item.minimumCrew || 1, item.recommendedCrew || 1);
      if (!item.parallelizable) return sum + item.unitMinutes;
      const usefulCrew = people <= calibratedCrew
        ? Math.max(1, people)
        : Math.min(4, calibratedCrew + (people - calibratedCrew) * 0.75);
      const scale = calibratedCrew / usefulCrew;
      return sum + item.unitMinutes * scale;
    }, 0);
    return Math.ceil((minutes + access) / 5) * 5;
  };
  const execution = elapsedFor(recommended);
  const route = analysis.routeNodes.length > 1 ? analysis.estimate.travelMinutes : 0;
  const routePending = analysis.routeNodes.length < 2 && (isCompositeDishwasherRequest(analysis.sourceText) || Boolean(marketplaceSofaIntake(analysis))
    || Boolean(householdModel.compound?.taskDetails.some(task => task.requiresVehicle)));
  const uncertaintyRatio = householdModel.domains.some(domain => ["plumbing", "electrical", "general_maintenance"].includes(domain)) ? 0.2 : 0.15;
  const buffer = Math.max(15, Math.ceil((execution + route) * uncertaintyRatio / 5) * 5);
  const total = execution + route + buffer;
  const calibratedLow = primitives.reduce((sum, item) => sum + (item.lowMinutes || Math.round(item.unitMinutes * .75)), 0) + access + route;
  const calibratedHigh = primitives.reduce((sum, item) => sum + (item.highMinutes || Math.round(item.unitMinutes * 1.5)), 0) + access + route + buffer;
  const unresolved = questions.filter(question => question.required !== false).map(question => question.label);
  const score = Math.max(30, Math.min(95, 92 - unresolved.length * 9 - (analysis.routeNodes.length > 1 && !route ? 12 : 0)));
  const level = score >= 80 ? "high" : score >= 60 ? "medium" : "low";
  const alternatives: JobIntelligence["manpower"]["alternatives"] = [];
  for (let people = minimum; people <= 4 && alternatives.length < 3; people += 1) {
    const estimatedMinutes = elapsedFor(people);
    const previous = alternatives.at(-1);
    if (previous && estimatedMinutes >= previous.estimatedMinutes - 4) continue;
    alternatives.push({ people, estimatedMinutes, label: people === minimum ? "Safe minimum" : people === recommended ? "Recommended balance" : people < recommended ? "Lower-cost team" : "Faster practical team" });
  }
  const assumptions = [
    routePending ? "Travel time is calculated after pickup and destination locations are confirmed"
      : analysis.routeNodes.length > 1 ? "Travel time is recalculated from Google Routes after exact addresses are validated" : "All execution is at one property; no driving between work locations is included",
    "All listed parts and items are ready unless the work order says otherwise",
    "Unexpected access, site or item conditions can change the range",
  ];
  const manpowerReason = crew.paidMinimum > 1
    ? `The requested staffing calls for at least ${crew.paidMinimum} paid executors across the order. Each phase still needs its own eligible crew.`
    : minimum > 1
    ? `The heaviest phase needs at least ${minimum} eligible participants. Customer assistance counts only for an agreed and safe contribution.`
    : recommended > minimum
      ? `${minimum} executor can complete the job, while ${recommended} are recommended because divisible carrying or task units can be completed in parallel with a shorter likely finish time.`
      : "One eligible executor can cover the known sequential phases; another executor is offered only when the model finds a real parallel time saving.";
  const intelligence: JobIntelligence = {
    version: "2.1.0",
    facts,
    primitives: orderedPrimitives,
    resources,
    domains: householdModel.domainDetails,
    workstreams,
    fulfillment,
    manpower: { minimum, recommended, reason: manpowerReason, alternatives },
    estimate: { ready: unresolved.length === 0 && !routePending, personMinutes, executionMinutes: execution, accessMinutes: access, routeMinutes: route, bufferMinutes: buffer, totalMinutes: total, rangeLow: Math.max(15, Math.floor(calibratedLow / 5) * 5), rangeHigh: Math.ceil(calibratedHigh / 5) * 5, equation: route > 0 ? `${execution} min phase model + ${access} min access + ${route} min route + ${buffer} min uncertainty = ${total} min likely total` : `${execution} min phase model + ${access} min access + ${buffer} min uncertainty = ${total} min likely total · ${routePending ? "travel time pending" : "one property, no driving leg"}`, assumptions },
    confidence: { level, score, reason: unresolved.length ? `${unresolved.length} operational detail${unresolved.length > 1 ? "s are" : " is"} still required before matching and pricing.` : "Critical scope, access, schedule and resource inputs passed the Doneeo Rules Gate." },
    unresolved,
  };
  const rulesGate = analysis.rulesGate && analysis.rulesGate.status !== "blocked" ? {
    ...analysis.rulesGate,
    status: unresolved.length ? "needs_information" as const : "cleared" as const,
    summary: unresolved.length
      ? `${unresolved.length} required detail${unresolved.length === 1 ? "" : "s"} before comparing crews.`
      : "All intake rules are cleared. Doneeo may calculate transparent work options.",
  } : analysis.rulesGate;
  return guardPlanCoverage({ ...analysis, localTaskModel: householdModel.compound?.localTaskModel,
    questions, taskBlocks, rulesGate, executionSteps: orderedPrimitives.map(phase => phase.label),
    recommendedTeamSize: recommended, estimate: { ...analysis.estimate, serviceMinutesPerVisit: personMinutes, people: recommended }, intelligence });
}

export function answerContext(questions: PlannerQuestion[], answers: Record<string, string | boolean>) {
  return questions.flatMap(question => {
    const value = answers[question.id];
    if (!(typeof value === "boolean" || (typeof value === "string" && value.trim()))) return [];
    return [{ id: question.id, question: question.label, answer: value }];
  });
}
