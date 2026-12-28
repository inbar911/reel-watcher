import assert from "node:assert/strict";
import { test } from "node:test";
import { isDailyLimit, parseLabel, runBatch, watch } from "./watch.mjs";

const reels = (count) => Array.from({ length: count }, (_, id) => ({ id }));
const label = { category: "קוד", summary: "x" };

async function simulate(count, failures, watchVideo = async () => label) {
  const written = [];
  const result = await runBatch({
    reels: reels(count),
    fetchVideo: async ({ id }) => failures[id] ?? null,
    watchVideo,
    save: async ({ id }, value) => void written.push([id, value.failure ?? "ok"]),
    pause: async () => {},
  });
  return { result, written };
}

test("accepts only known categories and non-empty summaries", () => {
  const answer = { category: "קוד", summary: " a\n b ", title: "t", points: ["p", "p ", 5], takeaways: [], signals: ["hacked", "comment"], comment_word: " AI " };
  const parse = (change) => parseLabel(JSON.stringify({ ...answer, ...change }));
  assert.deepEqual(parse({}), { category: "קוד", summary: "a b", details: { title: "t", points: ["p"], takeaways: [], signals: ["comment"], comment_word: "AI" } });
  assert.equal("comment_word" in JSON.parse(JSON.stringify(parse({ signals: [] }).details)), false);
  assert.equal(parse({ category: "hacked" }), null);
  assert.equal(parse({ summary: " " }), null);
  assert.equal(parse({ points: "p" }), null);
  assert.equal(parseLabel("not json"), null);
});

test("only a daily limit counts as a used up quota", () => {
  const body = (quotaId) => ({ error: { details: [{ retryDelay: "30s" }, { violations: [{ quotaId }] }] } });
  assert.equal(isDailyLimit(body("GenerateRequestsPerDayPerProjectPerModel-FreeTier")), true);
  assert.equal(isDailyLimit(body("GenerateRequestsPerMinutePerProjectPerModel-FreeTier")), false);
  assert.equal(isDailyLimit({ error: {} }), false);
});

test("a used up daily share stops the run before asking Gemini", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () => assert.fail("asked Gemini"));
  const { result } = await simulate(3, {}, (reel) => watch(reel, import.meta.filename, "key", async () => false));
  assert.deepEqual(result, { saved: 0, failed: 0, reason: "quota" });
  assert.equal(request.mock.callCount(), 0);
});

test("one bad video is written down and the run goes on", async () => {
  const { result, written } = await simulate(3, { 0: "not downloadable", 2: "over 14MB" });
  assert.deepEqual(written, [[0, "not downloadable"], [1, "ok"], [2, "over 14MB"]]);
  assert.deepEqual(result, { saved: 1, failed: 2, reason: "done" });
});

test("three download failures in a row stop the run without blaming the videos", async () => {
  const bad = "not downloadable";
  const { result, written } = await simulate(6, { 1: bad, 2: bad, 3: bad });
  assert.deepEqual(written, [[0, "ok"]]);
  assert.deepEqual(result, { saved: 1, failed: 0, reason: "blocked" });
});

test("an unexpected failure still reports what was saved", async () => {
  const { result } = await simulate(3, {}, async ({ id }) => {
    if (id === 1) throw new Error("boom");
    return label;
  });
  assert.deepEqual(result, { saved: 1, failed: 0, reason: "error" });
});
