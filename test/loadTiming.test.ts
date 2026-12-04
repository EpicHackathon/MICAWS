import assert from "node:assert/strict";
import test from "node:test";
import { waitForLoadMinute } from "../scripts/loadTiming.js";

test("wall-clock load pacing waits for the next wave", async () => {
  let now = 1_000;
  await waitForLoadMinute(
    0,
    1,
    async (ms) => {
      now += ms;
    },
    () => now,
  );
  assert.equal(now, 60_000);
});

test("a suspension before or during a wait invalidates the run, including its final checkpoint", async () => {
  const idle = async () => {};
  await assert.rejects(
    waitForLoadMinute(0, 20, idle, () => 22 * 60_000),
    /Missed/,
  );
  let now = 119 * 60_000;
  await assert.rejects(
    waitForLoadMinute(
      0,
      120,
      async () => {
        now += 4 * 60_000;
      },
      () => now,
    ),
    /Missed/,
  );
  await assert.rejects(
    waitForLoadMinute(0, 1, idle, () => -60_000),
    /backwards/,
  );
});
