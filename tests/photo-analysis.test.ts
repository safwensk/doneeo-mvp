import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { POST } from "../app/api/internal/photo-analysis/route";

const token = "local-photo-analysis-stub-token-32-characters";
const imageDataUrl = "data:image/jpeg;base64,/9j/2Q==";
const purpose = "Read the model visible on the appliance label";
const question = "What is the appliance model?";
const observation = "The label shows model XYZ1000.";

function fixture(t: TestContext) {
  const globals = globalThis as typeof globalThis & { __DONEEO_PLANNER_INTERNAL_TOKEN__?: string };
  const previousToken = globals.__DONEEO_PLANNER_INTERNAL_TOKEN__;
  globals.__DONEEO_PLANNER_INTERNAL_TOKEN__ = token;
  t.after(() => { globals.__DONEEO_PLANNER_INTERNAL_TOKEN__ = previousToken; });
  for (const key of ["OPENAI_API_KEY", "DONEEO_PHOTO_VISION", "DONEEO_PHOTO_VISION_MODEL", "DONEEO_PLAN_AI"]) {
    const before = process.env[key];
    delete process.env[key];
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
  process.env.OPENAI_API_KEY = "local-photo-vision-stub";
  process.env.DONEEO_PLAN_AI = "off";
}

function request(body: unknown, providedToken = token, headers: HeadersInit = {}) {
  return new Request("http://localhost/api/internal/photo-analysis", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Doneeo-Planner-Token": providedToken, ...headers },
    body: JSON.stringify(body),
  });
}

function completed(suggestedAnswer: string, needsConfirmation = "") {
  return Response.json({ status: "completed", output: [{ type: "message", content: [{
    type: "output_text", text: JSON.stringify({ observation, suggestedAnswer, needsConfirmation }),
  }] }] });
}

test("one authorized photo sends one private vision request even with text AI off", async t => {
  fixture(t);
  const model = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(options.redirect, "manual");
    const body = JSON.parse(String(options.body));
    assert.equal(body.model, "gpt-5.4-mini");
    assert.equal(body.store, false);
    assert.equal(body.text.format.strict, true);
    assert.deepEqual(body.input[0].content, [
      { type: "input_text", text: JSON.stringify({ purpose, question, answerOptions: [] }) },
      { type: "input_image", image_url: imageDataUrl, detail: "auto" },
    ]);
    return completed("XYZ1000", "Check that the full model is visible.");
  });
  const response = await POST(request({ imageDataUrl, purpose, question, address: "Do not send this" }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { observation, suggestedAnswer: "XYZ1000", needsConfirmation: "Check that the full model is visible." });
  assert.equal(model.mock.callCount(), 1);
});

test("authorization, bounded images and required context are checked before contacting the provider", async t => {
  fixture(t);
  const model = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected request"); });
  assert.equal((await POST(request({ imageDataUrl, purpose }, "incorrect"))).status, 403);
  assert.equal((await POST(request({ imageDataUrl, purpose }, token, { "Content-Length": "4000000" }))).status, 400);
  assert.equal((await POST(request({ imageDataUrl: "https://example.test/private.jpg", purpose }))).status, 400);
  assert.equal((await POST(request({ imageDataUrl: "data:image/jpeg;base64,invalid", purpose }))).status, 400);
  assert.equal((await POST(request({ imageDataUrl, purpose: "x".repeat(301) }))).status, 400);
  assert.equal((await POST(request({ imageDataUrl, purpose, answerOptions: [""] }))).status, 400);
  const oversized = "data:image/jpeg;base64,/9j/" + "AAAA".repeat(800_000);
  assert.equal((await POST(request({ imageDataUrl: oversized, purpose }))).status, 400);
  assert.equal(model.mock.callCount(), 0);
});

test("missing and disabled credentials keep typed details available without a provider call", async t => {
  fixture(t);
  const model = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected request"); });
  delete process.env.OPENAI_API_KEY;
  const missing = await POST(request({ imageDataUrl, purpose }));
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).error, /describe what you see/);
  process.env.OPENAI_API_KEY = "local-photo-vision-stub";
  process.env.DONEEO_PHOTO_VISION = "OFF";
  assert.equal((await POST(request({ imageDataUrl, purpose }))).status, 503);
  assert.equal(model.mock.callCount(), 0);
});

test("suggested replies require a visual question and exact option match", async t => {
  fixture(t);
  t.mock.method(globalThis, "fetch", async () => completed("XYZ1000"));
  const cases = [
    { input: { question, answerOptions: ["XYZ1000", "Not sure"] }, expected: "XYZ1000" },
    { input: { question, answerOptions: ["Other", "Not sure"] }, expected: "" },
    { input: { question: "Are there any concealed wires behind the wall?" }, expected: "" },
    { input: {}, expected: "" },
  ];
  for (const { input, expected } of cases) {
    const response = await POST(request({ imageDataUrl, purpose, ...input }));
    assert.equal((await response.json()).suggestedAnswer, expected);
  }
});

test("provider failures and refusals leave a safe typed-answer fallback", async t => {
  fixture(t);
  t.mock.method(globalThis, "fetch", async () => new Response("internal provider error", { status: 429 }));
  const unavailable = await POST(request({ imageDataUrl, purpose }));
  assert.equal(unavailable.status, 503);
  assert.doesNotMatch((await unavailable.json()).error, /internal provider error/);
  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", async () => Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "refusal" }] }] }));
  const refused = await POST(request({ imageDataUrl, purpose }));
  assert.equal(refused.status, 502);
  assert.match((await refused.json()).error, /Describe the details/);
});
