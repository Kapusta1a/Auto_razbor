import test from "node:test";
import assert from "node:assert/strict";
import { mergeOpenVehicleData } from "./sync-open-vehicle-data.mjs";

test("imports models, generations and engine variants without duplicates", () => {
  const catalog = { brands: [{ id: "bmw", name: "BMW", country: "Germany", models: [
    { id: "bmw-3-series", name: "3 Series", generations: [
      { id: "bmw-3-e30", code: "E30", years: "1982–1994", markets: ["Global"], specifications: [] }
    ] }
  ] }] };
  const source = [{ name: "BMW", models: [
    { name: "3 Series", generations: [
      { name: "3 Series Sedan (1982)", yearStart: 1982, yearEnd: 1994, engines: [
        { label: "320i 5MT (125 HP)", fuelType: "Gasoline", displacementCc: 1990, powerHp: 125, torqueNm: 170 }
      ] },
      { name: "3 Series Sedan (2024)", yearStart: 2024, yearEnd: null, engines: [
        { label: "320i 8AT (184 HP)", fuelType: "Gasoline", displacementCc: 1998, powerHp: 184, torqueNm: 300 }
      ] }
    ] },
    { name: "New Model", generations: [
      { name: "New Model (2025)", yearStart: 2025, yearEnd: null, engines: [] }
    ] }
  ] }];
  const first = mergeOpenVehicleData(catalog, source, "bmw", "2026-12-07T00:00:00.000Z", 40);
  assert.equal(first.addedModels, 1);
  assert.equal(first.addedGenerations, 2);
  assert.equal(first.addedEngineVariants, 2);
  const three = catalog.brands[0].models.find(m => m.name === "3 Series");
  assert.equal(three.generations.length, 2);
  assert.equal(three.generations.find(g => g.code === "E30").specifications.length, 1);
  assert.equal(three.generations.find(g => g.years === "2024").specifications.length, 1);
  assert.equal(three.generations.find(g => g.code === "E30").specifications[0].dataLicense, "ODbL-1.0");

  const second = mergeOpenVehicleData(catalog, source, "bmw", "2026-12-07T00:00:00.000Z", 40);
  assert.equal(second.addedModels, 0);
  assert.equal(second.addedGenerations, 0);
  assert.equal(second.addedEngineVariants, 0);
});
