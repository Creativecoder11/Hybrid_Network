import { test } from "node:test";
import assert from "node:assert/strict";
import { getUsageHexColor, getUsageTextClass, getUsageTone } from "@/lib/utils/usageTone";

test("usage tone stays green below 50%, turns amber at 50%+, and turns red at 100%+", () => {
  assert.equal(getUsageTone(0, 500), "green");
  assert.equal(getUsageTone(249.9, 500), "green");
  assert.equal(getUsageTone(250, 500), "amber");
  assert.equal(getUsageTone(499.9, 500), "amber");
  assert.equal(getUsageTone(500, 500), "red");
  assert.equal(getUsageTone(620, 500), "red");
});

test("unlimited or missing allowance stays green/default", () => {
  assert.equal(getUsageTone(500, null), "green");
  assert.equal(getUsageTone(500, 0), "green");
  assert.equal(getUsageTone(null, 500), "green");
  assert.equal(getUsageTextClass(500, null), "text-text-primary");
});

test("text classes and hex colors map to the same thresholds", () => {
  assert.equal(getUsageTextClass(100, 500), "text-text-primary");
  assert.equal(getUsageTextClass(250, 500), "text-amber");
  assert.equal(getUsageTextClass(500, 500), "text-red");

  assert.equal(getUsageHexColor(100, 500), "#4ADE80");
  assert.equal(getUsageHexColor(250, 500), "#F59E0B");
  assert.equal(getUsageHexColor(500, 500), "#F87171");
});
