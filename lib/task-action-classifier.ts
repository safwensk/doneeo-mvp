import weights from "./task-action-model.json";
import { actionProbabilities, taskActionFeatures, type TaskActionLabel, type TaskActionModel } from "./task-action-features";

export type TaskAction = Exclude<TaskActionLabel, "none">;

export const taskActionModelVersion = weights.version;

const model = weights as TaskActionModel;
const minimumConfidence = 0.78;
const minimumMargin = 0.6;

export function classifyTaskAction(text: string, taskModel: TaskActionModel = model): { action: TaskAction; confidence: number; margin: number } | undefined {
  const logits = [...taskModel.bias];
  for (const [feature, value] of taskActionFeatures(text)) {
    const coefficients = taskModel.weights[feature];
    if (!coefficients) continue;
    for (const [index, coefficient] of coefficients.entries()) logits[index] += coefficient * value;
  }
  const [best, second] = actionProbabilities(logits)
    .map((confidence, index) => ({ action: taskModel.labels[index], confidence }))
    .sort((left, right) => right.confidence - left.confidence);
  const margin = best.confidence - second.confidence;
  if (best.action === "none" || best.confidence < minimumConfidence || margin < minimumMargin) return undefined;
  return { action: best.action, confidence: best.confidence, margin };
}
