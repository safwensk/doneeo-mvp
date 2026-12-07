import assert from "node:assert/strict";
import test from "node:test";
import { fallbackAnalysis, enforceSafety } from "../lib/planner";
import { augmentWithHouseholdKnowledge } from "../lib/work-ontology";
import { applyDoneeoRulesGate } from "../lib/rules-gate";
import { applyCustomerAnswers, buildJobIntelligence } from "../lib/job-intelligence";
import { isReadyForPlanReview } from "../lib/planning-continuity";
import { optionsFor } from "../app/_domain/plan-options";

function plan(request: string, answers: Record<string, string | boolean> = {}) {
  const draft = fallbackAnalysis(request);
  const known = { ...draft, extractedAnswers: { ...draft.extractedAnswers, ...answers } };
  return buildJobIntelligence(applyDoneeoRulesGate(enforceSafety(applyCustomerAnswers(augmentWithHouseholdKnowledge(known), answers))));
}

const locationAndSchedule = { service_address: "300 Rue Exemple, Montréal", schedule: "Sunday at 10:00 AM" };

test("the local model plans a passive organizing request without adding furniture work", () => {
  const previous = process.env.DONEEO_TASK_ML;
  try {
    const request = "I need the boxes of papers on one bookcase sorted into labelled folders for my home office. I will decide what is kept. No disposal and no lifting other furniture.";
    process.env.DONEEO_TASK_ML = "off";
    assert.equal(plan(request, locationAndSchedule).localTaskModel, undefined);
    process.env.DONEEO_TASK_ML = "on";
    const ready = plan(request, locationAndSchedule);
    assert.ok(ready.localTaskModel);
    assert.deepEqual(ready.tasks, ["Sort the boxes of papers on one bookcase into labelled folders for my home office"]);
    assert.equal(ready.intelligence?.workstreams[0]?.phaseIds.length, 3);
    assert.match(ready.intelligence?.workstreams[0]?.completionGate ?? "", /customer approves the labels/i);
    assert.equal(isReadyForPlanReview(ready), true);
    const model = ready.intelligence!;
    assert.equal(isReadyForPlanReview({
      ...ready,
      intelligence: {
        ...model,
        workstreams: model.workstreams.map(stream => ({
          ...stream, phaseIds: stream.phaseIds.filter(id => model.primitives.some(phase => phase.id === id && phase.stage)),
        })),
      },
    }), false);
    const french = plan("Je veux les factures triées par date dans des classeurs.", locationAndSchedule);
    assert.ok(french.localTaskModel);
    assert.equal(french.intelligence?.workstreams[0]?.domain, "organization");
    assert.equal(plan("I need the shelves cleaned. I do not want the papers sorted into folders.", locationAndSchedule).localTaskModel, undefined);
  } finally {
    if (previous === undefined) delete process.env.DONEEO_TASK_ML;
    else process.env.DONEEO_TASK_ML = previous;
  }
});

test("French end-of-lease work keeps disassembly, storage, carpet treatment and key return in sequence", () => {
  const request = "Commence par démonter le lit IKEA et mettre ses pièces dans le placard. Ensuite shampooiner le tapis du salon avec une machine de location et finir par remettre les clés dans la boîte du propriétaire.";
  const draft = plan(request);
  assert.equal(draft.sourceText, request);
  assert.deepEqual(draft.tasks.map(title => title.split(" ")[0]), ["Disassemble", "Place", "Clean", "Return"]);
  assert.deepEqual(draft.questions.find(question => question.id === "compound_3_carpet_surface")?.taskBlockId, "task_3_cleaning");
  assert.equal(draft.routeNodes.length, 0);
  assert.equal(isReadyForPlanReview(draft), false);

  const ready = plan(request, { ...locationAndSchedule, compound_3_carpet_surface: "Wet extraction permitted, about 14 m²", compound_4_key_handoff: "Use the key box beside the exit" });
  assert.equal(isReadyForPlanReview(ready), true);
  assert.ok(ready.intelligence?.workstreams[2].resourceIds.includes("carpet_extractor"));
  assert.ok(!ready.intelligence?.workstreams[0].resourceIds.includes("carpet_extractor"));
  assert.ok(optionsFor(ready, {}).length > 0);

  const model = ready.intelligence!;
  const phaseId = model.workstreams[0].phaseIds[0];
  const placeholder = {
    ...ready,
    intelligence: {
      ...model,
      primitives: model.primitives.map(phase => phase.id === phaseId
        ? { ...phase, label: "Assess and complete confirmed household task" }
        : phase),
    },
  };
  assert.equal(isReadyForPlanReview(placeholder), false);
});

test("French yard work holds a missing furniture fastener and rental equipment separately", () => {
  const request = "Sors les bacs d'herbes et mets-les à l'abri, nettoie les dalles avec une laveuse à pression que je n'ai pas, puis remonte ma table pliante qui a perdu un boulon. Si le boulon est à acheter, laisse-moi approuver.";
  const ready = plan(request, { ...locationAndSchedule, compound_3_washing_access: "20 m² of concrete; tap beside patio", compound_4_fitting: "Contact the manufacturer before proposing a model-compatible bolt" });
  assert.equal(isReadyForPlanReview(ready), true);
  assert.equal(ready.intelligence?.workstreams[2].resourceIds.includes("pressure_washer"), true);
  assert.equal(ready.intelligence?.workstreams[3].resourceIds.includes("furniture_fasteners"), true);
  const option = optionsFor(ready, {})[0];
  assert.equal(option.equipmentRows.find(item => item.id === "furniture_fasteners")?.source, "Purchase");
  assert.equal(option.equipmentRows.find(item => item.id === "pressure_washer")?.source, "Rental");
});

test("mixed licensed work preserves the on-site task before an accepting donation centre", () => {
  const request = "I need a verified electrician to replace the dining-room dimmer. Then assemble the two flat-pack nightstands and take the old area rug to the donation centre if they will accept it. I'll approve the part charge first.";
  const ready = plan(request, { ...locationAndSchedule, compound_1_dimmer_model: "Check the installed LED dimmer and propose a compatible replacement first", compound_3_donation_acceptance: "The branch has confirmed it accepts the rug", compound_donation_address: "120 Rue Exemple, Montréal" });
  assert.equal(isReadyForPlanReview(ready), true);
  assert.equal(ready.intelligence?.workstreams[0].qualification, "licensed_professional");
  assert.match(ready.tasks[1], /two nightstands/);
  assert.deepEqual(ready.routeNodes.map(node => node.location), [locationAndSchedule.service_address, "120 Rue Exemple, Montréal"]);
  const split = optionsFor(ready, {}).find(option => option.serviceAssignments.length === 2);
  assert.ok(split);
  assert.equal(split.serviceAssignments[0].tasks, "Tasks 1, 2");
  assert.equal(split.serviceAssignments[0].handoffAfterTask, 2);
  assert.equal(split.serviceAssignments[1].tasks, "Tasks 3");
});

test("a locality alone never clears requested pickup and delivery", () => {
  const request = "Va chercher mes courses déjà réglées, range les provisions sur les étagères, puis fais le ménage léger de l'entrée.";
  const draft = plan(request, { ...locationAndSchedule, compound_1_pickup_release: "Pickup at the staffed counter with the receipt", compound_pickup_address: "Villeray" });
  assert.equal(draft.routeNodes.length, 0);
  assert.equal(isReadyForPlanReview(draft), false);
  assert.ok(draft.questions.some(question => question.id === "compound_pickup_address"));
});

test("bilingual sink replacement keeps licensed work, lifting help and a conditional hose approval", () => {
  const jobs = [
    "Dans ma cuisine, retirer un vieux lavabo double assez lourd et poser le remplaçant déjà acheté. Je veux un plombier autorisé pour raccorder et tester la fuite, et une aide pour le poids et la protection du comptoir. J’ai une clé à tuyau; si un flexible est nécessaire, je veux approuver le prix.",
    "Remove the heavy old double sink and install the replacement sink I already bought. I want a licensed plumber to reconnect the plumbing and test for leaks, and a helper to lift and protect the countertop. I have a pipe wrench; if a supply hose is needed, I want to approve the price.",
  ];
  for (const request of jobs) {
    const pending = plan(request, locationAndSchedule);
    assert.equal(isReadyForPlanReview(pending), false);
    assert.ok(pending.questions.some(question => question.id === "compound_2_sink_fit"));
    assert.ok(pending.questions.some(question => question.id === "compound_3_sink_connections"));

    const ready = plan(request, {
      ...locationAndSchedule,
      compound_1_sink_shutoff: "Accessible and working",
      compound_2_sink_fit: "Same cutout and mounting type",
      compound_3_sink_connections: "Existing water and drain connections confirmed compatible",
    });
    assert.equal(isReadyForPlanReview(ready), true, JSON.stringify(ready.rulesGate));
    assert.deepEqual(ready.intelligence?.workstreams.map(stream => stream.minimumCrew), [2, 2, 1]);
    assert.ok(ready.intelligence?.workstreams.every(stream =>
      stream.qualification === "licensed_professional" && stream.requiredTrades?.includes("Plumbing")));
    assert.match(ready.tasks[0], /countertop|comptoir/i);
    assert.match(ready.tasks[2], /leak test|tester l’étanchéité/i);
    assert.match(ready.tasks[2], /price approval before buying|approbation du prix avant d’acheter/i);
    assert.ok(ready.equipment.every(item => item.supplyType !== "consumable"));
  }
});
