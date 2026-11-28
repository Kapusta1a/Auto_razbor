import assert from "node:assert/strict";
import { normalizeNhtsaVinResult } from "../lib/nhtsa-specs.mjs";

const result = normalizeNhtsaVinResult({
  ErrorCode: "0",
  Make: "HONDA",
  Model: "CIVIC",
  ModelYear: "2020",
  Trim: "EX",
  EngineModel: "L15B7",
  EngineCylinders: "4",
  DisplacementL: "1.5",
  EngineHP: "174",
  EngineKW: "129.7",
  FuelTypePrimary: "Gasoline",
  TransmissionStyle: "CVT",
  TransmissionSpeeds: "1",
  DriveType: "FWD",
  BodyClass: "Sedan"
}, "19XFC1F3XLE000000", 2020);
assert.equal(result.status, "decoded");
assert.equal(result.candidate.make, "HONDA");
assert.equal(result.candidate.powerHp, 174);
assert.equal(result.candidate.displacementL, 1.5);
assert.equal(result.candidate.transmission, "CVT");
assert.equal(result.candidate.vin, "19XFC1F3XLE000000");
assert.equal(result.candidate.curbWeightKg, undefined);

const warning = normalizeNhtsaVinResult({
  ErrorCode: "1",
  ErrorText: "Partial VIN decode",
  Make: "HONDA",
  Model: "CIVIC",
  ModelYear: "2020"
}, "19XFC1F3XLE000000", 2020);
assert.equal(warning.status, "needs-review");
assert.equal(warning.warnings.length, 1);
assert.equal(warning.candidate.make, "HONDA");
console.log("NHTSA VIN specification tests passed.");
