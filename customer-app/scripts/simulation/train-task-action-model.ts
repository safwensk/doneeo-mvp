import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readReviewedExamples, trainTaskActionModel } from "./task-action-training";

const [reviewedPath, outputPath] = process.argv.slice(2);
const activeModel = fileURLToPath(new URL("../../../lib/task-action-model.json", import.meta.url));
if (!reviewedPath || !outputPath || resolve(outputPath).toLowerCase() === activeModel.toLowerCase()) {
  throw new Error("Provide a reviewed JSONL and an output file separate from the active model.");
}
const trained = trainTaskActionModel(readReviewedExamples(resolve(reviewedPath)));
const destination = resolve(outputPath);
writeFileSync(destination, `${JSON.stringify(trained)}\n`, { flag: "wx" });
console.log(`Trained ${trained.labels.length} labels on ${trained.trainingExamples} local examples and ${Object.keys(trained.weights).length} features.`);
