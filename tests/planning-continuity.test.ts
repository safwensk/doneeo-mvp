import test from "node:test";
import assert from "node:assert/strict";
import { canContinueIntake, canReviewSavedPlan, rememberClarifications, retainKnownIntakeFacts, savedPlanningFallback, withCustomerParticipationQuestion } from "../lib/planning-continuity";
import { enforceSafety, fallbackAnalysis, normalizeCustomerParticipationAnswer } from "../lib/planner";
import { augmentWithHouseholdKnowledge } from "../lib/work-ontology";
import { applyCustomerAnswers, buildJobIntelligence } from "../lib/job-intelligence";
import { applyDoneeoRulesGate } from "../lib/rules-gate";

test("extra hands and help with two-person work asks one explicit participation question", () => {
  const requests = [
    "I need an extra set of hands to sort and organize my garage.",
    "Help me carry a heavy sofa from the living room to the garage.",
  ];
  for (const request of requests) {
    const draft = augmentWithHouseholdKnowledge(fallbackAnalysis(request));
    draft.questions.push({ id: "customer_assistance", label: "Can you help carry?", type: "boolean" });
    const intake = withCustomerParticipationQuestion(draft);
    const participation = intake.questions.filter(question => /customer_help|customer_assistance/.test(question.id));
    assert.equal(participation.length, 1);
    assert.equal(participation[0].id, "customer_help");
    assert.equal(participation[0].type, "boolean");
    assert.equal(participation[0].required, true);
    assert.match(participation[0].label, /take part.*Doneeo handle the whole job/i);
    const answers = { customer_help: true };
    const answered = retainKnownIntakeFacts(intake, answers, rememberClarifications(intake, answers));
    const continued = withCustomerParticipationQuestion(answered);
    assert.equal(continued.extractedAnswers.customer_help, true);
    assert.ok(!continued.questions.some(question => question.id === "customer_help"));
  }

  const single = augmentWithHouseholdKnowledge(fallbackAnalysis("Can you help me clean a small bathroom?"));
  assert.ok(!withCustomerParticipationQuestion(single).questions.some(question => question.id === "customer_help"));
});

test("explicit participation in the request is retained while uncertain replies stay unresolved", () => {
  const request = "Help me move a large dresser to the next room.";
  for (const [reply, expected] of [
    ["I'll be there to help carry it.", true],
    ["I can take part in the work.", true],
    ["I can’t help lift it.", false],
    ["Please have Doneeo handle the whole job.", false],
  ] as const) {
    const draft = augmentWithHouseholdKnowledge(fallbackAnalysis(`${request} ${reply}`));
    const intake = withCustomerParticipationQuestion(retainKnownIntakeFacts(draft, {}, []));
    assert.equal(intake.customerCanHelp, expected);
    assert.equal(intake.extractedAnswers.customer_help, expected);
    assert.ok(!intake.questions.some(question => question.id === "customer_help"));
    assert.equal(normalizeCustomerParticipationAnswer(reply), expected);
  }
  for (const reply of ["I'm not sure if I can help", "I can help if I am home", "I'll be home to let them in", "I can help with payment"]) {
    assert.equal(normalizeCustomerParticipationAnswer(reply), undefined);
  }
  assert.equal(normalizeCustomerParticipationAnswer("Yes"), true);
  assert.equal(normalizeCustomerParticipationAnswer("No"), false);
});

test("participation does not relax lifting, transport, or licensed requirements", () => {
  for (const request of [
    "Help me pick up a heavy sofa from 100 Example Avenue and deliver it to 200 Example Road.",
    "I need an extra hand to replace a hardwired ceiling light at 25 Pine Street.",
  ]) {
    const draft = enforceSafety(augmentWithHouseholdKnowledge(fallbackAnalysis(request)));
    const input = withCustomerParticipationQuestion(draft);
    const baseline = buildJobIntelligence(applyDoneeoRulesGate(input));
    const withHelp = buildJobIntelligence(applyDoneeoRulesGate(retainKnownIntakeFacts(input, { customer_help: true }, [])));
    assert.equal(withHelp.intelligence?.manpower.minimum, baseline.intelligence?.manpower.minimum);
    assert.equal(withHelp.rulesGate?.providerClass, baseline.rulesGate?.providerClass);
    assert.deepEqual(withHelp.intelligence?.resources.map(item => item.id), baseline.intelligence?.resources.map(item => item.id));
  }
});

test("an AI outage preserves the last architecture and applies the new confirmed answer", () => {
  const request = "Prepare a room for a community event.";
  const previous = fallbackAnalysis(request);
  previous.tasks = ["Assess the room", "Arrange the event space", "Verify safe access"];
  previous.understoodFacts = ["Twenty guests; existing furniture stays in the room"];
  previous.extractedAnswers = { guest_count: "20", customer_help: false };
  previous.questions = [{
    id: "event_access", label: "Is the entrance accessible?", type: "boolean", required: true,
  }];
  const stored = structuredClone(previous);
  const fallback = savedPlanningFallback(previous, request);
  assert.ok(fallback);
  const continued = applyCustomerAnswers(fallback, { event_access: true });
  assert.deepEqual(continued.tasks, previous.tasks);
  assert.equal(continued.extractedAnswers.guest_count, "20");
  assert.equal(continued.extractedAnswers.customer_help, false);
  assert.equal(continued.extractedAnswers.event_access, true);
  assert.ok(continued.understoodFacts.includes(previous.understoodFacts[0]));
  assert.ok(!continued.questions.some(question => question.id === "event_access"));
  assert.deepEqual(previous, stored, "Continuing a plan must not mutate its saved snapshot.");
});

test("missing or incomplete snapshots fall back to normal first-intake planning", () => {
  assert.equal(savedPlanningFallback(null, "A request"), null);
  assert.equal(savedPlanningFallback({ tasks: [] }, "A request"), null);
});

test("packaging destination is requested only when removal has not been declined", () => {
  const analysis = fallbackAnalysis("Assemble a desk and move boxes into the garage.");
  analysis.questions = [
    { id: "packaging_removal", label: "Remove packaging?", type: "boolean", required: true },
    { id: "packaging_destination", label: "Where should the packaging go?", type: "text", required: true },
    { id: "schedule", label: "When should the work happen?", type: "text", required: true },
  ];
  const declined = applyCustomerAnswers(analysis, { packaging_removal: false });
  assert.ok(!declined.questions.some(question => question.id === "packaging_destination"));
  assert.ok(declined.questions.some(question => question.id === "schedule"));
  assert.ok(applyCustomerAnswers(analysis, { packaging_removal: true }).questions
    .some(question => question.id === "packaging_destination"));
});

test("facts supplied up front remove repeat intake questions and preserve the real unknown", () => {
  const analysis = fallbackAnalysis("Please clean the kitchen and two bathrooms at 100 Example Avenue in Toronto on Friday at 10 a.m. I'll be home to let the cleaner in. We have no pets. I'll provide the cleaning supplies. Please do not use bleach.");
  analysis.questions = [
    { id: "entry_method", label: "How will the cleaner enter?", type: "text", required: true },
    { id: "pet_presence", label: "Will any pets be present?", type: "boolean" },
    { id: "materials_owner", label: "Can you provide the cleaning supplies?", type: "boolean" },
    { id: "cleaning_product_restrictions", label: "Are there any products to avoid?", type: "text" },
    { id: "cleaning_depth", label: "Would you like a standard or deep clean?", type: "choice", required: true },
  ];
  const intake = retainKnownIntakeFacts(analysis, {}, []);
  assert.deepEqual(intake.questions.map(question => question.id), ["cleaning_depth"]);
  assert.equal(intake.extractedAnswers.pets, false);
  assert.match(String(intake.extractedAnswers.home_access), /let the cleaner in/);
  assert.match(String(intake.extractedAnswers.cleaning_product_restrictions), /bleach/);
});

test("a known product restriction leaves allergy and surface precautions open", () => {
  const analysis = fallbackAnalysis("Clean the kitchen at 100 Example Avenue on Friday at 10 a.m. I'll let the cleaner in. Please do not use bleach.");
  const question = { id: "surface_notes", label: "Are there delicate surfaces, allergies or products that must be avoided?", type: "text" as const, required: true };
  const intake = retainKnownIntakeFacts({ ...analysis, questions: [question] }, {}, []);
  assert.equal(intake.extractedAnswers.surface_notes, undefined);
  assert.equal(intake.extractedAnswers.cleaning_product_restrictions, "do not use bleach");
  assert.equal(intake.questions[0]?.id, "surface_notes");
  assert.match(intake.questions[0]?.label || "", /delicate surfaces or allergies/);
  assert.doesNotMatch(intake.questions[0]?.label || "", /products|bleach/);
  assert.equal(applyDoneeoRulesGate(intake).rulesGate?.status, "needs_information");
  const stripped = { ...analysis, extractedAnswers: { surface_notes: "No bleach" }, questions: [] };
  const resumed = retainKnownIntakeFacts(stripped, {}, []);
  assert.equal(resumed.questions[0]?.id, "cleaning_safety_followup");
  const answers = { cleaning_safety_followup: "None" };
  const finished = retainKnownIntakeFacts(resumed, answers, rememberClarifications(resumed, answers));
  assert.deepEqual(finished.questions, []);
  assert.ok(finished.understoodFacts.some(fact => /delicate surfaces or allergies.*None/.test(fact)));
});

test("an inferred partial answer does not clear a custom bundled safety question", () => {
  const analysis = fallbackAnalysis("Clean the kitchen at 100 Example Avenue on Friday at 10 a.m.");
  analysis.extractedAnswers.prep_safety = "Avoid ammonia";
  analysis.questions = [{
    id: "prep_safety", label: "Are there delicate surfaces, allergies or products to avoid?", type: "text", required: true,
  }];
  const intake = retainKnownIntakeFacts(analysis, {}, []);
  assert.equal(intake.extractedAnswers.cleaning_product_restrictions, "Avoid ammonia");
  assert.equal(intake.questions[0]?.id, "cleaning_safety_followup");
  assert.match(intake.questions[0]?.label || "", /delicate surfaces or allergies/);
  const answers = { cleaning_safety_followup: "No allergies" };
  const partial = retainKnownIntakeFacts(intake, answers, rememberClarifications(intake, answers));
  assert.equal(partial.questions[0]?.id, "confirm_cleaning_delicate_surfaces");
  assert.match(partial.questions[0]?.label || "", /delicate surfaces/);
  assert.doesNotMatch(partial.questions[0]?.label || "", /allergies/);
});

test("an uncertain or negative preference cannot fill in cleaning depth", () => {
  for (const request of ["I don't want a deep clean.", "I am unsure whether to book a standard clean or a deep clean."]) {
    const analysis = fallbackAnalysis(request);
    analysis.questions = [{ id: "cleaning_depth", label: "Would you like a standard or deep clean?", type: "choice", required: true }];
    assert.equal(retainKnownIntakeFacts(analysis, {}, []).questions[0]?.id, "cleaning_depth");
  }
});

test("ownership and location-specific details remain separate from general cleaning facts", () => {
  const analysis = fallbackAnalysis("Clean at 100 Example Avenue on Friday at 10 a.m. I'll be home to let the cleaner in. I'll provide cleaning supplies.");
  analysis.questions = [
    { id: "home_entry", label: "How will the cleaner enter?", type: "text", required: true },
    { id: "garage_entry", label: "How will the cleaner enter the garage?", type: "text", required: true },
    { id: "cleaning_supply_owner", label: "Who will bring cleaning supplies?", type: "text", required: true },
    { id: "supply_types", label: "Which cleaning products will you provide?", type: "text", required: true },
  ];
  assert.deepEqual(retainKnownIntakeFacts(analysis, {}, []).questions.map(question => question.id), ["garage_entry", "supply_types"]);
});

test("a reworded question does not reopen a confirmed answer or facts volunteered in the reply", () => {
  const previous = fallbackAnalysis("Please clean the kitchen and bathrooms at 100 Example Avenue on Friday at 10 a.m.");
  previous.questions = [{ id: "cleaning_depth", label: "What cleaning level is needed?", type: "text", required: true }];
  const answers = { cleaning_depth: "Routine cleaning. I will let the cleaner in. We have no pets." };
  const history = rememberClarifications(previous, answers);
  const revised = { ...previous, questions: [
    { id: "depth_recheck", label: "Do you need a standard or deep clean?", type: "text" as const },
    { id: "entry_method", label: "How will the cleaner enter?", type: "text" as const },
    { id: "pet_presence", label: "Are any pets present?", type: "boolean" as const },
    { id: "large_item", label: "Which items must be moved to reach the floor?", type: "text" as const },
  ] };
  const continued = retainKnownIntakeFacts(revised, answers, history);
  assert.deepEqual(continued.questions.map(question => question.id), ["large_item"]);
  assert.equal(continued.extractedAnswers.pets, false);
  assert.deepEqual(continued.answeredQuestions, history);
});

test("a confirmed pickup detail does not suppress the same kind of question at delivery", () => {
  const previous = fallbackAnalysis("Move a sofa from 100 Example Avenue to 200 Example Road on Friday at 10 a.m.");
  previous.questions = [{ id: "stop_1_elevator", label: "Is there an elevator?", type: "boolean", required: true }];
  const answers = { stop_1_elevator: false };
  const revised = { ...previous, questions: [
    ...previous.questions,
    { id: "stop_2_elevator", label: "Is there an elevator?", type: "boolean" as const, required: true },
  ] };
  const intake = retainKnownIntakeFacts(revised, answers, rememberClarifications(previous, answers));
  assert.deepEqual(intake.questions.map(question => question.id), ["stop_2_elevator"]);
});

test("reuse the saved queue for an ordinary answer, but reevaluate scope changes and completed intake", () => {
  const previous = fallbackAnalysis("Clean the kitchen at 100 Example Avenue on Friday at 10 a.m.");
  previous.questions = [
    { id: "cleaning_depth", label: "Standard or deep clean?", type: "text", required: true },
    { id: "home_access", label: "Who will open the door?", type: "text", required: true },
  ];
  const draft = applyDoneeoRulesGate(applyCustomerAnswers(previous, { cleaning_depth: "Standard" }));
  assert.equal(canContinueIntake(draft, previous, { cleaning_depth: "Standard" }), true);
  assert.equal(canContinueIntake(draft, previous, { cleaning_depth: "Actually, also need three rooms painted" }), false);
  assert.equal(canContinueIntake(draft, previous, { home_access: "I'll let the cleaner in. The stairs are damaged." }), false);
  assert.equal(canContinueIntake(draft, previous, { home_access: "I will be there at 10 a.m." }), true);
  assert.equal(canContinueIntake(draft, previous, {}), false);
  const finished = applyDoneeoRulesGate(applyCustomerAnswers(previous, { cleaning_depth: "Standard", home_access: "I will open the door" }));
  assert.equal(canContinueIntake(finished, previous, { home_access: "I will open the door" }), false);
});

test("a completed draft can open review after a routine answer without another model draft", () => {
  const previous = fallbackAnalysis("Clean the kitchen at 100 Example Avenue tomorrow at 10 a.m.");
  previous.questions = [{ id: "home_access", label: "Who will open the door?", type: "text", required: true }];
  const answer = { home_access: "I will open the door" };
  const analysis = buildJobIntelligence(applyDoneeoRulesGate(applyCustomerAnswers(previous, answer)));
  assert.equal(canReviewSavedPlan(analysis, previous, answer), true);
  assert.equal(canReviewSavedPlan(analysis, previous, { home_access: "I will open the door but there is exposed wiring" }), false);
  assert.equal(canReviewSavedPlan(analysis, previous, { task_details: "Add painting" }), false);
  assert.equal(canReviewSavedPlan({ ...analysis, intelligence: undefined }, previous, answer), false);
});
