export const taskActionLabels = [
  "pickup", "delivery", "move", "mount", "install", "disconnect", "assemble", "clean",
  "organize", "paint", "garden", "repair", "inspect", "dispose", "remove", "none",
] as const;

export type TaskActionLabel = typeof taskActionLabels[number];

export type TaskActionModel = {
  version: string;
  labels: readonly TaskActionLabel[];
  bias: number[];
  weights: Record<string, number[]>;
  trainingExamples: number;
};

const stopWords = new Set([
  "a", "an", "and", "at", "au", "aux", "ce", "ces", "cette", "d", "de", "des", "du", "en", "et",
  "for", "i", "in", "it", "j", "je", "l", "la", "le", "les", "me", "mes", "mon", "my", "of",
  "on", "or", "our", "the", "their", "this", "to", "un", "une", "with", "you", "your",
]);

export function taskActionFeatures(text: string): Array<[string, number]> {
  const words = text.slice(0, 500).normalize("NFD").replace(/\p{M}/gu, "")
    .toLowerCase().match(/\p{L}+/gu)?.slice(0, 40) ?? [];
  const features = new Map<string, number>();
  for (const [index, word] of words.entries()) {
    if (stopWords.has(word)) continue;
    features.set(`word:${word}`, 1.5);
    const next = words[index + 1];
    if (next) features.set(`pair:${word} ${next}`, 1);
    const bounded = `^${word}$`;
    for (let size = 3; size <= 5; size++) {
      for (let start = 0; start + size <= bounded.length; start++) {
        features.set(`char:${bounded.slice(start, start + size)}`, 0.7);
      }
    }
  }
  const magnitude = Math.sqrt([...features.values()].reduce((sum, value) => sum + value * value, 0));
  return [...features].map(([feature, value]) => [feature, value / magnitude]);
}

export function actionProbabilities(logits: number[]): number[] {
  const largest = Math.max(...logits);
  const exponents = logits.map(logit => Math.exp(logit - largest));
  const total = exponents.reduce((sum, value) => sum + value, 0);
  return exponents.map(value => value / total);
}
