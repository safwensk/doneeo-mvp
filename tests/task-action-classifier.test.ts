import assert from "node:assert/strict";
import test from "node:test";
import { classifyTaskAction, taskActionModelVersion } from "../lib/task-action-classifier";

test("the local classifier identifies sorting on independently worded English and French examples", () => {
  assert.match(taskActionModelVersion, /^logreg-v1-[a-f0-9]{16}$/);
  assert.equal(classifyTaskAction("sorted by surname")?.action, "organize");
  assert.equal(classifyTaskAction("classés par an dans des classeurs")?.action, "organize");
});

test("the local classifier abstains when a clause only describes a location or an existing condition", () => {
  assert.equal(classifyTaskAction("boxes from my bookcase"), undefined);
  assert.equal(classifyTaskAction("my old books will remain on the shelf"), undefined);
  assert.equal(classifyTaskAction("le véhicule est stationné à l'extérieur"), undefined);
});
