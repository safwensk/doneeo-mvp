import assert from "node:assert/strict";
import test from "node:test";

import { applyCustomerAnswers, buildJobIntelligence } from "../lib/job-intelligence";
import { enforceSafety, extractStreetAddresses, fallbackAnalysis } from "../lib/planner";
import { applyDoneeoRulesGate } from "../lib/rules-gate";
import { augmentWithHouseholdKnowledge } from "../lib/work-ontology";
import { recognizeHouseholdItems } from "../lib/household-catalog";

function plan(request: string, answers: Record<string, string | boolean> = {}) {
  const analyzed = enforceSafety(augmentWithHouseholdKnowledge(fallbackAnalysis(request)));
  const answered = applyCustomerAnswers(analyzed, answers);
  return buildJobIntelligence(applyDoneeoRulesGate(enforceSafety(answered)));
}

function questionConcepts(result: ReturnType<typeof plan>) {
  return result.questions.map(question => `${question.id} ${question.label}`.toLowerCase()).join(" | ");
}

test("confirmed participation reduces paid staffing only for the scoped safe activity", () => {
  const answers = {
    customer_help__onsite_handling: true,
    handling_access: "Clear path on one level, no stairs",
    handling_size_weight: "20 kg",
    delivery_item_size: "40 inch, 15 kg",
    delivery_packaging: true,
    delivery_pickup_access: "Ground floor, clear level path",
    delivery_dropoff_access: "Second floor, stairs, no elevator",
    schedule: "Tomorrow at 10:00 AM",
  };
  const request = "Help move couch form one room to another then take tv from enjou to sherbook";
  const unknown = plan(request, { ...answers, customer_help__onsite_handling: false });
  const result = plan(request, answers);
  assert.deepEqual(result.intelligence?.workstreams.map(stream => stream.minimumCrew), [2, 1, 2]);
  assert.deepEqual(result.intelligence?.workstreams.map(stream => stream.customerContribution?.paidCrew), [1, undefined, undefined]);
  assert.ok(unknown.intelligence?.workstreams.every(stream => !stream.customerContribution));
  const unsafe = plan(request, { ...answers, handling_access: "There are stairs and a tight turn." });
  assert.ok(unsafe.intelligence?.workstreams.every(stream => !stream.customerContribution));
});

test("volunteered sorting applies to the organization task and preserves qualified electrical work", () => {
  const result = plan("Help me to organize my garage, then install the hardwired light fixture. I can help with sorting.", {
    schedule: "Tomorrow at 10:00 AM",
    service_address: "200 Rue Exemple, Montréal",
    organization_size: "Small single garage, lightly filled",
    organization_heavy_items: "None",
    sorting_decisions: "I will decide during the job",
    disposal_scope: "Organize only",
    fixture_parts: "Replacement fixture available",
    work_height: "8 feet",
  });
  const [organization, electrical] = result.intelligence?.workstreams ?? [];
  assert.equal(organization?.domain, "organization");
  assert.equal(organization?.customerContribution?.paidCrew, 1);
  assert.equal(electrical?.qualification, "licensed_professional");
  assert.equal(electrical?.customerContribution, undefined);
  assert.ok(!result.intelligence?.unresolved.some(detail => detail.includes("missing this requested work")));
});

test("a plan cannot become ready when its streams omit a second explicit task", () => {
  const incomplete = plan("Clean a small bathroom at 200 Rue Exemple, Montréal tomorrow at 10 AM");
  const result = buildJobIntelligence({
    ...incomplete,
    sourceText: "Clean a small bathroom at 200 Rue Exemple, Montréal tomorrow at 10 AM, then mount a 50-inch TV.",
    questions: [],
    rulesGate: incomplete.rulesGate && { ...incomplete.rulesGate, status: "cleared" },
  });
  assert.equal(result.intelligence?.estimate.ready, false);
  assert.equal(result.rulesGate?.status, "blocked");
  assert.ok(result.rulesGate?.issues.some(issue => issue.code === "scope.unplanned_outcome" && issue.detail.includes("mount a 50-inch TV")));
});

test("household item aliases prefer the specific item without losing separate mentions", () => {
  assert.deepEqual(recognizeHouseholdItems("Move a dish washer").map(item => item.id), ["dishwasher"]);
  assert.deepEqual(recognizeHouseholdItems("Move a pool table").map(item => item.id), ["pool_table"]);
  assert.deepEqual(recognizeHouseholdItems("Move a table and a lamp").map(item => item.id), ["dining_table", "lamp"]);
});

test("a short Costco fridge request activates the refrigerator knowledge layer", () => {
  const result = plan("Pick up a fridge from Costco.");
  const concepts = questionConcepts(result);

  assert.ok(result.items.some(item => /refrigerator/i.test(item)));
  assert.ok(result.understoodFacts.some(fact => /household catalog match: refrigerator/i.test(fact)));
  assert.match(concepts, /refrigerator_details|refrigerator_condition|refrigerator_pickup_ready/);
  assert.ok(result.questions.some(question => question.id === "service_address" && /delivery location|delivery address/i.test(question.label)));
  assert.equal(result.rulesGate?.domains.find(domain => domain.id === "routing")?.status, "attention");
  assert.match(result.rulesGate?.domains.find(domain => domain.id === "routing")?.detail || "", /destination|final route node/i);
});

test("thirteen boxes inside one property never invents recurrence or driving", () => {
  const result = plan("Move 13 boxes from my basement to my house.");
  const concepts = questionConcepts(result);
  const options = result.intelligence?.manpower.alternatives || [];

  assert.equal(result.title, "Moving and physical handling");
  assert.equal(result.routeNodes.length, 0);
  assert.equal(result.stops.length, 0);
  assert.equal(result.recurrence.recurring, false);
  assert.equal(result.intelligence?.estimate.routeMinutes, 0);
  assert.equal(result.intelligence?.manpower.minimum, 1);
  assert.equal(result.intelligence?.manpower.recommended, 2);
  assert.deepEqual(options.map(option => option.people), [1, 2, 3]);
  assert.ok(options[0].estimatedMinutes > options[1].estimatedMinutes);
  assert.ok(options[1].estimatedMinutes > options[2].estimatedMinutes);
  assert.match(concepts, /handling_access/);
  assert.match(concepts, /handling_size_weight/);
  assert.doesNotMatch(concepts, /frequency|how often|recurr|repeat|elevator|vehicle|pickup|delivery/);
});

test("pickup wording for boxes inside one property never creates a van or route", () => {
  const request = "Pickup 15 box from my basement to put it inside my house this Saturday at 10 am at 12395 av Roland Paradis";
  const result = plan(request);
  const alternatives = result.intelligence?.manpower.alternatives || [];

  assert.deepEqual(extractStreetAddresses(request), ["12395 av Roland Paradis"]);
  assert.equal(result.category, "general");
  assert.equal(result.title, "Moving and physical handling");
  assert.deepEqual(result.tasks, ["Carry and place 15 boxes within the property"]);
  assert.equal(result.routeNodes.length, 0);
  assert.equal(result.stops.length, 0);
  assert.equal(result.intelligence?.estimate.routeMinutes, 0);
  assert.ok(!result.equipment.some(item => ["vehicle", "straps", "blankets"].includes(item.id)));
  assert.ok(result.questions.some(question => question.id === "handling_destination"));
  assert.ok(result.questions.some(question => question.id === "handling_access"));
  assert.doesNotMatch(questionConcepts(result), /pickup_address|delivery_address|vehicle_access|frequency/);
  assert.deepEqual(alternatives.map(option => option.people), [1, 2, 3]);
  assert.ok(alternatives[0].estimatedMinutes > alternatives[1].estimatedMinutes);
  assert.ok(alternatives[1].estimatedMinutes > alternatives[2].estimatedMinutes);
  assert.ok(!result.understoodFacts.some(fact => /address supplied:\s*15 box/i.test(fact)));
});

test("completed on-site box intake can build estimates without a hidden final question", () => {
  const result = plan("Take 25 boxes from my basement and put them inside the house this Saturday at 10 am at 12395 av Roland Paradis", {
    handling_destination: "Main-floor storage room",
    handling_access: "One flight of stairs, clear path and normal-width door",
    handling_size_weight: "Largest box is about 12 kg",
    handling_contents: "Ordinary household items",
  });

  assert.equal(result.questions.length, 0);
  assert.equal(result.intelligence?.estimate.ready, true);
  assert.equal(result.intelligence?.estimate.routeMinutes, 0);
  assert.equal(result.intelligence?.manpower.minimum, 1);
  assert.equal(result.intelligence?.manpower.recommended, 2);
  assert.deepEqual(result.intelligence?.manpower.alternatives.map(option => option.people), [1, 2, 3]);
  assert.ok((result.intelligence?.manpower.alternatives[0].estimatedMinutes || 0) > (result.intelligence?.manpower.alternatives[1].estimatedMinutes || 0));
});

test("answers change on-site box manpower and duration", () => {
  const request = "Move 13 boxes from my basement to my house.";
  const easy = plan(request, {
    service_address: "25 Pine Street, Montréal",
    handling_destination: "Main-floor storage room",
    handling_access: "One flight of stairs with a clear wide path",
    handling_size_weight: "8 kg",
    handling_contents: "Ordinary household items",
    schedule: "Saturday at 10 a.m.",
  });
  const difficult = plan(request, {
    service_address: "25 Pine Street, Montréal",
    handling_destination: "Main-floor storage room",
    handling_access: "Two narrow flights with tight turns",
    handling_size_weight: "28 kg",
    handling_contents: "Some fragile or valuable items",
    schedule: "Saturday at 10 a.m.",
  });

  assert.equal(easy.questions.length, 0);
  assert.equal(difficult.questions.length, 0);
  assert.equal(easy.intelligence?.estimate.routeMinutes, 0);
  assert.equal(difficult.intelligence?.estimate.routeMinutes, 0);
  assert.equal(difficult.intelligence?.manpower.minimum, 2);
  assert.ok((difficult.intelligence?.estimate.executionMinutes || 0) > (easy.intelligence?.estimate.executionMinutes || 0));
});

test("address-to-address boxes keep a real transport route", () => {
  const result = plan("Tomorrow at 9 a.m., pick up 13 boxes at 10 Main Street, Laval, and deliver them to 25 Pine Street, Montréal.");

  assert.equal(result.routeNodes.length, 2);
  assert.equal(result.routeNodes[0].location, "10 Main Street, Laval");
  assert.ok((result.intelligence?.estimate.routeMinutes || 0) > 0);
  assert.ok(result.intelligence?.resources.some(resource => resource.id === "vehicle"));
  assert.equal(result.recurrence.recurring, false);
});

test("dishwasher delivery and installation remains a composite work order", () => {
  const result = plan("Tomorrow at 10:00 a.m., pick up a dishwasher already paid for and ready at Costco Boucherville, deliver it to my apartment at 12385 Rivière-des-Prairies, apartment 5, then install and test it. Existing water, drain and electrical connections are accessible. No old dishwasher is installed.");

  assert.equal(result.routeNodes.length, 2);
  assert.ok(result.tasks.some(task => /install/i.test(task)));
  assert.ok(result.intelligence?.domains?.some(domain => domain.id === "transport_handling"));
  assert.ok(result.intelligence?.domains?.some(domain => domain.id === "appliance_installation"));
  assert.ok(result.intelligence?.primitives.some(phase => phase.id === "connect_appliance"));
  assert.ok((result.intelligence?.estimate.executionMinutes || 0) >= 200);
  assert.ok((result.intelligence?.estimate.rangeHigh || 0) > (result.intelligence?.estimate.rangeLow || 0));
  assert.ok(!result.questions.some(question => ["retailer_pickup_status", "dishwasher_connection_scope", "old_dishwasher"].includes(question.id)));
});

test("informal dishwasher pickup and installation asks for missing route and technical facts", () => {
  const request = "i wantyou to pick up dishwasher and unstal it in to y appartement";
  const result = plan(request);
  assert.equal(result.sourceText, request);
  assert.deepEqual(result.routeNodes, []);
  assert.equal(result.rulesGate?.status, "needs_information");
  const questionIds = result.questions.filter(question => question.required !== false).map(question => question.id);
  assert.deepEqual(questionIds.slice(0, 4), ["pickup_address", "service_address", "stop_2_floor", "stop_2_elevator"]);
  for (const id of ["dishwasher_model", "dishwasher_connection_scope", "dishwasher_power_connection", "dishwasher_parts", "old_dishwasher"]) {
    assert.ok(questionIds.includes(id), id);
  }
  assert.ok(!questionIds.includes("old_dishwasher_removal"));
  assert.ok(!questionIds.includes("dishwasher_details"));
});

test("a misspelled dishwasher pickup followed by a passive box request opens two task blocks before either is fully clarified", () => {
  const request = "i want someone to pickup dishwasher form coscto enjou and bring it to my appartement and unstale it after this i have 10 boxes need to to be taken from my appartment to my garage in the bassment";
  const result = plan(request);
  assert.equal(result.sourceText, request);
  assert.deepEqual(result.routeNodes, [{ location: "costco enjou", actions: ["Pick up dishwasher"] }]);
  assert.deepEqual(result.taskBlocks?.map(block => [block.id, block.sequence, block.title]), [
    ["dishwasher_pickup_installation", 1, "Pick up, deliver, and install the dishwasher"],
    ["onsite_boxes", 2, "Carry 10 boxes from the apartment to the basement garage"],
  ]);
  assert.match(result.tasks[2], /install.*installation address/i);
  assert.ok(result.questions.some(question => question.id === "service_address" && question.taskBlockId === "dishwasher_pickup_installation"));
  assert.ok(!result.questions.some(question => question.id === "pickup_address"));
  assert.deepEqual(result.questions.filter(question => question.taskBlockId === "onsite_boxes").map(question => question.id),
    ["handling_access", "handling_size_weight", "handling_contents"]);
  assert.equal(result.questions.slice(-3).every(question => question.taskBlockId === "onsite_boxes"), true);
  const move = result.intelligence?.workstreams.find(stream => stream.phaseIds.includes("onsite_box_move"));
  assert.deepEqual(move?.phaseIds, ["onsite_box_assess", "onsite_box_move", "onsite_box_finish"]);
  assert.ok(!move?.resourceIds.includes("vehicle"));
});

test("confirmed apartment address builds two stops while the box path stays separate from the appliance access", () => {
  const request = "Pick up a dishwasher from Costco Anjou, deliver it to my apartment and install it. After this, carry 10 boxes from my apartment to my basement garage down two flights.";
  const simple = plan(request, { service_address: "200 Sample Road, Toronto, apartment 5" });
  const heavy = plan(request, { service_address: "200 Sample Road, Toronto, apartment 5", handling_size_weight: "The heaviest box is 27 kg." });
  assert.deepEqual(simple.routeNodes.map(node => node.location), ["Costco Anjou", "200 Sample Road, Toronto, apartment 5"]);
  assert.ok(simple.questions.some(question => question.id === "stop_2_floor"));
  assert.ok(!simple.questions.some(question => question.id === "handling_access"));
  assert.ok(!heavy.questions.some(question => question.id === "handling_size_weight"));
  const simpleCarry = simple.intelligence?.primitives.find(phase => phase.id === "onsite_box_move");
  const heavyCarry = heavy.intelligence?.primitives.find(phase => phase.id === "onsite_box_move");
  assert.ok(simpleCarry && heavyCarry && heavyCarry.unitMinutes > simpleCarry.unitMinutes);
  assert.equal(heavyCarry.minimumCrew, 2);
});

test("mixed intake asks about the box carry first when the customer requests it first", () => {
  const result = plan("Carry 10 boxes from my apartment to my basement garage first. Then pick up a dishwasher from Costco Anjou, deliver it to my apartment and install it.");
  assert.deepEqual(result.taskBlocks?.map(block => block.id), ["onsite_boxes", "dishwasher_pickup_installation"]);
  assert.equal(result.questions[0]?.taskBlockId, "onsite_boxes");
});

test("confirmed dishwasher locations build the route and an existing unit branches to disposition", () => {
  const result = plan("Pick up a dishwasher and install it in my apartment.", {
    pickup_address: "100 Example Avenue, Toronto",
    service_address: "200 Sample Road, Toronto, apartment 5",
    stop_2_floor: "Ground floor",
    old_dishwasher: true,
  });
  assert.deepEqual(result.routeNodes.map(node => node.location), ["100 Example Avenue, Toronto", "200 Sample Road, Toronto, apartment 5"]);
  const questionIds = result.questions.map(question => question.id);
  assert.ok(questionIds.includes("old_dishwasher_removal"));
  assert.ok(questionIds.includes("dishwasher_parts"));
  assert.ok(!questionIds.some(id => ["pickup_address", "service_address", "stop_2_floor", "stop_2_elevator", "old_dishwasher"].includes(id)));
});

test("an incomplete installation address remains a question and a civic street name can repair it", () => {
  const request = "Pick up a dishwasher from Costco Anjou and install it in my apartment.";
  const incomplete = plan(request, { service_address: "my apartment" });
  assert.equal(incomplete.routeNodes.length, 1);
  assert.ok(incomplete.questions.some(question => question.id === "service_address"));
  assert.equal(incomplete.intelligence?.estimate.ready, false);
  const corrected = plan(request, { service_address: "12395 Roland Paradis" });
  assert.equal(corrected.routeNodes.at(-1)?.location, "12395 Roland Paradis");
  assert.ok(!corrected.questions.some(question => question.id === "service_address"));
});

test("a supplied installation address never answers the separate pickup question", () => {
  const result = plan("Pick up a dishwasher and bring it to 200 Sample Road, Toronto, then install it there.");
  assert.ok(result.questions.some(question => question.id === "pickup_address"));
  assert.ok(!result.questions.some(question => question.id === "service_address"));
});

test("a delivery-only dishwasher request respects the explicit installation exclusion", () => {
  const result = plan("Pick up a dishwasher and deliver it to my apartment. Do not install it.");
  assert.ok(!result.intelligence?.domains?.some(domain => domain.id === "appliance_installation"));
  assert.ok(!result.questions.some(question => ["dishwasher_parts", "dishwasher_connection_scope", "old_dishwasher"].includes(question.id)));
});

test("Costco refrigerator delivery uses item-specific intelligence without inventing installation", () => {
  const result = plan("Saturday at 10 a.m., pick up a fridge from Costco Anjou and deliver it to my apartment at 12385 Test Avenue.");
  const concepts = questionConcepts(result);

  assert.ok(result.items.some(item => /refrigerator/i.test(item)));
  assert.ok(result.understoodFacts.some(fact => /household catalog match: refrigerator/i.test(fact)));
  assert.ok(result.intelligence?.domains?.some(domain => domain.id === "transport_handling"));
  assert.ok(!result.intelligence?.domains?.some(domain => domain.id === "appliance_installation"));
  assert.deepEqual(result.routeNodes.map(node => node.location), ["Costco Anjou", "my apartment at 12385 Test Avenue"]);
  assert.deepEqual(result.tasks, [
    "Pick up the refrigerator at Costco Anjou",
    "Transport and deliver the refrigerator to my apartment at 12385 Test Avenue",
  ]);
  assert.deepEqual(result.intelligence?.workstreams.map(stream => stream.phaseIds.length), [2, 1]);
  assert.deepEqual(result.intelligence?.workstreams.map(stream => stream.recommendedCrew), [2, 2]);
  assert.equal(result.recommendedTeamSize, 2);
  assert.ok(result.intelligence?.primitives.some(phase => /load refrigerator upright/i.test(phase.label)));
  assert.ok(result.intelligence?.resources.some(resource => resource.id === "vehicle"));
  assert.match(concepts, /refrigerator_details/);
  assert.match(concepts, /refrigerator_condition/);
  assert.match(concepts, /refrigerator_pickup_ready/);
  assert.match(concepts, /refrigerator_destination_scope/);
  assert.match(concepts, /refrigerator_old_unit/);
  assert.doesNotMatch(concepts, /when should|schedule|date|requested time/);
});

test("misspelled Costco stove request preserves pickup, delivery and kitchen installation", () => {
  const result = plan("i want you to pick up stove from costico enjou saturday at 10am and bring it to my appartment at 12385 av roland pardis app 5 and instal it proporly in my kistchen");
  const concepts = questionConcepts(result);

  assert.deepEqual(result.tasks, [
    "Pick up the kitchen range at costco enjou",
    "Transport and deliver the kitchen range to my apartment at 12385 av roland pardis app 5",
    "Install, connect and test the kitchen range in the kitchen",
  ]);
  assert.deepEqual(result.routeNodes.map(node => node.location), ["costco enjou", "my apartment at 12385 av roland pardis app 5"]);
  assert.deepEqual(result.intelligence?.workstreams.map(stream => stream.domain), ["transport_handling", "transport_handling", "appliance_installation"]);
  assert.deepEqual(result.intelligence?.workstreams.map(stream => stream.phaseIds.length), [2, 1, 4]);
  assert.equal(result.scheduleWindow?.arrivalTime, "10:00 AM");
  assert.ok(result.understoodFacts.some(fact => /^Address supplied: 12385 av roland pardis app 5$/i.test(fact)));
  assert.ok(!result.understoodFacts.some(fact => /Address supplied:.*install/i.test(fact)));
  assert.match(concepts, /range_connection_scope/);
  assert.doesNotMatch(concepts, /range_energy_source/);
  assert.match(concepts, /range_parts/);
  assert.doesNotMatch(concepts, /schedule|when should|service_address|handling_destination|handling_size_weight|customer_help/);
  assert.ok(result.intelligence?.resources.some(resource => resource.id === "vehicle"));
  assert.ok(result.intelligence?.resources.some(resource => resource.id === "appliance_install_tools"));
  assert.match(result.intelligence?.resources.find(resource => resource.id === "anti_tip")?.name || "", /stove anti-tip/i);
  assert.doesNotMatch(result.intelligence?.fulfillment.groups.find(group => group.id === "in_home_unit")?.executorRole || "", /wall-mount/i);
  assert.equal(result.rulesGate?.providerClass, "skilled_executor");
});

test("ordered stove and old-refrigerator workflows remain one continuous six-task order", () => {
  const result = plan("Pick up stove from Ikea Bouchervile and bring it to my apartement and instal it, after this i need some help in taking out old fridge to my sister house and instal it");
  const concepts = questionConcepts(result);
  const streams = result.intelligence?.workstreams || [];

  assert.deepEqual(result.routeNodes.map(node => node.location), ["Ikea Boucherville", "my apartment", "my sister house"]);
  assert.deepEqual(result.tasks, [
    "Pick up the kitchen range at Ikea Boucherville",
    "Transport and deliver the kitchen range to my apartment",
    "Install, connect and test the kitchen range at my apartment",
    "Pick up the old refrigerator at my apartment",
    "Transport and deliver the old refrigerator to my sister house",
    "Install, connect and test the old refrigerator at my sister house",
  ]);
  assert.equal(streams.length, 6);
  assert.deepEqual(streams.map(stream => stream.sequence), [1, 2, 3, 4, 5, 6]);
  assert.ok(streams.every(stream => stream.likelyMinutes > 0));
  assert.ok(streams[2].phaseIds.every(id => /_range_1$/.test(id)));
  assert.ok(streams[5].phaseIds.every(id => /_refrigerator_1$/.test(id)));
  assert.ok(!result.intelligence?.domains?.some(domain => domain.id === "furniture_assembly"));
  assert.doesNotMatch(concepts, /furniture_models|parts_complete|furniture_anchoring|packaging_removal|refrigerator_condition|refrigerator_pickup_ready|refrigerator_destination_scope|refrigerator_old_unit/);
  assert.match(concepts, /refrigerator_disconnect_status/);
  assert.doesNotMatch(result.skillRequirements.join(" | "), /furniture|product assembly/i);
});

test("three sequential item workflows preserve all six pickup and delivery tasks", () => {
  const result = plan("Pick up a refrigerator from Costco Laval and bring it to my house. After this take the old refrigerator to my mother house. After this pick up a sofa from the seller home and bring it to my brother apartment.");
  const streams = result.intelligence?.workstreams || [];
  const concepts = questionConcepts(result);

  assert.deepEqual(result.tasks, [
    "Pick up the refrigerator at Costco Laval",
    "Transport and deliver the refrigerator to my house",
    "Pick up the old refrigerator at my house",
    "Transport and deliver the old refrigerator to my mother house",
    "Pick up the sofa or sectional at the seller home",
    "Transport and deliver the sofa or sectional to my brother apartment",
  ]);
  assert.equal(result.routeNodes.length, 5);
  assert.equal(streams.length, 6);
  assert.ok(streams.every(stream => stream.likelyMinutes > 0));
  assert.deepEqual(streams.map(stream => stream.phaseIds.length), [2, 1, 2, 1, 2, 1]);
  assert.ok(streams[0].phaseIds.every(id => /refrigerator_1$/.test(id)));
  assert.ok(streams[2].phaseIds.every(id => /refrigerator_2$/.test(id)));
  assert.ok(streams[4].phaseIds.every(id => /sofa_1$/.test(id)));
  assert.ok(!result.intelligence?.domains?.some(domain => domain.id === "elder_support"));
  assert.match(concepts, /refrigerator_details_1/);
  assert.match(concepts, /refrigerator_details_2/);
  assert.match(concepts, /refrigerator_pickup_ready_1/);
  assert.doesNotMatch(concepts, /refrigerator_pickup_ready_2/);
  assert.match(concepts, /refrigerator_disconnect_status_2/);
});

test("gas stove answer upgrades installation eligibility to a licensed professional", () => {
  const result = plan("Pick up a stove from Costco Anjou and bring it to 12385 Test Avenue, then install it in my kitchen.", {
    range_energy_source: "Gas",
    range_connection_scope: "Existing gas shutoff and connector location",
  });

  assert.equal(result.rulesGate?.providerClass, "licensed_professional");
  assert.ok(result.intelligence?.primitives.some(phase => phase.id === "connect_appliance" && phase.qualification === "licensed_professional"));
});

test("misspelled refrigerator and schedule are normalized before questions", () => {
  const result = plan("Pick up a refridgerator from Costo Anjou and bring it to 12385 Test Avenue preferably Saturday starting from 10.");

  assert.equal(result.scheduleWindow?.dateLabel, "Saturday");
  assert.equal(result.scheduleWindow?.arrivalTime, "10:00 AM");
  assert.ok(result.items.some(item => /refrigerator/i.test(item)));
  assert.ok(!result.questions.some(question => /when|schedule|date|time/i.test(`${question.id} ${question.label}`)));
});

test("misspelled cleaning request retains the original words, address, and timing", () => {
  const request = "Need somone clena my kithcen and 2 bathroms at 100 Example Avenue, Toronto tomorow at 10 a.m.";
  const fallback = fallbackAnalysis(request);
  const result = plan(request);
  const questions = result.questions.map(question => question.id);

  assert.equal(fallback.sourceText, request);
  assert.equal(result.category, "cleaning");
  assert.deepEqual(extractStreetAddresses(request), ["100 Example Avenue"]);
  assert.deepEqual(fallback.stops, ["100 Example Avenue"]);
  assert.equal(result.routeNodes.length, 0);
  assert.equal(result.scheduleWindow?.arrivalLabel, "Tomorrow at 10:00 AM");
  assert.ok(questions.includes("cleaning_depth"));
  assert.ok(!questions.some(id => ["cleaning_scope", "service_address", "item", "schedule"].includes(id)));
});

test("fallback cleaning asks about unknown areas and level without suppressing material product questions", () => {
  const draft = fallbackAnalysis("Please send someone to clean at 100 Example Avenue on Friday at 10 a.m.");
  const questions = [
    ...draft.questions,
    { id: "product_instructions", label: "What cleaning products must be avoided on the marble?", type: "text" as const, required: true },
  ];
  const result = enforceSafety({ ...draft, questions });
  const ids = result.questions.map(question => question.id);

  assert.ok(ids.includes("cleaning_scope"));
  assert.ok(ids.includes("cleaning_depth"));
  assert.ok(ids.includes("product_instructions"));
  const specified = fallbackAnalysis("I need a standard clean of the kitchen at 100 Example Avenue on Friday at 10 a.m.");
  assert.ok(!specified.questions.some(question => ["cleaning_scope", "cleaning_depth"].includes(question.id)));
});

test("known arrival time does not answer the leak history or a completion deadline", () => {
  const original = fallbackAnalysis("Repair the leak under my kitchen sink at 100 Example Avenue on Friday at 10 a.m.");
  const questions = [
    { id: "arrival_window", label: "What arrival window works best?", type: "text" as const, required: true },
    { id: "leak_start", label: "When did the leak start?", type: "text" as const, required: true },
    { id: "deadline", label: "What time must the work be completed?", type: "text" as const, required: true },
  ];
  const result = enforceSafety({ ...original, questions });

  assert.deepEqual(result.questions.map(question => question.id), ["leak_start", "deadline"]);
});

test("a vague request opens with a scope question instead of assuming there is a task", () => {
  const result = plan("Could someone help me with something?");
  assert.equal(result.questions[0]?.id, "task_details");
  assert.equal(result.rulesGate?.status, "needs_information");
});

test("supplied refrigerator facts remove only the questions they answer", () => {
  const result = plan("Saturday at 10 a.m., pick up a new factory-boxed refrigerator, model RF28, 36 x 34 x 70 inches and 310 lb, paid and ready at Costco Anjou, and deliver it to 12385 Test Avenue. Measurements checked. Carry in and place only. No existing refrigerator to move.");
  const concepts = questionConcepts(result);

  assert.doesNotMatch(concepts, /refrigerator_details|refrigerator_access_fit|refrigerator_condition|refrigerator_pickup_ready|refrigerator_destination_scope|refrigerator_old_unit/);
  assert.doesNotMatch(concepts, /when should|schedule|date|time/);
  assert.ok(result.intelligence?.primitives.some(phase => /refrigerator/i.test(phase.label)));
});

test("external dishwasher pickup remains visible beside later in-home work", () => {
  const request = "I want you to pick up dishwasher from Coscto Anjou bring it to my apartment at 12385 AV Roland Paradis then unstall it in my kitchen. After this, I want to wallmount a TV in my bedroom. Before leaving I have 12 boxes I need to take from my apartment to my garage in the basement.";
  const result = plan(request);

  assert.equal(result.routeNodes.length, 2);
  assert.match(result.routeNodes[0].location, /costco anjou/i);
  assert.match(result.routeNodes[0].actions.join(" | "), /pick up dishwasher/i);
  assert.match(result.routeNodes[1].location, /12385 AV Roland Paradis/i);
  assert.ok(result.intelligence?.resources.some(resource => resource.id === "vehicle"));
  assert.deepEqual(result.tasks, [
    "Pick up the dishwasher at costco Anjou",
    "Transport and deliver the dishwasher to 12385 AV Roland Paradis",
    "Install, connect and test the dishwasher in the kitchen",
    "Wall-mount the television in the bedroom, level it and verify the finished installation",
    "Carry 12 boxes from the apartment to the basement garage",
  ]);
  assert.deepEqual(result.intelligence?.workstreams.map(stream => stream.sequence), [1, 2, 3, 4, 5]);
  assert.deepEqual(result.intelligence?.workstreams.map(stream => stream.domain), ["transport_handling", "transport_handling", "appliance_installation", "mounting", "transport_handling"]);
  assert.equal(result.intelligence?.fulfillment.mode, "coordinated_specialists");
  assert.equal(result.intelligence?.fulfillment.singleCustomerOrder, true);
  assert.deepEqual(result.intelligence?.fulfillment.groups[0].taskSequences, [1, 2]);
  assert.deepEqual(result.intelligence?.fulfillment.groups[1].taskSequences, [3, 4, 5]);
  assert.ok(result.intelligence?.primitives.some(phase => phase.id === "onsite_box_move"));
  assert.ok(result.intelligence?.workstreams[4].phaseIds.includes("onsite_box_move"));
  assert.ok(result.intelligence?.workstreams[3].resourceIds.some(id => ["drill", "level", "stud_finder"].includes(id)));
  assert.ok(!result.intelligence?.workstreams[4].resourceIds.some(id => ["vehicle", "straps"].includes(id)));
  assert.ok(result.equipment.some(item => item.id === "stud_finder"));
  assert.ok(result.questions.some(question => question.id === "mount_hardware_status"));
  assert.match(result.intelligence?.workstreams[1].completionGate || "", /before Task 3 begins/);
});

test("misspelled passive box request remains the fifth task with the stated room and schedule", () => {
  const request = "Pick up the dishwasher at costco enjou to mu appartement 12385 Test Avenue app 5 the unstall in my kistchen, after this mount a tv in my leaving room, after this i have 15 boxes need to be taken from my appratment to my bassment preferblu staturday starting from 10 the dishwacher ready fro";
  const result = plan(request);

  assert.deepEqual(result.routeNodes.map(node => node.location), ["costco enjou", "12385 Test Avenue app 5"]);
  assert.deepEqual(result.tasks, [
    "Pick up the dishwasher at costco enjou",
    "Transport and deliver the dishwasher to 12385 Test Avenue app 5",
    "Install, connect and test the dishwasher in the kitchen",
    "Wall-mount the television in the living room, level it and verify the finished installation",
    "Carry 15 boxes from the apartment to the basement",
  ]);
  assert.equal(result.scheduleWindow?.dateLabel, "Saturday");
  assert.equal(result.scheduleWindow?.arrivalTime, "10:00 AM");
  assert.deepEqual(result.intelligence?.workstreams.map(stream => stream.domain), ["transport_handling", "transport_handling", "appliance_installation", "mounting", "transport_handling"]);
  assert.ok(result.intelligence?.workstreams[4].phaseIds.includes("onsite_box_move"));
  assert.ok(!result.questions.some(question => ["schedule", "handling_destination"].includes(question.id)));
});

test("a street named Test cannot turn dishwasher delivery into installation", () => {
  const result = plan("Pick up a dishwasher from Coscto Anjou, bring it to my apartment at 12385 Test Avenue, then install it in my kitchen. After this, wallmount a TV in my bedroom. Before leaving, take 12 boxes from my apartment to my garage in the basement.");
  const streams = result.intelligence?.workstreams || [];

  assert.equal(streams[1].domain, "transport_handling");
  assert.deepEqual(streams[1].phaseIds, ["unload_place"]);
  assert.equal(streams[2].domain, "appliance_installation");
  assert.ok(streams[2].phaseIds.includes("connect_appliance"));
  assert.deepEqual(result.intelligence?.fulfillment.groups[0].taskSequences, [1, 2]);
  assert.deepEqual(result.intelligence?.fulfillment.groups[1].taskSequences, [3, 4, 5]);
});

test("garage organization does not invent a transport route", () => {
  const result = plan("Organize my one-car garage with about 20 boxes. Keep everything onsite and do not discard anything.");

  assert.ok(result.intelligence?.domains?.some(domain => domain.id === "organization"));
  assert.ok(!result.intelligence?.domains?.some(domain => domain.id === "transport_handling"));
  const [workstream] = result.intelligence?.workstreams ?? [];
  assert.equal(workstream?.domain, "organization");
  assert.ok(workstream?.phaseIds.includes("organization_sort"));
  assert.ok(workstream?.phaseIds.includes("organization_store"));
  assert.ok(!result.intelligence?.resources.some(resource => resource.id === "vehicle"));
  assert.ok((result.intelligence?.estimate.executionMinutes || 0) >= 180);
});

test("on-site box lifting uses handling phases without inventing a vehicle", () => {
  const result = plan("Lift twelve boxes from my basement storage room to the garage. The heaviest box is about 18 kg.");

  assert.equal(result.category, "general");
  assert.ok(result.intelligence?.primitives.some(phase => phase.id === "onsite_handling_move"));
  assert.ok(!result.intelligence?.resources.some(resource => resource.id === "vehicle"));
  assert.ok(result.questions.some(question => question.id === "service_address"));
  assert.ok(!result.questions.some(question => question.id === "pickup_address"));
});

test("same-property boxes followed by TV mounting preserves two ordered tasks", () => {
  const result = plan("Pick up 12 boxes from my basement to inside my house then wall mount a TV.");

  assert.deepEqual(result.tasks, [
    "Carry and place 12 boxes within the property",
    "Wall-mount the television, level it and verify the finished installation",
  ]);
  assert.deepEqual(result.intelligence?.workstreams.map(stream => stream.domain), ["transport_handling", "mounting"]);
  assert.equal(result.intelligence?.workstreams[0].sequence, 1);
  assert.match(result.intelligence?.workstreams[0].completionGate || "", /before Task 2 begins/);
  assert.ok(result.intelligence?.workstreams[0].phaseIds.includes("onsite_handling_move"));
  assert.ok(result.intelligence?.workstreams[1].phaseIds.includes("mount_install"));
  assert.ok(result.intelligence?.workstreams[0].resourceIds.includes("dolly"));
  assert.ok(result.intelligence?.workstreams[1].resourceIds.includes("drill"));
  assert.ok((result.intelligence?.workstreams[0].rangeHigh || 0) > (result.intelligence?.workstreams[0].rangeLow || 0));
  assert.match(result.intelligence?.workstreams[1].completionGate || "", /complete work order/);
  assert.doesNotMatch(result.skillRequirements.join(" | "), /product assembly/i);
  assert.ok(result.questions.some(question => question.id.startsWith("handling_")));
  assert.ok(result.questions.some(question => question.id === "handling_size_weight"));
  assert.ok(result.questions.some(question => question.id === "mounted_item"));
  assert.ok(result.questions.some(question => question.id === "wall_type"));
  assert.ok(result.questions.some(question => question.id === "mount_hardware_status"));
  assert.ok(!result.questions.some(question => question.id === "packaging_destination"));
  assert.ok(!result.intelligence?.resources.some(resource => resource.id === "anchors"));
  assert.equal(result.intelligence?.resources.find(resource => resource.id === "dolly")?.kind, "equipment");
  assert.equal(result.intelligence?.estimate.routeMinutes, 0);
  assert.ok(!result.intelligence?.resources.some(resource => resource.id === "vehicle"));
});

test("regulated plumbing is routed to a licensed professional", () => {
  const result = plan("Replace a leaking kitchen faucet and test it for leaks at 25 Example Street, Montréal.");

  assert.equal(result.rulesGate?.providerClass, "licensed_professional");
  assert.ok(result.intelligence?.primitives.some(phase => phase.domain === "plumbing"));
  assert.ok(result.intelligence?.primitives.filter(phase => phase.domain === "plumbing").every(phase => phase.qualification === "licensed_professional"));
});

test("a simple bulb change is not treated like circuit work", () => {
  const result = plan("Change the burned-out bulb in my plug-in living room lamp. The replacement bulb is onsite.");

  assert.ok(result.intelligence?.domains?.some(domain => domain.id === "electrical"));
  assert.ok(result.intelligence?.primitives.every(phase => phase.qualification !== "licensed_professional"));
});

const domainScenarios = [
  ["Paint two bedrooms with two coats; the walls have minor holes.", "painting"],
  ["Mow my medium backyard lawn, trim the edges and bag the clippings.", "yard_garden"],
  ["Mount a 65-inch TV on a drywall wall; the bracket is included.", "mounting"],
  ["Assemble six IKEA desks and remove the packaging.", "furniture_assembly"],
  ["Clean a three-bedroom house with two bathrooms and a kitchen every Friday.", "cleaning"],
  ["Buy groceries, deliver them to my elderly father, spend one hour with him and send me a visit update twice a week.", "elder_support"],
] as const;

for (const [request, expectedDomain] of domainScenarios) {
  test(`detects ${expectedDomain} and produces phases and resources`, () => {
    const result = plan(request);
    assert.ok(result.intelligence?.domains?.some(domain => domain.id === expectedDomain));
    assert.ok((result.intelligence?.primitives.length || 0) >= 2);
    assert.ok((result.intelligence?.estimate.executionMinutes || 0) > 0);
    assert.ok((result.intelligence?.estimate.rangeHigh || 0) >= (result.intelligence?.estimate.totalMinutes || 0));
  });
}

const onePropertyRelevanceScenarios = [
  {
    name: "painting facts",
    request: "Paint two bedrooms with two coats at 25 Pine Street. The walls have minor holes and the paint is not purchased yet.",
    domain: "painting",
    forbidden: /paint_status|paint_coats|surface_condition|frequency|elevator|vehicle/,
  },
  {
    name: "yard facts",
    request: "Mow my medium backyard lawn once this Saturday at 25 Pine Street and bag the clippings.",
    domain: "yard_garden",
    forbidden: /yard_size|yard_disposal|frequency|elevator|vehicle/,
  },
  {
    name: "hardwired light replacement",
    request: "Replace a hardwired ceiling light fixture at 25 Pine Street. The new fixture is available.",
    domain: "electrical",
    forbidden: /electrical_scope|electrical_symptom|fixture_parts|frequency|vehicle/,
  },
  {
    name: "television mounting",
    request: "Mount a 65-inch TV on a drywall wall at 25 Pine Street; the bracket is included.",
    domain: "mounting",
    forbidden: /mounted_item|wall_type|frequency|vehicle/,
  },
  {
    name: "office assembly and internal placement",
    request: "Next Monday, assemble twelve office desks and twelve chairs at 40 King Street, move them into three rooms, install six wall shelves and remove all packaging before 5 p.m.",
    domain: "furniture_assembly",
    forbidden: /frequency|pickup address|delivery address|vehicle access|usable elevator/,
  },
] as const;

for (const scenario of onePropertyRelevanceScenarios) {
  test(`${scenario.name} keeps only relevant one-property questions`, () => {
    const result = plan(scenario.request);
    assert.ok(result.intelligence?.domains?.some(domain => domain.id === scenario.domain));
    assert.equal(result.intelligence?.estimate.routeMinutes, 0);
    assert.equal(result.recurrence.recurring, false);
    assert.doesNotMatch(questionConcepts(result), scenario.forbidden);
  });
}

test("large TV mounting enforces the safe team minimum", () => {
  const result = plan("Mount a 65-inch TV on a drywall wall at 25 Pine Street; the bracket is included.");
  assert.equal(result.intelligence?.manpower.minimum, 2);
  assert.equal(result.rulesGate?.providerClass, "skilled_executor");
});

test("explicit recurring cleaning remains recurring and keeps supply verification", () => {
  const result = plan("Clean my three-bedroom house with two bathrooms and a kitchen every Friday at 25 Pine Street. I have a vacuum but no cleaning products.");
  assert.equal(result.recurrence.recurring, true);
  assert.match(result.recurrence.frequency.toLowerCase(), /every friday|recurr/);
  assert.ok(result.intelligence?.domains?.some(domain => domain.id === "cleaning"));
  assert.ok(result.intelligence?.resources.some(resource => resource.kind === "consumable"));
  assert.equal(result.intelligence?.estimate.routeMinutes, 0);
});

test("explicit recurring elder support remains recurring without becoming moving", () => {
  const result = plan("Twice a week, buy groceries, deliver them to my 84-year-old father at 25 Pine Street, spend one hour with him and send me a visit update. He walks independently and needs no medication or personal care.");
  assert.equal(result.recurrence.recurring, true);
  assert.ok(result.intelligence?.domains?.some(domain => domain.id === "elder_support"));
  assert.ok(!result.intelligence?.domains?.some(domain => domain.id === "transport_handling"));
});

test("regulated work cannot be matched to a general helper", () => {
  const requests = [
    "Replace a leaking kitchen faucet and test it at 25 Pine Street.",
    "Replace a hardwired ceiling light fixture at 25 Pine Street.",
  ];
  for (const request of requests) {
    const result = plan(request);
    assert.equal(result.rulesGate?.providerClass, "licensed_professional");
    assert.ok(result.intelligence?.primitives.some(phase => phase.qualification === "licensed_professional"));
  }
});

test("arrival commitment stays separate from completion deadline", () => {
  const result = plan("Tomorrow at 9:00 a.m., pick up a table at 10 Main Street, Laval, deliver it to 25 Pine Street, Montréal, and finish before 1:00 p.m. I cannot help carry.");
  assert.equal(result.scheduleWindow?.arrivalTime, "9:00 AM");
  assert.equal(result.scheduleWindow?.deadlineTime, "1:00 PM");
  assert.equal(result.customerCanHelp, false);
});
