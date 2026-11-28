import assert from "node:assert/strict";
import { mergeVehiclesDbCatalog } from "./sync-vehiclesdb-catalog.mjs";

const catalog = {
  schemaVersion: 2,
  brands: [{
    id: "toyota",
    name: "Toyota",
    country: "Japan",
    models: [{
      id: "toyota-camry",
      name: "Camry",
      generations: [{ id: "toyota-camry-xv80", code: "XV80", years: "2023–", markets: ["Global"] }],
      specifications: [{ variant: "2.5 Hybrid", power: "225 hp" }]
    }]
  }]
};
const makes = [
  { id: "toyota", slug: "toyota", name: "Toyota", country: "jp", country_tier: "manufacturer", countries: ["au", "us"] },
  { id: "skoda", slug: "skoda", name: "Škoda", country: "cz", countries: ["de", "es"] },
  { id: "new-make", slug: "new-make", name: "New Make", countries: ["gb"] }
];
const models = [
  { id: "toyota/camry", make_id: "toyota", slug: "camry", name: "Camry", kind: "car", availability: [{ country: "us", evidence: "registration", source: "us_fueleconomy" }], regions: ["na"], body_types: ["sedan"] },
  { id: "toyota/corolla", make_id: "toyota", slug: "corolla", name: "Corolla", kind: "car", availability: [{ country: "au", evidence: "registration", source: "au_bitre" }], regions: ["oc"], body_types: ["sedan", "hatchback"] },
  { id: "skoda/octavia", make_id: "skoda", slug: "octavia", name: "Octavia", kind: "car", availability: [{ country: "de", evidence: "registration", source: "de_kba" }], regions: ["eu"], body_types: ["wagon"] },
  { id: "new-make/van", make_id: "new-make", slug: "van", name: "Van", kind: "van" }
];

const result = mergeVehiclesDbCatalog(catalog, makes, models, "2026.11.15", "2026-11-28T00:00:00.000Z");
assert.equal(result.addedBrands, 1, "new make with passenger car model should be added");
assert.equal(result.addedModels, 2, "new models should be added without overwriting existing models");
assert.equal(result.linkedModels, 1, "existing Camry should be linked to source metadata");
assert.equal(catalog.brands.length, 2);
assert.equal(catalog.brands[0].models.length, 2);
assert.equal(catalog.brands[0].models[0].generations[0].code, "XV80");
assert.equal(catalog.brands[0].models[0].specifications[0].power, "225 hp");
assert.equal(catalog.brands[0].models[1].researchStatus, "needs-verification");
assert.deepEqual(catalog.brands[0].models[1].externalSources.vehiclesDb.availableMarkets, ["au"]);
assert.equal(catalog.brands[1].country, "Czech Republic");
assert.equal(catalog.brands[1].models[0].name, "Octavia");
assert.equal(catalog.externalDataSources.vehiclesDb.datasetVersion, "2026.11.15");
console.log("VehiclesDB importer tests passed.");
