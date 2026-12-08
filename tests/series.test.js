import test from "node:test";
import assert from "node:assert/strict";

import {
  buildMonthOptions,
  buildMonthlySeries,
  calculateTargetPerformance,
  resolveDisplayedMonth,
  validateMonthlyTargets,
} from "../solar-production-card.js";

test("builds a full leap-year February with cumulative totals", () => {
  const rows = Array.from({ length: 29 }, (_, index) => ({
    start: Date.parse("2024-02-01T00:00:00Z") + index * 86400000,
    change: index === 0 ? 2 : 1,
  }));

  const series = buildMonthlySeries(rows, "2024-02", "UTC", 290, new Date("2024-02-29T12:00:00Z"));

  assert.equal(series.length, 29);
  assert.equal(series[0].date, "2024-02-01");
  assert.equal(series[0].cumulative, 2);
  assert.equal(series[28].date, "2024-02-29");
  assert.equal(series[28].cumulative, 30);
  assert.equal(series[28].targetPace, 290);
});

test("keeps month boundaries and does not invent cumulative production across missing statistics", () => {
  const rows = [
    { start: Date.parse("2026-11-30T00:00:00Z"), change: 3 },
    { start: Date.parse("2026-12-01T00:00:00Z"), change: 4 },
    { start: Date.parse("2026-12-03T00:00:00Z"), change: 2 },
  ];

  const series = buildMonthlySeries(rows, "2026-12", "UTC");

  assert.equal(series.length, 31);
  assert.deepEqual(series.slice(0, 3), [
    { date: "2026-12-01", production: 4, cumulative: 4, dailyNeeded: null, targetPace: null },
    { date: "2026-12-02", production: null, cumulative: null, dailyNeeded: null, targetPace: null },
    { date: "2026-12-03", production: 2, cumulative: null, dailyNeeded: null, targetPace: null },
  ]);
  assert.equal(series.at(-1).date, "2026-12-31");
});

test("lists the current month and previous months across a year boundary", () => {
  const options = buildMonthOptions(new Date("2027-01-15T12:00:00Z"), "UTC", 3);

  assert.deepEqual(options, ["2027-01", "2026-12", "2026-11"]);
});

test("uses the current month unless the month picker is enabled", () => {
  assert.equal(resolveDisplayedMonth("2026-12", "2026-11", false), "2026-12");
  assert.equal(resolveDisplayedMonth("2026-12", "2026-11", true), "2026-11");
  assert.equal(resolveDisplayedMonth("2026-12", undefined, true), "2026-12");
});

test("assigns statistics to days using Home Assistant's time zone", () => {
  const rows = [
    { start: Date.parse("2026-12-01T00:00:00Z"), change: 3 },
    { start: Date.parse("2026-12-01T08:00:00Z"), change: 6 },
  ];

  const series = buildMonthlySeries(rows, "2026-12", "America/Los_Angeles");

  assert.equal(series[0].production, 6);
  assert.equal(series[0].cumulative, 6);
});

test("shows a fixed daily target and a cumulative target pace for the selected month", () => {
  const rows = [
    { start: Date.parse("2026-02-01T00:00:00Z"), change: 5 },
    { start: Date.parse("2026-02-02T00:00:00Z"), change: 10 },
  ];

  const series = buildMonthlySeries(
    rows,
    "2026-02",
    "UTC",
    290,
    new Date("2026-02-02T12:00:00Z"),
  );

  assert.equal(series[0].dailyNeeded, 290 / 28);
  assert.equal(series[0].targetPace, 290 / 28);
  assert.equal(series[1].cumulative, 15);
  assert.equal(series[1].dailyNeeded, 290 / 28);
  assert.equal(series[2].production, null);
  assert.equal(series[2].dailyNeeded, 290 / 28);
  assert.equal(series[27].dailyNeeded, 290 / 28);
  assert.equal(series[27].targetPace, 290);
});

test("keeps the daily target line fixed even after actual production exceeds the target", () => {
  const series = buildMonthlySeries(
    [{ start: Date.parse("2026-04-01T00:00:00Z"), change: 200 }],
    "2026-04",
    "UTC",
    100,
    new Date("2026-04-01T12:00:00Z"),
  );

  assert.equal(series[0].dailyNeeded, 100 / 30);
  assert.equal(series[1].dailyNeeded, 100 / 30);
  assert.equal(series[29].dailyNeeded, 100 / 30);
});

test("validates a full set of non-negative monthly targets", () => {
  const targets = Object.fromEntries(
    Array.from({ length: 12 }, (_, index) => [String(index + 1).padStart(2, "0"), 100]),
  );

  assert.deepEqual(validateMonthlyTargets(targets), targets);
  assert.throws(() => validateMonthlyTargets({ "01": 100 }), /month keys "01" through "12"/);
  assert.throws(
    () => validateMonthlyTargets({ ...targets, "02": -1 }),
    /month keys "01" through "12"/,
  );
});

test("compares the current month with today's target pace", () => {
  const performance = calculateTargetPerformance(
    [{ date: "2026-12-08", cumulative: 105, targetPace: 100 }],
    "2026-12",
    "2026-12-08",
    310,
  );

  assert.deepEqual(performance, {
    difference: 5,
    percent: 5,
    isCurrentMonth: true,
  });
});

test("compares a completed month with its full target and requires complete statistics", () => {
  const series = [
    { date: "2026-11-30", cumulative: 90 },
  ];
  assert.deepEqual(
    calculateTargetPerformance(series, "2026-11", "2026-12-08", 100),
    { difference: -10, percent: -10, isCurrentMonth: false },
  );
  assert.equal(
    calculateTargetPerformance(
      [{ date: "2026-11-30", cumulative: null }],
      "2026-11",
      "2026-12-08",
      100,
    ),
    null,
  );
});
