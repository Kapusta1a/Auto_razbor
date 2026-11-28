import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_PATH = path.join(ROOT, "data", "catalog.seed.json");
const API = "https://vpic.nhtsa.dot.gov/api/vehicles";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const SAMPLE_YEARS = [1996, 2010, 2020, new Date().getFullYear()];

export function isPassengerVehicleType(value) {
  const type = String(value || "").toLowerCase();
  return type.includes("passenger car") || type.includes("multipurpose passenger vehicle");
}

function normalize(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]/g, "");
}
function slug(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

async function fetchJson(url) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { accept: "application/json", "user-agent": "AUTO_RAZBOR-catalog-sync/1.0" },
        signal: AbortSignal.timeout(25000)
      });
      if (response.status === 429 || response.status >= 500) {
        throw new Error(`NHTSA HTTP ${response.status}`);
      }
      if (!response.ok) throw new Error(`NHTSA HTTP ${response.status}`);
      const payload = await response.json();
      if (!payload || !Array.isArray(payload.Results)) throw new Error("NHTSA вернул неожиданный формат");
      return payload;
    } catch (error) {
      lastError = error;
      if (attempt < 3) await sleep(1000 * (2 ** attempt));
    }
  }
  throw lastError;
}

export function mergeNhtsaModels(catalog, makes, modelRowsByMakeId, retrievedAt = new Date().toISOString()) {
  const makeIndex = new Map();
  for (const make of makes) {
    const key = normalize(make.Make_Name);
    if (key && !makeIndex.has(key)) makeIndex.set(key, make);
  }
  let added = 0;
  let matchedBrands = 0;
  const usedIds = new Set();
  for (const existingBrand of catalog.brands || []) {
    if (existingBrand.id) usedIds.add(existingBrand.id);
    for (const existingModel of existingBrand.models || []) {
      if (existingModel.id) usedIds.add(existingModel.id);
      for (const generation of existingModel.generations || []) if (generation.id) usedIds.add(generation.id);
    }
  }
  const report = [];

  for (const brand of catalog.brands || []) {
    const sourceMake = makeIndex.get(normalize(brand.name));
    if (!sourceMake) continue;
    matchedBrands++;
    const rows = modelRowsByMakeId.get(String(sourceMake.Make_ID)) || [];
    const known = new Set((brand.models || []).map(model => normalize(model.name)));
    const brandAdded = [];

    for (const row of rows) {
      const name = String(row.Model_Name || "").trim();
      const key = normalize(name);
      if (!name || !key || known.has(key)) continue;
      let id = slug(brand.id + "-" + name);
      if (!id) continue;
      const base = id;
      if (usedIds.has(id)) id = base + "-model";
      let suffix = 2;
      const uniqueBase = id;
      while (usedIds.has(id)) id = uniqueBase + "-" + suffix++;
      usedIds.add(id);
      const model = {
        id,
        name,
        generations: [],
        researchStatus: "needs-verification",
        dataSource: {
          provider: "NHTSA vPIC",
          sourceId: row.Model_ID ?? null,
          sourceMakeId: sourceMake.Make_ID ?? null,
          sourceMakeName: sourceMake.Make_Name || brand.name,
          sourceUrl: "https://vpic.nhtsa.dot.gov/api/",
          retrievedAt,
          marketScope: "USA-focused; verify other markets independently"
        }
      };
      brand.models.push(model);
      known.add(key);
      brandAdded.push(name);
      added++;
    }
    if (brandAdded.length) report.push({ brand: brand.name, added: brandAdded });
  }
  return { added, matchedBrands, report };
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const catalog = JSON.parse(await fs.readFile(CATALOG_PATH, "utf8"));
  const makesPayload = await fetchJson(`${API}/GetAllMakes?format=json`);
  const makeIndex = new Map();
  for (const make of makesPayload.Results) {
    const key = normalize(make.Make_Name);
    if (key && !makeIndex.has(key)) makeIndex.set(key, make);
  }

  const modelRowsByMakeId = new Map();
  const matched = (catalog.brands || [])
    .map(brand => ({ brand, make: makeIndex.get(normalize(brand.name)) }))
    .filter(item => item.make);

  let requestCount = 1;
  for (const { make } of matched) {
    const makeId = String(make.Make_ID);
    const typePayload = await fetchJson(`${API}/GetVehicleTypesForMakeId/${encodeURIComponent(makeId)}?format=json`);
    requestCount++;
    const supportedTypes = (typePayload.Results || [])
      .map(item => item.VehicleTypeName || item.VehicleType || "")
      .filter(isPassengerVehicleType);
    const vehicleTypeQueries = [];
    if (supportedTypes.some(type => String(type).toLowerCase().includes("passenger car"))) vehicleTypeQueries.push("car");
    if (supportedTypes.some(type => String(type).toLowerCase().includes("multipurpose passenger vehicle"))) vehicleTypeQueries.push("multipurpose passenger vehicle");
    if (!vehicleTypeQueries.length) {
      modelRowsByMakeId.set(makeId, []);
      await sleep(350);
      continue;
    }

    const uniqueRows = new Map();
    for (const year of [...new Set(SAMPLE_YEARS)]) {
      for (const vehicleType of vehicleTypeQueries) {
        const payload = await fetchJson(`${API}/GetModelsForMakeIdYear/makeId/${encodeURIComponent(makeId)}/modelyear/${year}/vehicletype/${encodeURIComponent(vehicleType)}?format=json`);
        for (const row of payload.Results || []) {
          const key = normalize(row.Model_Name);
          if (key && !uniqueRows.has(key)) uniqueRows.set(key, row);
        }
        requestCount++;
        await sleep(350);
      }
    }
    modelRowsByMakeId.set(makeId, [...uniqueRows.values()]);
    requestCount++;
    await sleep(250);
  }

  const result = mergeNhtsaModels(catalog, makesPayload.Results, modelRowsByMakeId);
  console.log(JSON.stringify({
    source: "NHTSA vPIC",
    matchedBrands: result.matchedBrands,
    nhtsaRequests: requestCount,
    addedModels: result.added,
    dryRun,
    report: result.report
  }, null, 2));

  if (result.added && !dryRun) {
    await fs.writeFile(CATALOG_PATH, JSON.stringify(catalog, null, 2) + "\n", "utf8");
    console.log("Каталог обновлён. Новые модели помечены needs-verification; поколения и характеристики не выдумывались.");
  } else if (!result.added) {
    console.log("Новых моделей для добавления нет.");
  } else {
    console.log("Dry run: файл каталога не изменён.");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error("NHTSA catalog sync failed:", error.message);
    process.exitCode = 1;
  });
}
