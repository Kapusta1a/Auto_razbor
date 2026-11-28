import assert from "node:assert/strict";
import { mergeNhtsaModels } from "./sync-nhtsa-models.mjs";

const catalog = {
  brands: [{
    id: "toyota",
    name: "Toyota",
    models: [{ id: "toyota-camry", name: "Camry", generations: [] }]
  }]
};
const makes = [{ Make_ID: 448, Make_Name: "Toyota" }];
const rows = new Map([["448", [
  { Model_ID: 1, Model_Name: "Camry" },
  { Model_ID: 2, Model_Name: "Corolla" },
  { Model_ID: 3, Model_Name: "RAV4" }
]]]);
const result = mergeNhtsaModels(catalog, makes, rows, "2026-11-28T00:00:00.000Z");
assert.equal(result.matchedBrands, 1);
assert.equal(result.added, 2);
assert.deepEqual(catalog.brands[0].models.map(model => model.name), ["Camry", "Corolla", "RAV4"]);
assert.equal(catalog.brands[0].models[1].researchStatus, "needs-verification");
assert.equal(catalog.brands[0].models[1].generations.length, 0);
assert.equal(catalog.brands[0].models[1].dataSource.provider, "NHTSA vPIC");
console.log("NHTSA importer tests passed.");
