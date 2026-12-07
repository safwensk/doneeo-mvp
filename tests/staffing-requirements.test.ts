import assert from "node:assert/strict";
import test from "node:test";
import { optionsFor } from "../app/_domain/plan-options";
import { applyCustomerAnswers, buildJobIntelligence } from "../lib/job-intelligence";
import { enforceSafety, fallbackAnalysis } from "../lib/planner";
import { applyDoneeoRulesGate } from "../lib/rules-gate";
import { requestedCrew, requestedProviderTrades } from "../lib/staffing-requirements";
import { augmentWithHouseholdKnowledge } from "../lib/work-ontology";

function prepare(request: string, answers: Record<string, string | boolean> = {}) {
  const draft = augmentWithHouseholdKnowledge(enforceSafety(fallbackAnalysis(request)));
  return buildJobIntelligence(applyDoneeoRulesGate(enforceSafety(applyCustomerAnswers(draft, answers))));
}

test("explicit headcounts and additive specialist requests work in French and English", () => {
  assert.equal(requestedCrew("Me faut 2 personnes pour reprendre une télé en magasin.").paidMinimum, 2);
  assert.equal(requestedCrew("Deux personnes svp, je ne peux pas soulever l'armoire.").paidMinimum, 2);
  assert.equal(requestedCrew("Faire venir un menuisier et une deuxième personne pour sortir la porte.").paidMinimum, 2);
  assert.equal(requestedCrew("I need a qualified general contractor to replace drywall, and two crew members to carry panels.").paidMinimum, 3);
  assert.deepEqual(requestedCrew("I need two people including me to carry the couch."), { paidMinimum: 1, totalMinimum: 2 });
  assert.deepEqual(requestedCrew("Compare one person who can do both or a separate mover. No need for two helpers."), { paidMinimum: 1, totalMinimum: 1 });
});

test("requested paid crew size remains a floor for every estimate and option", () => {
  const request = "J'ai une grande armoire à assembler. Deux personnes svp. J'ai les outils et je ne peux pas aider.";
  const analysis = prepare(request, {
    service_address: "100 Rue Exemple, Montréal", schedule: "Friday at 1:00 PM",
    furniture_models: "One large wardrobe", parts_complete: "Yes — checked", furniture_anchoring: false,
    wall_type: "Drywall", packaging_removal: false,
  });
  assert.equal(analysis.rulesGate?.requestedPaidCrew, 2);
  assert.equal(analysis.intelligence?.manpower.minimum, 2);
  assert.ok(analysis.intelligence?.workstreams.some(stream => stream.minimumCrew >= 2));
  const options = optionsFor(analysis, {});
  assert.ok(options.length > 0);
  assert.ok(options.every(option => option.teamFormation.length >= 2));
});

test("a requested crew of three stays a paid minimum throughout the plan", () => {
  const request = "Looking for a crew of three in downtown Montréal to load in a small art show, set up eight folding tables and move fifteen sealed artwork boxes from the loading bay upstairs via the freight elevator. Venue only allows access 7:30–9:30 a.m., and I cannot help. Need those tables rented and picked up beforehand.";
  const analysis = prepare(request);
  assert.deepEqual(requestedCrew(request), { paidMinimum: 3, totalMinimum: 1 });
  assert.equal(analysis.rulesGate?.requestedPaidCrew, 3);
  assert.equal(analysis.intelligence?.manpower.minimum, 3);
});

test("group size distinguishes a requested team, customer participation and existing crews", () => {
  assert.deepEqual(requestedCrew("J’ai besoin d’une équipe de trois personnes pour porter les tables."), { paidMinimum: 3, totalMinimum: 1 });
  assert.deepEqual(requestedCrew("Une équipe de 3 pour porter les tables, dont moi."), { paidMinimum: 1, totalMinimum: 3 });
  assert.deepEqual(requestedCrew("I need a team of four, including me, to unload."), { paidMinimum: 1, totalMinimum: 4 });
  for (const request of [
    "I need help moving the couch. My team of three workers can unload.",
    "I need someone to coordinate with my crew of three people.",
    "A crew of three came last time. I need one helper today.",
    "I do not need a team of three. Just one person, please.",
    "We might need a crew of three later.",
    "Je n’ai pas besoin d’une équipe de trois personnes.",
    "Je cherche un chariot pour mon équipe de trois personnes.",
  ]) assert.deepEqual(requestedCrew(request), { paidMinimum: 1, totalMinimum: 1 }, request);
});

test("a named carpenter stays attached to the cabinet phase and its proposed teams", () => {
  const request = "I need a carpenter to assemble a cabinet.";
  const analysis = prepare(request);
  assert.deepEqual(analysis.rulesGate?.requestedTrades, ["Carpentry"]);
  assert.equal(analysis.rulesGate?.providerClass, "skilled_executor");
  assert.deepEqual(analysis.intelligence?.workstreams[0].requiredTrades, ["Carpentry"]);
  const options = optionsFor(analysis, {});
  assert.ok(options.length > 0);
  assert.ok(options.every(option => option.teamFormation.some(member => /carpentry/i.test(member.role))));
});

test("French regulated work is kept separate from the owner's excluded scope", () => {
  const electrical = applyDoneeoRulesGate(fallbackAnalysis("Je veux un électricien licencié pour remplacer le gradateur dans le salon."));
  assert.equal(electrical.rulesGate?.providerClass, "licensed_professional");
  assert.deepEqual(electrical.rulesGate?.requestedTrades, ["Electrical"]);
  assert.deepEqual(requestedProviderTrades("Mount a mirror. No electrician or electrical work needed."), []);
  const mirror = applyDoneeoRulesGate(fallbackAnalysis("Mount a mirror in the entry. No electrical work."));
  assert.notEqual(mirror.rulesGate?.providerClass, "licensed_professional");
});
