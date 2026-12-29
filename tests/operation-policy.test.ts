import assert from "node:assert/strict";
import test from "node:test";
import { operationPolicy } from "../lib/operation-policy";
import type { EquipmentRequirement } from "../lib/planner";

const catalogue = Object.fromEntries([
  "drill", "dolly", "level", "stud_finder", "mounting_hardware", "assembly_tools", "vehicle", "blankets", "straps",
  "plumbing_tools", "leak_protection", "plumbing_parts", "cleaning_equipment", "cleaning_products", "ppe", "pressure_washer",
].map(id => [id, { id, name: id, rentalEstimate: 15, required: true, purpose: "For the requested work" } satisfies EquipmentRequirement]));

function policy(task: string, request = task, action = task) {
  return operationPolicy(task, action, request, catalogue);
}

test("a small fix and an unfamiliar organizing task do not require a job template", () => {
  const repair = policy("Tighten the loose latch on my craft box.");
  assert.equal(repair?.domain, "general_maintenance");
  assert.equal(repair?.minimumCrew, 1);
  assert.deepEqual(repair?.equipment.map(item => item.id), ["assembly_tools"]);
  assert.equal(policy("Étiqueter les bacs de tesselles de mosaïque")?.domain, "organization");
  assert.equal(policy("Alphabetize the postcards")?.domain, "organization");
  assert.equal(policy("Do the thing I mentioned"), null);
});

test("crew floors come from the customer and the catalogue, never a generated instruction", () => {
  assert.equal(policy("Monter une table de chevet en kit")?.minimumCrew, 1);
  assert.equal(policy("Assemble a dining table")?.minimumCrew, 2);
  const setup = "Set up the modular display";
  assert.equal(policy(setup, setup + ". The manufacturer requires three people.", "One person sets up the display.")?.minimumCrew, 3);
  assert.equal(policy(setup, setup + ". The manufacturer requires six people."), null);
  assert.equal(policy("Move the heavy chest into storage")?.minimumCrew, 2);
  assert.equal(policy("Move the grand piano"), null);
});

test("only the trade task requires the plumbing licence, and inspection does not authorize repairs", () => {
  const request = "Changer le siphon après accord sur la pièce, puis vider et nettoyer le meuble.";
  const repair = policy("Changer le siphon", request, "Changer le siphon avec un aide non qualifié.");
  assert.equal(repair?.qualification, "licensed_professional");
  assert.deepEqual(repair?.requiredTrades, ["Plumbing"]);
  assert.ok(repair?.equipment.some(item => item.id === "plumbing_parts"));
  assert.equal(policy("vider et nettoyer le meuble", request)?.domain, "cleaning");
  assert.equal(policy("vider et nettoyer le meuble", request)?.qualification, "general_helper");
  assert.equal(policy("Inspect the sink", "Inspect the sink only.", "Replace the pipe"), null);
  assert.equal(policy("Inspect the sink")?.equipment.some(item => item.id === "plumbing_parts"), false);
});

test("the shared cleaning verb applies to the listed rooms, not unrelated locations", () => {
  assert.equal(policy("Cuisine, salle de bain, planchers.", "Ménage toutes les semaines. Cuisine, salle de bain, planchers.")?.domain, "cleaning");
  assert.equal(policy("Cuisine, salle de bain, planchers."), null);
  const wash = policy("Wash the front path", "Wash the front path with a rented pressure washer.");
  assert.equal(wash?.qualification, "skilled_executor");
  assert.ok(wash?.equipment.some(item => item.id === "pressure_washer"));
  assert.equal(policy("Bring a rented pressure washer")?.skill, "Equipment coordination");
});

test("event setup, teardown and rental are separate, with staffing set per activity", () => {
  const request = "Louer six tables pliantes et les mettre dans les allées, puis démonter après la foire. Deux aides selon l'organisateur.";
  const rent = policy("Louer six tables pliantes", request);
  assert.equal(rent?.skill, "Equipment coordination");
  assert.equal(rent?.equipment[0]?.id, "folding_table");
  assert.equal(rent?.equipment[0]?.suppliedOnSite, undefined);
  assert.equal(policy("les mettre dans les allées", request)?.minimumCrew, 2);
  assert.equal(policy("démonter après la foire", request)?.skill, "Event teardown");
  assert.equal(policy("Réserver la porte de chargement")?.skill, "Access coordination");
});

test("in-home handling has no vehicle and route work has explicit pickup and delivery", () => {
  assert.equal(policy("Carry the crate to the garage")?.equipment.some(item => item.id === "vehicle"), false);
  assert.equal(policy("Récupérer les cadres chez le fournisseur")?.workAction, "pickup");
  assert.equal(policy("Livrer les cadres au studio")?.workAction, "delivery");
  assert.equal(policy("Fixer les cadres sur la cloison")?.domain, "mounting");
});

test("unknown equipment, special risks and generated scope escalation fail closed", () => {
  assert.equal(operationPolicy("Tighten the handle", "Tighten the handle", "Tighten the handle", {}), null);
  assert.equal(policy("Clean the basement", "Clean the basement with asbestos present."), null);
  assert.equal(policy("Clean the floor", "Clean the floor", "Replace the water line"), null);
  assert.equal(policy("Clean the floor", "Clean the floor", "Repair electrical wiring"), null);
  assert.equal(policy("Replace the faucet", "Replace the faucet", "Replace the faucet without approval"), null);
});

test("only a complete customer-provided supply group is marked available", () => {
  const wash = "Mop the hall";
  const group = (facts: string, action = wash) => policy(wash, wash + ". " + facts, action)
    ?.equipment.find(item => item.id === "cleaning_equipment")?.suppliedOnSite;
  assert.equal(group("A vacuum and mop are beside the entrance."), true);
  assert.equal(group("J’ai déjà l’aspirateur et la vadrouille."), true);
  assert.equal(group("I have a vacuum."), undefined);
  assert.equal(group("I have a vacuum but please bring a mop."), undefined);
  assert.equal(group("I have a vacuum and mop. The mop is broken."), undefined);
  assert.equal(group("", "A vacuum and mop are beside the entrance."), undefined);
  const tool = (facts: string) => policy("Hang the frames on the wall", "Hang the frames on the wall. " + facts)
    ?.equipment.find(item => item.id === "drill")?.suppliedOnSite;
  assert.equal(tool("I have a drill."), undefined);
  assert.equal(tool("I have a drill and bits."), true);
});

test("an explicit no-connection constraint cannot conceal electrical work", () => {
  const tables = "Louer six tables pliantes";
  const disclaimer = "Coordonner la location. Aucun branchement électrique n’est nécessaire.";
  assert.equal(policy(tables, tables, disclaimer)?.skill, "Equipment coordination");
  assert.equal(policy(tables, tables, disclaimer + " Installer une prise de courant."), null);
  assert.equal(policy(tables, tables, "Faire le branchement électrique."), null);
  assert.equal(policy(tables, tables, "No electrical connection required. Replace the wiring."), null);
});

test("checking for hidden services is distinct from modifying them", () => {
  const task = "Fixer deux cadres au mur";
  const check = "Vérifier l’absence de câbles ou de tuyaux avant de percer. Fixer les cadres.";
  assert.equal(policy(task, task, check)?.domain, "mounting");
  assert.equal(policy(task, task, check + " Réparer un tuyau."), null);
  const checkEn = "Verify there are no electrical wires or pipes. Install the wall frames.";
  assert.equal(policy(task, task, checkEn)?.domain, "mounting");
  assert.equal(policy(task, task, checkEn + " Replace the drain line."), null);
});

test("work platform rental follows the customer's condition and stays subject to approval", () => {
  const task = "Assemble the display";
  const platform = (extra: string) => policy(task, task + ". " + extra, "Assemble the display and rent a work platform.")?.equipment.find(item => item.id === "work_platform");
  const optional = platform("Rent a below-one-metre work platform if required.");
  assert.equal(optional?.required, false);
  assert.equal(optional?.suppliedOnSite, undefined);
  assert.match(optional?.purpose ?? "", /approval/);
  assert.equal(platform("Louer une plateforme de travail si nécessaire.")?.required, false);
  assert.equal(platform("Rent a work platform.")?.required, true);
  assert.equal(platform("Do not rent a work platform."), undefined);
  assert.equal(platform(""), undefined);
});
