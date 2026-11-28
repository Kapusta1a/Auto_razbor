import assert from "node:assert/strict";
import { mergeNhtsaModels, isPassengerVehicleType } from "./sync-nhtsa-models.mjs";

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

assert.equal(isPassengerVehicleType("Passenger Car"), true);
assert.equal(isPassengerVehicleType("Multipurpose Passenger Vehicle (MPV)"), true);
assert.equal(isPassengerVehicleType("Incomplete Vehicle"), false);
assert.equal(isPassengerVehicleType("Low Speed Vehicle"), false);

const collisionCatalog = {
  brands: [{
    id: "jeep",
    name: "Jeep",
    models: [{
      id: "jeep-wrangler",
      name: "Wrangler",
      generations: [{ id: "jeep-wrangler-jk", code: "JK", years: "2007–2018", markets: ["USA"] }]
    }]
  }]
};
const collisionResult = mergeNhtsaModels(
  collisionCatalog,
  [{ Make_ID: 476, Make_Name: "Jeep" }],
  new Map([["476", [{ Model_ID: 88, Model_Name: "Wrangler JK" }]]]),
  "2026-11-28T00:00:00.000Z"
);
assert.equal(collisionResult.added, 1);
assert.equal(collisionCatalog.brands[0].models[1].id, "jeep-wrangler-jk-model");
console.log("NHTSA vehicle-type filtering and global ID collision tests passed.");
