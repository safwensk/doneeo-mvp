import assert from "node:assert/strict";
import test from "node:test";
import { applyCustomerAnswers, buildJobIntelligence } from "../lib/job-intelligence";
import {
  applyPlanTemplate, isPlanTemplate, isPlanTemplateSignature, planTemplatePrompt,
  planTemplateSignature, projectPlanTemplate,
} from "../lib/plan-template";
import { enforceSafety, fallbackAnalysis } from "../lib/planner";
import { applyDoneeoRulesGate } from "../lib/rules-gate";

const firstRequest = "Move my sofa from the living room to the office, then pick up the TV in Anjou and deliver it to Sherbrooke.";
const nextRequest = "I need someone to move my couch from the living room to the office, then pick up the television in Anjou and deliver it to Laval.";

function confirmedPlan() {
  const draft = fallbackAnalysis(firstRequest);
  const answers = {
    onsite_address: "177 Rue Private Example, Montréal",
    pickup_address: "188 Rue Private Example, Anjou",
    delivery_address: "199 Rue Private Example, Sherbrooke",
    handling_access: "No stairs, clear and level path",
    handling_size_weight: "45 kg", customer_help: false,
    delivery_item_size: "55 inch, 20 kg", delivery_packaging: false,
    delivery_pickup_access: "Clear ground-floor path", delivery_dropoff_access: "Clear ground-floor path",
    schedule: "Tomorrow at 8:30 AM", custom_private_answer: "Private unconfirmed note",
  };
  const history = [
    { id: "delivery_address", label: "Private customer Taylor to Sherbrooke", taskBlockId: "item_delivery" },
    { id: "pickup_address", label: "Private account note", taskBlockId: "item_delivery" },
    { id: "custom_private_answer", label: "Private free text" },
  ];
  const result = buildJobIntelligence(applyDoneeoRulesGate(enforceSafety(applyCustomerAnswers(draft, answers))));
  return { ...result, planConfirmed: true, answeredQuestions: history };
}

test("verified plan memory projects only recognised structure and fixed question keys", () => {
  const original = confirmedPlan();
  const projected = projectPlanTemplate(original);
  assert.ok(projected);
  assert.ok(isPlanTemplate(projected.template));
  assert.ok(isPlanTemplateSignature(projected.signature));
  assert.equal(projected.signature, planTemplateSignature(fallbackAnalysis(nextRequest)));
  assert.deepEqual(projected.template.outcomes.map(outcome => outcome.action), ["move", "pickup", "delivery"]);
  assert.deepEqual(projected.template.questionKeys, ["delivery_address", "pickup_address"]);
  for (const stored of [JSON.stringify(projected), planTemplatePrompt(projected.template)]) {
    assert.doesNotMatch(stored, /Private|177|188|199|Anjou|Sherbrooke|45 kg|8:30/);
  }
  assert.equal(isPlanTemplate({ ...projected.template, address: "188 Rue Private Example" }), false);
  assert.equal(isPlanTemplate({ ...projected.template, questionKeys: ["custom_private_answer"] }), false);
  assert.equal(isPlanTemplateSignature('v1:{"recurring":false,"outcomes":[{"action":"move","itemIds":["188 rue"],"afterPrevious":false}]}'), false);
  assert.equal(projectPlanTemplate({ ...original, planConfirmed: false }), null);
});

test("compatible memory guides open questions and preserves this customer's facts and requirements", () => {
  const { template } = projectPlanTemplate(confirmedPlan())!;
  const next = fallbackAnalysis(nextRequest);
  const before = next.questions.map(question => question.id);
  const guided = applyPlanTemplate(next, template);
  assert.ok(before.indexOf("pickup_address") < before.indexOf("delivery_address"));
  assert.ok(guided.questions.findIndex(question => question.id === "delivery_address")
    < guided.questions.findIndex(question => question.id === "pickup_address"));
  assert.equal(guided.questions[0], next.questions[0]);
  assert.deepEqual(guided.extractedAnswers, next.extractedAnswers);
  assert.deepEqual(guided.routeNodes, next.routeNodes);
  assert.deepEqual(guided.tasks, next.tasks);
  assert.deepEqual(guided.estimate, next.estimate);
  assert.equal(guided.recommendedTeamSize, next.recommendedTeamSize);
  assert.equal(guided.planConfirmed, undefined);
  const changedScope = fallbackAnalysis(`${nextRequest} Then clean the garage.`);
  assert.notEqual(planTemplateSignature(changedScope), planTemplateSignature(next));
  assert.equal(applyPlanTemplate(changedScope, template), changedScope);
});

test("live safety and required-question priorities take precedence over a matching template", () => {
  const { template } = projectPlanTemplate(confirmedPlan())!;
  const next = fallbackAnalysis(nextRequest);
  const gate = applyDoneeoRulesGate(next).rulesGate!;
  const standard = { ...next, rulesGate: { ...gate, status: "needs_information" as const, riskLevel: "standard" as const,
    issues: [{ code: "safety.pickup", domain: "safety" as const, severity: "warning" as const,
      title: "Confirm safe pickup", detail: "Confirm the current pickup details", questionId: "pickup_address" }] } };
  assert.deepEqual(applyPlanTemplate(standard, template).questions, next.questions);
  const elevated = { ...standard, rulesGate: { ...standard.rulesGate, riskLevel: "elevated" as const } };
  assert.equal(applyPlanTemplate(elevated, template), elevated);
  assert.doesNotMatch(planTemplatePrompt(template), /questionKeys|delivery_address|qualification"/);
});
