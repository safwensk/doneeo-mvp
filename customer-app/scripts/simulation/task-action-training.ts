import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  actionProbabilities, taskActionFeatures, taskActionLabels, type TaskActionLabel, type TaskActionModel,
} from "../../../lib/task-action-features";

export type TrainingExample = {
  text: string;
  action: TaskActionLabel;
  caseId?: string;
  completionSource?: "sample_checkpoints" | "recorded_order_status" | null;
};

const seedPath = new URL("./task-action-seed.json", import.meta.url);
const seed = JSON.parse(readFileSync(seedPath, "utf8")) as Record<TaskActionLabel, string[]>;
export const seedExamples: readonly TrainingExample[] = taskActionLabels.flatMap(action => seed[action].map(text => ({ text, action })));

export function trainingPhraseKey(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/\p{L}+/gu)?.join(" ") ?? "";
}

export function readReviewedExamples(path: string, requireCaseId = false): TrainingExample[] {
  return readFileSync(path, "utf8").split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim()) return [];
    const row = JSON.parse(line);
    if (row?.reviewStatus !== "approved") return [];
    if (typeof row.text !== "string" || row.text.trim().length < 4 || row.text.length > 500 || !trainingPhraseKey(row.text)
      || !taskActionLabels.includes(row.action) || (requireCaseId && (typeof row.caseId !== "string" || !/^[a-f0-9]{64}$/.test(row.caseId)))) {
      throw new Error("Invalid approved task example at line " + (index + 1) + ".");
    }
    return [{ text: row.text.trim(), action: row.action, caseId: typeof row.caseId === "string" ? row.caseId : undefined,
      completionSource: row.completionSource === "recorded_order_status" || row.completionSource === "sample_checkpoints" ? row.completionSource : null }];
  });
}

export function trainTaskActionModel(reviewed: readonly TrainingExample[]): TaskActionModel {
  const labelIndexes = new Map(taskActionLabels.map((label, index) => [label, index]));
  const examples = new Map<string, TrainingExample>();
  const orderedReviews = reviewed.map(example => ({ example, key: trainingPhraseKey(example.text) }))
    .sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0);
  for (const example of [
    ...seedExamples,
    ...orderedReviews.map(entry => entry.example),
  ]) {
    const key = trainingPhraseKey(example.text);
    const previous = examples.get(key);
    if (previous && previous.action !== example.action) throw new Error("Conflicting labels on a repeated training phrase.");
    examples.set(key, example);
  }

  const vocabulary = new Map<string, number>();
  const classCounts = Array<number>(taskActionLabels.length).fill(0);
  const rows = [...examples.values()].map(({ text, action }) => {
    const features = taskActionFeatures(text);
    for (const [feature] of features) vocabulary.set(feature, (vocabulary.get(feature) ?? 0) + 1);
    const label = labelIndexes.get(action)!;
    classCounts[label]++;
    return { features, label };
  });

  // Requiring two different examples limits memorization of incidental names and objects.
  const weights = new Map([...vocabulary].filter(([, count]) => count >= 2)
    .map(([feature]) => [feature, Array<number>(taskActionLabels.length).fill(0)]));
  const bias = Array<number>(taskActionLabels.length).fill(0);
  const data = rows.map(({ label, features }) => ({
    label,
    features: features.flatMap(([feature, value]) => {
      const coefs = weights.get(feature);
      return coefs ? [{ coefs, value }] : [];
    }),
    weight: Math.min(3, rows.length / (taskActionLabels.length * classCounts[label])),
  }));

  let randomState = 0xdeb201;
  function shuffleIndexes(indexes: number[]) {
    for (let index = indexes.length - 1; index > 0; index--) {
      randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
      const swap = randomState % (index + 1);
      [indexes[index], indexes[swap]] = [indexes[swap], indexes[index]];
    }
  }

  const indexes = data.map((_, index) => index);
  for (let epoch = 0; epoch < 100; epoch++) {
    const rate = 0.5 / (1 + epoch / 40);
    const decay = 1 - rate * 0.03;
    for (const coefs of weights.values()) {
      for (let label = 0; label < coefs.length; label++) coefs[label] *= decay;
    }
    shuffleIndexes(indexes);
    for (const index of indexes) {
      const row = data[index];
      const logits = [...bias];
      for (const { coefs, value } of row.features) {
        for (let label = 0; label < coefs.length; label++) logits[label] += coefs[label] * value;
      }
      const probabilities = actionProbabilities(logits);
      for (const [label, probability] of probabilities.entries()) {
        const gradient = rate * row.weight * ((label === row.label ? 1 : 0) - probability);
        bias[label] += gradient;
        for (const { coefs, value } of row.features) coefs[label] += gradient * value;
      }
    }
  }

  function rounded(weight: number): number {
    return Math.round(weight * 1000) / 1000;
  }

  const coefficients: Omit<TaskActionModel, "version"> = {
    labels: taskActionLabels,
    bias: bias.map(rounded),
    weights: Object.fromEntries([...weights].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([feature, coefs]) => [feature, coefs.map(rounded)])),
    trainingExamples: rows.length,
  };
  const fingerprint = createHash("sha256").update(JSON.stringify(coefficients)).digest("hex").slice(0, 16);
  return { version: `logreg-v1-${fingerprint}`, ...coefficients };
}
