import test from "node:test";
import assert from "node:assert/strict";

import { buildDailySeries } from "../solar-production-card.js";

test("builds a rolling window and resets the cumulative line each month", () => {
  const rows = Array.from({ length: 32 }, (_, index) => ({
    start: Date.parse("2026-11-01T00:00:00Z") + index * 86400000,
    change: 0,
  }));
  rows[28].change = 2;
  rows[29].change = 3;
  rows[30].change = 4;
  rows[31].change = 5;

  const series = buildDailySeries(rows, new Date("2026-12-02T12:00:00Z"), 7, "UTC");

  assert.equal(series.length, 7);
  assert.deepEqual(series.slice(-4), [
    { date: "2026-11-29", production: 2, cumulative: 2 },
    { date: "2026-11-30", production: 3, cumulative: 5 },
    { date: "2026-12-01", production: 4, cumulative: 4 },
    { date: "2026-12-02", production: 5, cumulative: 9 },
  ]);
});

test("leaves missing daily statistics empty rather than inventing production", () => {
  const rows = [
    { start: Date.parse("2026-12-01T00:00:00Z"), change: 4 },
    { start: Date.parse("2026-12-03T00:00:00Z"), change: 2 },
  ];

  const series = buildDailySeries(rows, new Date("2026-12-03T12:00:00Z"), 3, "UTC");

  assert.deepEqual(series, [
    { date: "2026-12-01", production: 4, cumulative: 4 },
    { date: "2026-12-02", production: null, cumulative: null },
    { date: "2026-12-03", production: 2, cumulative: null },
  ]);
});

test("uses Home Assistant's time zone to assign statistic days", () => {
  const rows = [
    { start: Date.parse("2026-12-01T00:00:00Z"), change: 3 },
    { start: Date.parse("2026-12-01T08:00:00Z"), change: 6 },
  ];

  const series = buildDailySeries(rows, new Date("2026-12-02T12:00:00Z"), 7, "America/Los_Angeles");

  assert.equal(series.at(-2).date, "2026-12-01");
  assert.equal(series.at(-2).production, 6);
  assert.equal(series.at(-1).date, "2026-12-02");
});
