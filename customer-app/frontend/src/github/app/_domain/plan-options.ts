import type { JobCategory, PlannerAnalysis } from "../../lib/planner";
import { alternateExecutorTeam, executorHourlyRate, executorTeamComparison, formExecutorTeam } from "./executor-pool";
import type { Answers, PlanKey, PlanOption, ServiceAssignment } from "./plan-types";
import { evaluateQuoteTiming } from "./quote-feasibility";

export function assignmentCoversTask(assignment: ServiceAssignment, taskSequence: number) {
  const numbers = assignment.tasks.match(/\d+/g)?.map(Number) || [];
  if (numbers.length >= 2 && /[–-]/.test(assignment.tasks)) return taskSequence >= numbers[0] && taskSequence <= numbers[1];
  return numbers.includes(taskSequence);
}

export function serviceForTask(assignments: ServiceAssignment[], taskSequence: number) {
  return assignments.find(assignment => assignmentCoversTask(assignment, taskSequence)) || assignments[0];
}

export function fulfillmentForWorkOrder(analysis: PlannerAnalysis, option: PlanOption) {
  const streams = analysis.intelligence?.workstreams ?? [];
  return {
    mode: option.serviceAssignments.length > 1 ? "coordinated_specialists" as const : "single_team" as const,
    singleCustomerOrder: true as const,
    rationale: option.why,
    groups: option.serviceAssignments.map((assignment, index) => {
      const tasks = streams.filter(stream => assignmentCoversTask(assignment, stream.sequence));
      return {
        id: `service_${index + 1}`,
        title: assignment.title,
        executorRole: option.teamFormation.filter(member => assignment.executors.split(" + ").includes(member.name)).map(member => member.role).join(" + "),
        taskSequences: tasks.map(task => task.sequence),
        vehicleRequired: analysis.routeNodes.length > 1 && tasks.some(task => task.serviceGroup === "transport"),
        handoffAfterTask: assignment.handoffAfterTask ?? null,
      };
    }),
  };
}

export function equipmentSupplyKey(id: string) {
  return `resource_customer_supply_${id}`;
}

type EquipmentRow = PlanOption["equipmentRows"][number];

export function equipmentRequiresApproval(row: EquipmentRow) {
  return row.source === "Rental" || row.source === "Purchase";
}

function equipmentApprovalKey(id: string) {
  return `resource_approved_quote_${id}`;
}

function equipmentQuote(row: EquipmentRow) {
  return `${row.source}:${row.cost}`;
}

export function equipmentApproved(row: EquipmentRow, answers: Answers) {
  return !equipmentRequiresApproval(row) || answers[equipmentApprovalKey(row.id)] === equipmentQuote(row);
}

export function approveEquipment(row: EquipmentRow, answers: Answers): Answers {
  return { ...answers, [equipmentApprovalKey(row.id)]: equipmentQuote(row) };
}

export function setCustomerEquipmentSupply(id: string, supplied: boolean, answers: Answers): Answers {
  const next = { ...answers };
  delete next[equipmentApprovalKey(id)];
  const supplyKey = equipmentSupplyKey(id);
  if (supplied) next[supplyKey] = true;
  else delete next[supplyKey];
  return next;
}

export function equipmentForWorkOrder(analysis: PlannerAnalysis, option: PlanOption, answers: Answers, orderApproved = false) {
  const supplied = new Set(option.equipmentRows.filter(item => item.source === "Customer").map(item => item.id));
  return {
    summary: option.equipment,
    items: option.equipmentRows.map(row => ({
      ...row,
      approved: equipmentRequiresApproval(row) ? orderApproved || equipmentApproved(row, answers) : undefined,
    })),
    resources: (analysis.intelligence?.resources ?? []).map(resource => supplied.has(resource.id)
      ? { ...resource, status: "customer_confirmed", estimatedCost: 0, resolution: "The customer will have this item ready for the job." }
      : resource),
    customer_answers: { ...answers, ...Object.fromEntries([...supplied].map(id => ["equipment_" + id, true])) },
  };
}

export function recalculateJob(analysis: PlannerAnalysis, answers: Answers) {
  const hasDrivingRoute = analysis.routeNodes.length > 1;
  const stops = Math.max(analysis.stops.length, analysis.routeNodes.length, 1);
  let accessMinutes = 0;
  let difficultStops = 0;
  const accessByStop = Array.from({ length: stops }, (_, index) => {
    const number = index + 1;
    const floor = String(answers[`stop_${number}_floor`] || "Not confirmed");
    const elevator = answers[`stop_${number}_elevator`];
    const vehicle = String(answers[`stop_${number}_vehicle_access`] || "Not confirmed");
    const floorDelay = elevator === false ? (floor.includes("4th") ? 25 : floor.includes("3rd") ? 18 : floor.includes("2nd") ? 10 : 4) : elevator === true ? 4 : 0;
    const vehicleDelay = vehicle.includes("remote") ? 15 : vehicle.includes("Limited") ? 8 : vehicle.includes("close") ? 2 : 0;
    const stopDelay = floorDelay + vehicleDelay;
    if (elevator === false && !floor.includes("Ground")) difficultStops += 1;
    if (vehicle.includes("remote") || vehicle.includes("Limited")) difficultStops += 1;
    accessMinutes += stopDelay;
    return { floor, elevator: elevator === true ? "Elevator" : elevator === false ? "Stairs / no elevator" : "Elevator not confirmed", vehicle, minutes: stopDelay };
  });
  const noHelp = analysis.customerCanHelp === false || answers.customer_help === false;
  const heavyMove = /couch|sofa|table|furniture|appliance|dishwasher|large|heavy/i.test(`${analysis.sourceText} ${analysis.items.join(" ")}`) && (analysis.category === "moving" || analysis.intelligence?.domains?.some(domain => domain.id === "transport_handling"));
  const intelligence = analysis.intelligence;
  const handling = analysis.category === "moving" || intelligence?.domains?.some(domain => domain.id === "transport_handling");
  const handlingPath = [analysis.sourceText, answers.handling_access].join(" ").replace(/\b(?:no|without)\s+(?:any\s+)?stairs?\b/gi, "");
  const difficultCarry = /\b(?:stairs?|flights?|narrow|tight turn|steep)\b/i.test(handlingPath);
  const needsHandlingSupport = heavyMove || Boolean(handling && (difficultStops > 0 || difficultCarry || noHelp && hasDrivingRoute));
  const minimumTeamSize = Math.max(
    !analysis.handlingAndDelivery && needsHandlingSupport ? 2 : 1,
    intelligence?.manpower.minimum || 1,
    ...(intelligence?.workstreams.map(stream => stream.minimumCrew) ?? []),
    ...(intelligence?.primitives.map(phase => phase.minimumCrew || 1) ?? []),
  );
  const plannedCrew = Math.max(analysis.recommendedTeamSize, intelligence?.manpower.recommended || 1);
  const explicitlyRequestedCrew = Boolean(analysis.rulesGate?.requestedPaidCrew || analysis.rulesGate?.requestedTotalCrew);
  const alternatives = intelligence?.manpower.alternatives ?? [];
  const minutesForCrew = (people: number) => alternatives.find(option => option.people === people)?.estimatedMinutes;
  const minimumMinutes = minutesForCrew(minimumTeamSize);
  const plannedMinutes = minutesForCrew(plannedCrew);
  const usefulTimeSaving = minimumMinutes !== undefined && plannedMinutes !== undefined
    && minimumMinutes - plannedMinutes >= Math.max(15, minimumMinutes * 0.12);
  const keepPlannedCrew = !intelligence || explicitlyRequestedCrew || usefulTimeSaving;
  const teamSize = keepPlannedCrew ? Math.max(minimumTeamSize, plannedCrew) : minimumTeamSize;
  const routeMinutes = hasDrivingRoute ? (analysis.estimate.travelMinutes || analysis.intelligence?.estimate.routeMinutes || (stops - 1) * 25) : 0;
  const handlingMinutes = minutesForCrew(teamSize) || intelligence?.estimate.executionMinutes || analysis.estimate.serviceMinutesPerVisit;
  const changes = [
    ...(accessMinutes ? [`Access conditions add ${accessMinutes} min across ${stops} stops`] : []),
    ...(noHelp && analysis.category === "moving" ? ["Customer assistance removed from the execution plan"] : []),
    ...(teamSize > analysis.recommendedTeamSize ? [`Team increased to ${teamSize} for safe handling`] : []),
    ...(analysis.equipment.some(item => answers["equipment_" + item.id] === false && answers[equipmentSupplyKey(item.id)] !== true) ? ["Missing equipment is routed to provider inventory, rental or purchase"] : []),
  ];
  return { stops, accessMinutes, accessByStop, teamSize, minimumTeamSize, difficultStops, routeMinutes, handlingMinutes, changes };
}

type Intelligence = NonNullable<PlannerAnalysis["intelligence"]>;
type FulfillmentGroup = Intelligence["fulfillment"]["groups"][number];
type Workstream = Intelligence["workstreams"][number];
type FormedTeam = ReturnType<typeof formExecutorTeam>;

type TeamPackage = Pick<PlanOption, "key" | "name" | "badge" | "strategy" | "why" | "inclusions" | "fulfillmentLabel" | "customerParticipation"> & {
  formed: FormedTeam;
  assignments: ServiceAssignment[];
  workMinutes: number;
  laborMinutes: number;
  coordinationCost: number;
  reservationMinutes?: number;
  repositionMinutes?: number;
  priceByTask?: boolean;
};

function groupTeam(analysis: PlannerAnalysis, group: FulfillmentGroup, teamSize: number, difficultAccess: boolean) {
  const streams = analysis.intelligence?.workstreams.filter(stream => group.taskSequences.includes(stream.sequence)) ?? [];
  const crew = Math.max(difficultAccess ? 2 : 1, ...streams.map(stream => stream.recommendedCrew));
  const formed = formExecutorTeam(analysis, streams.length ? crew : teamSize, streams.length ? streams : undefined);
  return { formed, minutes: streams.reduce((total, stream) => total + stream.likelyMinutes, 0) };
}

function paidCrew(stream: Workstream) {
  return stream.customerContribution?.paidCrew ?? Math.max(stream.minimumCrew, stream.recommendedCrew);
}

function coversTaskAssignments(analysis: PlannerAnalysis, option: PlanOption) {
  const roster = new Map(option.teamFormation.map(member => [member.name, member]));
  if (roster.size !== option.teamFormation.length || roster.size < (analysis.rulesGate?.requestedPaidCrew ?? 1)) return false;
  const workstreams = analysis.intelligence?.workstreams ?? [];
  return analysis.tasks.every((_, index) => {
    const sequence = index + 1;
    const assignments = option.serviceAssignments.filter(assignment => assignmentCoversTask(assignment, sequence));
    if (assignments.length !== 1) return false;
    const names = new Set(assignments[0].executors.split(" + "));
    const members = [...names].flatMap(name => {
      const member = roster.get(name);
      return member ? [member] : [];
    });
    const stream = workstreams.find(task => task.sequence === sequence);
    const minimum = (option.customerParticipation && stream?.customerContribution?.paidCrew) || stream?.minimumCrew || 1;
    if (members.length !== names.size || members.length < minimum) return false;
    if (stream?.serviceGroup === "transport" && analysis.routeNodes.length > 1
      && !members.some(member => member.assets?.includes("vehicle"))) return false;
    if (stream?.requiredTrades?.some(trade => !members.some(member => member.role.toLowerCase().includes(trade.toLowerCase())))) return false;
    if (stream?.qualification === "licensed_professional") {
      const trade = stream.domain === "electrical" ? /licensed electrical/i
        : stream.domain === "plumbing" ? /licensed plumbing/i
          : /licensed|licence required/i;
      return members.some(member => trade.test(member.role));
    }
    return true;
  });
}

function customerContribution(analysis: PlannerAnalysis, answers: Answers, recalculated: ReturnType<typeof recalculateJob>) {
  const intelligence = analysis.intelligence;
  if (answers.customer_help !== true || analysis.customerCanHelp === false || !intelligence
    || analysis.rulesGate?.providerClass !== "general_helper" || analysis.rulesGate.riskLevel !== "standard"
    || recalculated.minimumTeamSize !== 1 || recalculated.teamSize > 2 || analysis.recurrence.recurring
    || analysis.routeNodes.length > 1 || analysis.stops.length > 1
    || (analysis.rulesGate.requestedPaidCrew ?? 1) > 1) return;

  const path = `${analysis.sourceText} ${answers.handling_access || ""}`;
  const withoutLevelPath = path.replace(/\b(?:no|without)\s+(?:any\s+)?stairs?\b/gi, "");
  const scopedSafety = [withoutLevelPath, ...analysis.items, answers.handling_contents, answers.handling_size_weight, answers.organization_heavy_items].filter(Boolean).join(" ");
  if (/\b(?:stairs?|stair(?:way|well|case)|flights?|basement|attic|heavy|bulky|oversized|fragile|valuable|appliances?|ladders?|narrow|sharp|hazardous|chemicals?)\b/i.test(scopedSafety.replace(/\b(?:no|nothing)\s+heavy\b/gi, ""))) return;

  const streams = intelligence.workstreams;
  const phases = intelligence.primitives;
  if (!streams.length || !phases.length || streams.some(stream => stream.qualification !== "general_helper")
    || phases.some(phase => phase.qualification && phase.qualification !== "general_helper")) return;

  let scope: string;
  let candidateIds: string[];
  if (streams.every(stream => stream.domain === "organization")) {
    if (/\b(?:off[- ]site|haul|drop[- ]off|take away)\b/i.test(String(answers.disposal_scope ?? ""))) return;
    scope = "Sort and label small, lightweight items at a table while the helper organizes the area. The helper handles lifting, moving and final placement.";
    candidateIds = ["organization_sort", "organization_store"];
  } else if (streams.every(stream => stream.domain === "organization" || stream.domain === "transport_handling")
    && /\bbox(?:es)?\b/i.test(analysis.sourceText)
    && /\b(?:no stairs?|same (?:floor|level)|level path|on one level|ground floor only)\b/i.test(path)) {
    const weights = [analysis.sourceText, answers.handling_size_weight].join(" ").matchAll(/\b(\d+(?:\.\d+)?)\s*(kg|lb|lbs|pounds?)\b/gi);
    const kg = Math.max(0, ...Array.from(weights, weight => Number(weight[1]) * (weight[2].toLowerCase() === "kg" ? 1 : 0.453592)));
    const contents = String(answers.handling_contents || analysis.sourceText);
    if (kg <= 0 || kg > 10 || !/\b(?:ordinary household items|clothes|linens|lightweight contents)\b/i.test(contents)) return;
    scope = "Label the light boxes and clear loose, lightweight items from the same-level path. The helper checks the path, carries the boxes and places them where you agreed.";
    candidateIds = ["organization_sort", "organization_store", "onsite_box_assess", "onsite_box_finish", "onsite_handling_assess", "onsite_handling_finish"];
  } else {
    return;
  }

  const minutes = phases
    .filter(phase => candidateIds.some(id => phase.id === id || phase.id.startsWith(id + "_")))
    .reduce((total, phase) => total + Math.floor(phase.unitMinutes / 3), 0);
  if (minutes >= 5) return { scope, minutes };
}

function alternatePackage(plan: TeamPackage, key: PlanKey, alternate: 1 | 2): TeamPackage {
  const formed = alternateExecutorTeam(plan.formed, alternate);
  const replacements = new Map(plan.formed.members.map((member, index) => [member.name, formed.members[index].name]));
  const comparison = executorTeamComparison(formed);
  const availableMetric = alternate === 1 ? comparison.experience : comparison.reviews;
  const emphasis = alternate === 1 ? "More completed jobs" : "Higher customer rating";
  const comparisonName = /\d/.test(availableMetric) ? emphasis : alternate === 1 ? "Alternate crew" : "Another crew option";
  const name = plan.customerParticipation ? "Another extra-hand match"
    : plan.assignments.length > 1 ? "Alternate specialist team"
      : comparisonName;
  return {
    ...plan,
    key,
    name,
    formed,
    assignments: plan.assignments.map(assignment => ({
      ...assignment,
      executors: assignment.executors.split(" + ").map(name => replacements.get(name) ?? name).join(" + "),
    })),
  };
}

export function optionsFor(analysis: PlannerAnalysis, answers: Answers): PlanOption[] {
  return evaluatePlanOptions(analysis, answers).options;
}

export function evaluatePlanOptions(analysis: PlannerAnalysis, answers: Answers) {
  answers = { ...analysis.extractedAnswers, ...answers };
  analysis = { ...analysis, extractedAnswers: answers };
  const recalculated = recalculateJob(analysis, answers);
  const intelligence = analysis.intelligence;
  const providerClass = analysis.rulesGate?.providerClass;
  const regulated = providerClass === "licensed_professional" || providerClass === "regulated_care_provider" || providerClass === "specialist_only"
    || ["personal_care", "medication", "cognitive", "utilities", "regulated"].some(key => answers[key] === true);
  const base: Record<JobCategory, number> = { moving: 65, installation: 60, cleaning: 75, elder_support: 40, general: 55 };
  const baseLabor = intelligence?.estimate.personMinutes || recalculated.handlingMinutes * recalculated.teamSize;
  const laborRate = regulated ? 65 : 48;
  const minimumPrice = base[analysis.category] + (regulated ? 30 : 0);
  const routeCost = analysis.routeNodes.length > 1 ? Math.ceil(recalculated.routeMinutes * 0.65) : 0;
  const tasks = analysis.tasks.length || 1;
  const allTasks = tasks === 1 ? "Task 1" : `Tasks 1–${tasks}`;
  const crew = formExecutorTeam(analysis, recalculated.teamSize);
  const fullService: TeamPackage = {
    key: "recommended",
    name: "Doneeo-managed service",
    badge: "Matched to your plan",
    strategy: "The matched team handles every step of your confirmed plan.",
    why: "Doneeo matches the skills and crew the work requires, coordinates equipment and keeps the job in one order through final approval.",
    inclusions: ["All confirmed tasks", "Equipment and materials coordinated", "One order and completion tracker"],
    fulfillmentLabel: "One customer order · one matched team",
    formed: crew,
    assignments: [{ title: "Matched execution team", executors: crew.members.map(member => member.name).join(" + "), tasks: allTasks, handoff: "The same team stays responsible through final approval.", arrival: "Starts at the first confirmed location", departure: "Finishes after the final task is approved" }],
    workMinutes: recalculated.handlingMinutes,
    laborMinutes: baseLabor,
    coordinationCost: 0,
  };

  const groups = intelligence?.fulfillment.mode === "coordinated_specialists" ? intelligence.fulfillment.groups : [];
  const transport = groups.find(group => group.id === "transport_unit");
  const inHome = groups.find(group => group.id === "in_home_unit");
  const groupedSequences = [...(transport?.taskSequences ?? []), ...(inHome?.taskSequences ?? [])];
  const hasFullSplit = groupedSequences.length === tasks && new Set(groupedSequences).size === tasks
    && groupedSequences.every(sequence => sequence >= 1 && sequence <= tasks);
  const streams = intelligence?.workstreams ?? [];
  const contributions = streams.flatMap(stream => stream.customerContribution
    ? [{ title: stream.title, ...stream.customerContribution }] : []);
  const contributionScope = contributions.map(contribution => `${contribution.title} · ${contribution.description}`).join(" ");
  const cooperation = contributions.length
    ? { scope: contributionScope, minutes: contributions.reduce((sum, contribution) => sum + contribution.paidMinutesSaved, 0) }
    : customerContribution(analysis, answers, recalculated);
  const assistedCrewSize = contributions.length ? Math.max(1, ...streams.map(paidCrew)) : recalculated.minimumTeamSize;
  const sharedTeam = cooperation && formExecutorTeam(analysis, assistedCrewSize);
  let packages = [fullService];

  if (analysis.handlingAndDelivery && transport && inHome && hasFullSplit) {
    const { onsiteAddress } = analysis.handlingAndDelivery;
    const onsiteStream = streams.find(stream => stream.sequence === 1)!;
    const transportStreams = streams.filter(stream => transport.taskSequences.includes(stream.sequence));
    const localTeam = formExecutorTeam(analysis, paidCrew(onsiteStream), [onsiteStream]);
    const delivery = formExecutorTeam(analysis, Math.max(...transportStreams.map(paidCrew)), transportStreams);
    const sameAddress = onsiteAddress.toLowerCase() === analysis.routeNodes[0].location.toLowerCase();
    const customerParticipation = onsiteStream.customerContribution?.description;
    const continuousCrew = formExecutorTeam(analysis, Math.max(localTeam.members.length, delivery.members.length));
    const sameCrewSize = streams.every(stream => paidCrew(stream) === continuousCrew.members.length);
    const continuousAssignments = sameCrewSize
      ? [{ ...fullService.assignments[0], executors: continuousCrew.members.map(member => member.name).join(" + ") }]
      : streams.map(stream => ({
        title: stream.title,
        executors: continuousCrew.members.slice(0, paidCrew(stream)).map(member => member.name).join(" + "),
        tasks: `Task ${stream.sequence}`,
        handoff: stream.completionGate,
        arrival: stream.sequence === 1 ? onsiteAddress : "At the confirmed stop after the prior task",
        departure: "After the assigned task is complete",
      }));
    const continuous: TeamPackage = {
      ...fullService,
      name: continuousCrew.members.length === 1 ? "One executor throughout" : "One team throughout",
      badge: "Continuous service",
      strategy: "The same crew completes the indoor move, then picks up and delivers the item.",
      why: "One crew stays responsible for the complete order and brings the vehicle and tools needed for each step.",
      formed: continuousCrew,
      assignments: continuousAssignments,
      customerParticipation,
      reservationMinutes: streams.reduce((total, stream) => total + Math.max(0, continuousCrew.members.length - paidCrew(stream)) * stream.likelyMinutes, 0),
      repositionMinutes: sameAddress ? 0 : 25,
    };
    const splitPackage = (key: PlanKey, onsite: FormedTeam, transportTeam: FormedTeam, name = "Separate crews by task"): TeamPackage => ({
      ...fullService,
      key,
      name,
      badge: "Coordinated by Doneeo",
      strategy: "A local crew handles the room-to-room move. A separate delivery crew picks up and transports the item.",
      why: "Doneeo schedules the crews in order, with each crew paid for its assigned part.",
      fulfillmentLabel: "One customer order · two scheduled crews",
      customerParticipation,
      formed: { members: [...onsite.members, ...transportTeam.members], formationType: "Doneeo assembled team" },
      assignments: [
        { title: inHome.title, executors: onsite.members.map(member => member.name).join(" + "), tasks: "Task 1", handoff: "Doneeo marks the indoor move complete before the delivery crew starts its assignment.", arrival: onsiteAddress, departure: "After the furniture is placed and checked" },
        ...(paidCrew(transportStreams[0]) === paidCrew(transportStreams[1])
          ? [{ title: transport.title, executors: transportTeam.members.map(member => member.name).join(" + "), tasks: "Tasks 2–3", handoff: "The delivery crew records pickup condition and delivery receipt.", arrival: "At the confirmed pickup address after the indoor move", departure: "After delivery is confirmed" }]
          : transportStreams.map(stream => ({
            title: stream.sequence === 2 ? "Pickup" : "Delivery",
            executors: transportTeam.members.slice(0, paidCrew(stream)).map(member => member.name).join(" + "),
            tasks: `Task ${stream.sequence}`, handoff: stream.completionGate,
            arrival: stream.sequence === 2 ? "At the confirmed pickup address" : "At the confirmed delivery address",
            departure: stream.sequence === 2 ? "After condition and loading checks" : "After delivery is confirmed",
          }))),
      ],
      coordinationCost: 15,
    });
    const split = splitPackage("budget", alternateExecutorTeam(localTeam, 1), delivery);
    packages = sameCrewSize
      ? [continuous, split, { ...alternatePackage(continuous, "complete", 2), name: continuousCrew.members.length === 1 ? "Alternate solo executor" : "Alternate continuous crew" }]
      : [
        split,
        continuous,
        splitPackage("complete", localTeam, alternateExecutorTeam(delivery, 2), "Another scheduled crew option"),
      ];
  } else if (transport?.taskSequences.length && inHome?.taskSequences.length && hasFullSplit) {
    const pickup = groupTeam(analysis, transport, recalculated.teamSize, recalculated.difficultStops > 0);
    const finish = groupTeam(analysis, inHome, recalculated.teamSize, recalculated.difficultStops > 0);
    const members = [...new Map([...pickup.formed.members, ...finish.formed.members].map(member => [member.name, member])).values()];
    const groupCount = (group: FormedTeam) => group.members.length;
    const transportFirst = Math.min(...transport.taskSequences) < Math.min(...inHome.taskSequences);
    const firstService = transportFirst ? transport : inHome;
    const secondService = transportFirst ? inHome : transport;
    const handoffAfter = Math.max(...firstService.taskSequences);
    const hasSingleHandoff = handoffAfter < Math.min(...secondService.taskSequences);
    const transportAssignment: ServiceAssignment = {
      title: `Service ${transportFirst ? "A" : "B"} · ${transport.title}`,
      executors: pickup.formed.members.map(member => member.name).join(" + "),
      tasks: "Tasks " + transport.taskSequences.join(", "),
      handoff: "Doneeo records each collection and delivery in the confirmed sequence.",
      handoffAfterTask: transportFirst && hasSingleHandoff ? handoffAfter : undefined,
      arrival: transportFirst ? "Starts at the confirmed pickup location" : "Starts at the confirmed pickup after the preceding on-site work",
      departure: "After the assigned deliveries are confirmed",
    };
    const onsiteAssignment: ServiceAssignment = {
      title: `Service ${transportFirst ? "B" : "A"} · ${inHome.title}`,
      executors: finish.formed.members.map(member => member.name).join(" + "),
      tasks: "Tasks " + inHome.taskSequences.join(", "),
      handoff: "Doneeo records completion of each assigned on-site task.",
      handoffAfterTask: !transportFirst && hasSingleHandoff ? handoffAfter : undefined,
      arrival: transportFirst ? "Starts at the confirmed service location after the preceding delivery" : "Starts at the confirmed service location",
      departure: "After the assigned on-site work is approved",
    };
    const shared = { members, formationType: "Doneeo assembled team" as const };
    const split: TeamPackage = {
      ...fullService,
      key: "budget",
      name: "Coordinated specialists",
      badge: "Scheduled by task",
      strategy: "A delivery crew and an in-home crew cover their assigned steps. Doneeo coordinates the handoff.",
      why: "Each specialist is scheduled for the work that needs their skills. The delivery and in-home teams follow the same order, and the handoff is recorded in your tracker.",
      inclusions: ["Vehicle-equipped delivery crew", "Qualified in-home crew", "Doneeo-managed handoff and one work order"],
      fulfillmentLabel: "One customer order · two specialist services",
      formed: shared,
      assignments: transportFirst ? [transportAssignment, onsiteAssignment] : [onsiteAssignment, transportAssignment],
      coordinationCost: 15,
    };
    const coveredMinutes = (members.length - groupCount(pickup.formed)) * (pickup.minutes + recalculated.routeMinutes)
      + (members.length - groupCount(finish.formed)) * finish.minutes;
    const continuous: TeamPackage = {
      ...fullService,
      name: "One team throughout",
      badge: "One team on site",
      strategy: "The same matched crew stays with the job from the first task through the last confirmed step.",
      why: "The crew reserves a single continuous window for your complete order, including the time some specialists need to stay available between their assigned steps.",
      inclusions: ["Same crew from start to completion", "One continuous arrival window", "Team lead coordinates every task"],
      fulfillmentLabel: "One customer order · one continuous team",
      formed: shared,
      assignments: [{ ...fullService.assignments[0], title: "Continuous execution team", executors: members.map(member => member.name).join(" + ") }],
      reservationMinutes: Math.ceil(coveredMinutes * 0.5),
    };
    packages = coveredMinutes ? [split, continuous] : [continuous];
  } else if (contributions.length && streams.length > 1) {
    const taskTeams = streams.map(stream => ({ stream, team: formExecutorTeam(analysis, paidCrew(stream), [stream]) }));
    const members = [...new Map(taskTeams.flatMap(({ team }) => team.members.map(member => [member.name, member] as const))).values()];
    const byTask: TeamPackage = {
      ...fullService,
      name: "Matched by task",
      strategy: "Use the right skills and crew for each task, including your agreed contribution.",
      why: "Each executor is scheduled and priced for the steps they are assigned.",
      customerParticipation: contributionScope,
      formed: { members, formationType: members.length === 1 ? "Solo executor" : "Doneeo assembled team" },
      assignments: taskTeams.map(({ stream, team }) => ({
        title: stream.title,
        executors: team.members.map(member => member.name).join(" + "),
        tasks: `Task ${stream.sequence}`,
        handoff: stream.customerContribution?.description ?? stream.completionGate,
        arrival: "According to the confirmed task sequence",
        departure: "After the assigned work is checked",
      })),
      fulfillmentLabel: "One customer order · assignments by task",
      priceByTask: true,
    };
    packages = [byTask, alternatePackage(byTask, "budget", 1), alternatePackage(byTask, "complete", 2)];
  } else if (cooperation && sharedTeam && sharedTeam.members.length === 1) {
    const formed = sharedTeam;
    const onePersonMinutes = intelligence?.manpower.alternatives.find(option => option.people === formed.members.length)?.estimatedMinutes ?? recalculated.handlingMinutes;
    const assisted: TeamPackage = {
      ...fullService,
      key: "budget",
      name: "An extra hand",
      badge: "Lower estimated cost",
      strategy: "Work alongside a matched helper on a clearly defined part of the plan.",
      why: "Sharing the agreed light tasks reduces the paid labour estimate. Doneeo still coordinates the job, and the helper remains responsible for the assigned work.",
      inclusions: ["One matched helper handles the remaining work", "Same equipment plan, order and tracker"],
      fulfillmentLabel: "One customer order · helper and customer",
      customerParticipation: cooperation.scope,
      formed,
      assignments: [{ ...fullService.assignments[0], title: "Helper and customer", executors: formed.members.map(member => member.name).join(" + "), handoff: cooperation.scope }],
      workMinutes: Math.max(5, onePersonMinutes - cooperation.minutes),
      laborMinutes: Math.max(5, baseLabor - cooperation.minutes),
    };
    packages = contributions.length && fullService.formed.members.length > sharedTeam.members.length
      ? [assisted, { ...alternatePackage(assisted, "recommended", 1), name: "Alternate helper" }, { ...alternatePackage(assisted, "complete", 2), name: "Another helper option" }]
      : [assisted, fullService];
  }

  const ownedEquipment = new Set(intelligence?.resources.filter(item => item.status === "customer_confirmed").map(item => item.id));
  const requestedRentals = new Set(intelligence?.resources.filter(item => item.status === "rental_requested").map(item => item.id));
  const unavailable: Partial<Record<PlanKey, string>> = {};
  const blockedRentals = new Map<string, { id: string; name: string }>();
  const quote = (plan: TeamPackage): PlanOption => {
    const formed = plan.formed;
    const mixed = analysis.handlingAndDelivery && intelligence;
    const costedStreams = mixed || plan.priceByTask ? streams : [];
    const membersForTask = (sequence: number) => {
      const names = serviceForTask(plan.assignments, sequence)?.executors.split(" + ") ?? [];
      return formed.members.filter(member => names.includes(member.name));
    };
    const equipmentRows = analysis.equipment.map(item => {
      const customerSupplied = answers[equipmentSupplyKey(item.id)] === true;
      const equipmentAnswer = answers[`equipment_${item.id}`];
      const customerHas = customerSupplied || equipmentAnswer === true || (equipmentAnswer !== false && ownedEquipment.has(item.id))
        || (item.id === "mounting_hardware" && answers.mount_hardware_status === "All available");
      const assignedStreams = streams.filter(stream => stream.resourceIds.includes(item.id));
      const providerHas = !requestedRentals.has(item.id) && (assignedStreams.length
        ? assignedStreams.every(stream => membersForTask(stream.sequence).some(member => member.assets.includes(item.id)))
        : formed.members.some(member => member.assets.includes(item.id)));
      const source = customerHas ? "Customer" as const : providerHas ? "Provider" as const : item.supplyType === "consumable" ? "Purchase" as const : "Rental" as const;
      return { id: item.id, name: item.name, source, cost: customerHas || providerHas ? 0 : item.rentalEstimate, availability: source === "Rental" ? "Rental stock and pickup hours pending" : source === "Purchase" ? "Supply price and stock pending" : source === "Provider" ? "Sample kit · availability pending" : "Confirmed by customer", customerSupplied };
    });
    const rentalCost = equipmentRows.filter(item => item.source === "Rental").reduce((total, item) => total + item.cost, 0);
    const purchaseCost = equipmentRows.filter(item => item.source === "Purchase").reduce((total, item) => total + item.cost, 0);
    const rentalTotal = rentalCost + purchaseCost;
    const rentals = equipmentRows.filter(item => item.source === "Rental");
    const purchases = equipmentRows.filter(item => item.source === "Purchase");
    const setupMinutes = analysis.preparation.filter(step => step.kind === "equipment").reduce((sum, step) => sum + Math.max(0, step.durationMinutes), 0);
    const proposedMinutes = (kind: "rental" | "materials") =>
      analysis.preparation.filter(step => step.kind === kind).reduce((sum, step) => sum + Math.max(0, step.durationMinutes), 0);
    const rentalPickupMinutes = rentals.length ? Math.max(rentals.length * 20, proposedMinutes("rental")) : 0;
    const rentalReturnMinutes = rentals.length * 20;
    const purchaseMinutes = purchases.length ? Math.max(purchases.length * 15, proposedMinutes("materials")) : 0;
    const rentalMinutes = rentalPickupMinutes + rentalReturnMinutes + purchaseMinutes;
    const rentalLogistics = rentals.length ? "Doneeo coordinates rental pickup before service and return after use" : purchases.length ? "Doneeo sources the listed supplies before service" : "No rental or supply-purchase trip planned";
    const crewHourlyRate = (members: FormedTeam["members"]) => members.reduce((sum, member) => sum + executorHourlyRate(member, laborRate), 0);
    const averageRate = crewHourlyRate(formed.members) / Math.max(formed.members.length, 1);
    const phaseLabour = costedStreams.length
      ? costedStreams.reduce((sum, stream) => {
        const team = membersForTask(stream.sequence);
        const contribution = stream.customerContribution;
        const minutesSaved = contribution && team.length >= Math.max(stream.minimumCrew, stream.recommendedCrew)
          ? contribution.paidMinutesSaved / team.length : 0;
        return sum + Math.max(0, stream.likelyMinutes - minutesSaved) * crewHourlyRate(team);
      }, 0) / 60
      : (plan.laborMinutes + recalculated.accessMinutes) / 60 * averageRate;
    const laborCost = Math.max(minimumPrice, Math.ceil(phaseLabour));
    const reservationCost = Math.ceil((plan.reservationMinutes || 0) / 60 * averageRate);
    const repositionMinutes = plan.repositionMinutes ?? 0;
    const deliveryWorkers = new Set(membersForTask(3).map(member => member.name));
    const travelCrew = mixed ? membersForTask(2).filter(member => deliveryWorkers.has(member.name)) : [];
    const drivingLabor = mixed ? Math.ceil((recalculated.routeMinutes + repositionMinutes) / 60 * crewHourlyRate(travelCrew)) : 0;
    const vehicleCost = routeCost + Math.ceil(repositionMinutes * .65);
    const handoffMinutes = 5 * plan.assignments.filter(assignment => assignment.handoffAfterTask !== undefined).length;
    const totalMinutes = Math.ceil(plan.workMinutes / 5) * 5 + recalculated.routeMinutes + repositionMinutes + handoffMinutes + (intelligence?.estimate.bufferMinutes || 0) + (mixed ? 11 : 5);
    const duration = Math.floor(totalMinutes / 60) + "h" + String(totalMinutes % 60).padStart(2, "0");
    const { timing, conflict } = evaluateQuoteTiming(analysis, { serviceMinutes: totalMinutes, setupMinutes, purchaseMinutes,
      rentalPickupMinutes, rentalReturnMinutes, equipmentNeedsConfirmation: equipmentRows.some(item => item.source !== "Customer") });
    if (conflict) {
      unavailable[plan.key] = conflict.message;
      if (conflict.kind === "rental") {
        for (const { id, name } of rentals) blockedRentals.set(id, { id, name });
      }
    }
    const credential = providerClass === "regulated_care_provider" ? "Care credentials and permitted scope must be verified before booking"
      : providerClass === "specialist_only" ? "Specialist eligibility and safeguards must be verified before booking"
      : regulated ? "Applicable professional licence, insurance and task eligibility required"
      : "Task skills, identity and equipment checked before booking";
    const count = formed.members.length;
    const comparison = executorTeamComparison(formed);
    return {
      key: plan.key, name: plan.name, badge: plan.badge, strategy: analysis.visitSchedule ? "One collection cycle includes two visits. The estimate covers active work across both visits." : plan.strategy, why: plan.why, inclusions: plan.inclusions,
      customerParticipation: plan.customerParticipation, fulfillmentLabel: plan.fulfillmentLabel, serviceAssignments: plan.assignments,
      duration, repositionMinutes: plan.repositionMinutes, team: count + (count === 1 ? " executor" : " executors"), teamFormation: formed.members, formationType: formed.formationType, credential,
      equipment: "Equipment and materials itemized below", match: "Skill, eligibility, equipment and availability",
      provider: formed.members.map(member => member.name).join(" + "),
      providerRating: count === 1 ? formed.members[0].rating : count + " matched executors",
      comparison: { ...comparison, availability: analysis.visitSchedule
        ? "Both visits require calendar confirmation" : "Sample · " + comparison.availability + " · confirmation pending" },
      rentalLogistics, rentalMinutes, rentalTotal, equipmentRows, timing,
      price: laborCost + drivingLabor + vehicleCost + rentalTotal + plan.coordinationCost + reservationCost,
      breakdown: [
        `Labour & access $${laborCost}`,
        ...(drivingLabor ? [`Crew travel time $${drivingLabor}`] : []),
        ...(vehicleCost ? [`Transportation $${vehicleCost}`] : []),
        ...(rentalCost ? [`Equipment rental $${rentalCost}`] : []),
        ...(purchaseCost ? [`Materials purchase $${purchaseCost}`] : []),
        ...(plan.coordinationCost ? [`Doneeo coordination $${plan.coordinationCost}`] : []),
        ...(reservationCost ? [`Continuous crew reservation $${reservationCost}`] : []),
      ],
    };
  };

  const build = (plan: TeamPackage) => {
    const option = quote(plan);
    if (!coversTaskAssignments(analysis, option)) {
      unavailable[plan.key] = "This crew does not cover every task, qualification and equipment requirement. Review the confirmed plan.";
    }
    return option;
  };
  let options = packages.map(build);
  if (options.length === 2 && options.every(option => !unavailable[option.key])
    && options[0].customerParticipation && options[0].price >= options[1].price) {
    const losingKey = options[0].key;
    options = options.slice(1);
    packages = packages.filter(plan => plan.key !== losingKey);
  }
  if (packages.length === 1) {
    const [base] = packages;
    options = [{ ...options[0], name: "Matched to your plan" },
      ...(["budget", "recommended", "complete"] as const).filter(key => key !== base.key)
        .map((key, index) => build(alternatePackage(base, key, index === 0 ? 1 : 2)))];
  } else if (packages.length === 2) {
    const alternateBase = options.filter(option => !unavailable[option.key]).sort((left, right) => left.price - right.price)[0] ?? options[0];
    const key = (["budget", "recommended", "complete"] as const).find(key => !options.some(option => option.key === key))!;
    options.push(build(alternatePackage(packages.find(plan => plan.key === alternateBase.key)!, key, 1)));
  }
  options = options.filter(option => !unavailable[option.key]).sort((left, right) => left.price - right.price);
  return { options, unavailable, reason: options.length ? undefined : Object.values(unavailable)[0],
    blockedRentals: options.length ? [] : [...blockedRentals.values()] };
}
