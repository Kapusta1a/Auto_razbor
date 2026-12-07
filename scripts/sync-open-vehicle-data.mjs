import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_PATH = path.join(ROOT, "data", "catalog.seed.json");
const SOURCE_ROOT = "https://raw.githubusercontent.com/gor3a/vehicle-makes-models/main/data/json";
const SOURCE_REPO = "https://github.com/gor3a/vehicle-makes-models";
const MAX_NEW_GENERATIONS = Number(process.env.MAX_NEW_GENERATIONS || 40);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function normalize(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]/g, "");
}
function slug(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
function yearsLabel(start, end) {
  if (!start && !end) return "Годы не указаны";
  if (start && end && start !== end) return `${start}–${end}`;
  return String(start || end);
}
function generationId(modelId, generation) {
  const year = generation.yearStart || generation.yearEnd || "";
  return slug(`${modelId}-${generation.name || "generation"}-${year}`);
}
function mapEngine(engine, sourceGeneration) {
  return {
    market: "Глобальная выборка; рынок конкретной версии требует проверки",
    variant: engine.label || "Модификация двигателя",
    engine: [engine.fuelType, engine.displacementCc ? `${engine.displacementCc} см³` : null,
      engine.cylinders ? `${engine.cylinders} цилиндра` : null].filter(Boolean).join(", ") || "Не указано в источнике",
    displacement: engine.displacementCc ? `${engine.displacementCc} см³` : undefined,
    fuel: engine.fuelType || undefined,
    power: engine.powerHp != null ? `${engine.powerHp} л.с.` : undefined,
    torque: engine.torqueNm != null ? `${engine.torqueNm} Н·м` : undefined,
    transmission: engine.transmission || undefined,
    drivetrain: engine.drivetrain || undefined,
    acceleration: engine.zeroToHundredKmhS != null ? `${engine.zeroToHundredKmhS} с (0–100 км/ч)` : undefined,
    topSpeed: engine.topSpeedKmh != null ? `${engine.topSpeedKmh} км/ч` : undefined,
    fuelConsumptionCombined: engine.fuelEconomyCombinedL100 != null ? `${engine.fuelEconomyCombinedL100} л/100 км` : undefined,
    length: engine.lengthMm != null ? `${engine.lengthMm} мм` : undefined,
    width: engine.widthMm != null ? `${engine.widthMm} мм` : undefined,
    height: engine.heightMm != null ? `${engine.heightMm} мм` : undefined,
    wheelbase: engine.wheelbaseMm != null ? `${engine.wheelbaseMm} мм` : undefined,
    curbWeight: engine.curbWeightKg != null ? `${engine.curbWeightKg} кг` : undefined,
    fuelTank: engine.specs?.["ENGINE SPECS / Fuel capacity"] || undefined,
    bootVolume: engine.specs?.["DIMENSIONS / Cargo Volume"] || undefined,
    groundClearance: engine.specs?.["DIMENSIONS / Ground Clearance"] || undefined,
    seats: engine.specs?.["MISCELLANEOUS / Seats"] || engine.specs?.["BODY SPECS / Seats"] || undefined,
    doors: engine.specs?.["MISCELLANEOUS / Doors"] || engine.specs?.["BODY SPECS / Doors"] || undefined,
    fuelConsumptionCity: engine.specs?.["FUEL ECONOMY (NEDC) / City"] || engine.specs?.["FUEL ECONOMY (EPA) / City"] || undefined,
    fuelConsumptionHighway: engine.specs?.["FUEL ECONOMY (NEDC) / Highway"] || engine.specs?.["FUEL ECONOMY (EPA) / Highway"] || undefined,
    source: `${SOURCE_REPO}/blob/main/data/json/${sourceGeneration.__file}`,
    sourceLabel: "vehicle-makes-models — ODbL 1.0; исходные данные autoevolution.com",
    dataLicense: "ODbL-1.0",
    rawSpecs: engine.specs || {}
  };
}
async function fetchMakeFile(fileName) {
  const response = await fetch(`${SOURCE_ROOT}/${encodeURIComponent(fileName)}.json`, {
    headers: { accept: "application/json", "user-agent": "AUTO_RAZBOR-catalog-sync/1.0" },
    signal: AbortSignal.timeout(30000)
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Dataset HTTP ${response.status} for ${fileName}`);
  return response.json();
}
function uniqueId(base, used) {
  let id = base || "vehicle";
  let suffix = 2;
  while (used.has(id)) id = `${base}-${suffix++}`;
  used.add(id);
  return id;
}
export function mergeOpenVehicleData(catalog, sourceMakes, fileName, retrievedAt = new Date().toISOString(), maxNew = MAX_NEW_GENERATIONS) {
  let addedModels = 0, addedGenerations = 0, addedEngineVariants = 0;
  let enrichedEngineVariants = 0, filledSpecificationFields = 0;
  const used = new Set();
  for (const brand of catalog.brands || []) {
    used.add(brand.id);
    for (const model of brand.models || []) {
      used.add(model.id);
      for (const gen of model.generations || []) used.add(gen.id);
    }
  }
  const makeByName = new Map((sourceMakes || []).map(make => [normalize(make.name), make]));
  const report = [];
  for (const brand of catalog.brands || []) {
    const sourceMake = makeByName.get(normalize(brand.name));
    if (!sourceMake) continue;
    const modelsByName = new Map((brand.models || []).map(model => [normalize(model.name), model]));
    let brandModelsAdded = 0, brandGensAdded = 0, brandEnginesAdded = 0;
    for (const sourceModel of sourceMake.models || []) {
      const modelKey = normalize(sourceModel.name);
      if (!modelKey) continue;
      let model = modelsByName.get(modelKey);
      if (!model) {
        model = { id: uniqueId(slug(`${brand.id}-${sourceModel.name}`), used), name: sourceModel.name, generations: [],
          researchStatus: "partially-sourced",
          dataSource: { provider: "vehicle-makes-models", sourceUrl: SOURCE_REPO, license: "ODbL-1.0", retrievedAt } };
        brand.models.push(model);
        modelsByName.set(modelKey, model);
        addedModels++; brandModelsAdded++;
      }
      const knownGenerations = new Set((model.generations || []).map(g => {
        const start = String(g.years || "").match(/(?:19|20)\d{2}/)?.[0] || "";
        return `${normalize(g.code)}|${start}`;
      }));
      for (const sourceGen of sourceModel.generations || []) {
        const start = sourceGen.yearStart || "";
        const key = `${normalize(sourceGen.name)}|${start}`;
        const yearKey = `|${start}`;
        let generation = (model.generations || []).find(g =>
          knownGenerations.has(`${normalize(g.code)}|${start}`) ||
          (start && String(g.years || "").includes(String(start)))
        );
        if (!generation && addedGenerations < maxNew) {
          generation = {
            id: uniqueId(generationId(model.id, sourceGen), used),
            code: sourceGen.name || `Generation ${start}`,
            years: yearsLabel(sourceGen.yearStart, sourceGen.yearEnd),
            markets: ["Global dataset; verify availability by market"],
            specifications: [],
            images: [],
            researchStatus: "partially-sourced",
            dataSource: { provider: "vehicle-makes-models", sourceUrl: `${SOURCE_REPO}/tree/main/data/json/${fileName}.json`,
              license: "ODbL-1.0", retrievedAt, upstream: "autoevolution.com" }
          };
          model.generations ||= [];
          model.generations.push(generation);
          knownGenerations.add(key);
          addedGenerations++; brandGensAdded++;
        }
        if (!generation) continue;
        const specs = generation.specifications ||= [];
        const existingVariants = new Map(specs.map(spec => [normalize(spec.variant), spec]).filter(([key]) => key));
        for (const engine of sourceGen.engines || []) {
          const variantKey = normalize(engine.label);
          if (!variantKey) continue;
          const mapped = mapEngine(engine, { ...sourceGen, __file: fileName });
          for (const field of Object.keys(mapped)) if (mapped[field] === undefined || mapped[field] === "") delete mapped[field];
          const existingSpec = existingVariants.get(variantKey);
          if (existingSpec) {
            // Fill blank fields only; verified/manual values always take precedence.
            let fieldsAdded = 0;
            for (const [field, value] of Object.entries(mapped)) {
              if (["variant", "source", "sourceLabel", "dataLicense", "rawSpecs"].includes(field)) continue;
              if ((existingSpec[field] == null || existingSpec[field] === "") && value != null && value !== "") {
                existingSpec[field] = value;
                fieldsAdded++;
              }
            }
            if (fieldsAdded) {
              existingSpec.additionalSources ||= [];
              if (!existingSpec.additionalSources.some(item => item.url === mapped.source)) {
                existingSpec.additionalSources.push({ url: mapped.source, label: mapped.sourceLabel, license: mapped.dataLicense });
              }
              existingSpec.rawSpecs = { ...(existingSpec.rawSpecs || {}), ...(mapped.rawSpecs || {}) };
              enrichedEngineVariants++;
              filledSpecificationFields += fieldsAdded;
              brandEnginesAdded++;
            }
            continue;
          }
          specs.push(mapped);
          existingVariants.set(variantKey, mapped);
          addedEngineVariants++; brandEnginesAdded++;
        }
        if (specs.length && generation.researchStatus === "needs-verification") generation.researchStatus = "partially-sourced";
      }
    }
    if (brandModelsAdded || brandGensAdded || brandEnginesAdded) {
      report.push({ brand: brand.name, models: brandModelsAdded, generations: brandGensAdded, engineVariants: brandEnginesAdded });
    }
  }
  return { addedModels, addedGenerations, addedEngineVariants, enrichedEngineVariants, filledSpecificationFields, report };
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const catalog = JSON.parse(await fs.readFile(CATALOG_PATH, "utf8"));
  let totalModels = 0, totalGenerations = 0, totalEngines = 0;
  let enrichedVariants = 0, filledFields = 0, fetched = 0, missing = 0;
  const report = [];
  for (const brand of catalog.brands || []) {
    const fileName = slug(brand.name);
    if (!fileName) continue;
    const payload = await fetchMakeFile(fileName);
    fetched++;
    if (!payload) { missing++; continue; }
    const result = mergeOpenVehicleData(catalog, payload.makes || [], fileName);
    totalModels += result.addedModels;
    totalGenerations += result.addedGenerations;
    totalEngines += result.addedEngineVariants;
    enrichedVariants += result.enrichedEngineVariants;
    filledFields += result.filledSpecificationFields;
    report.push(...result.report);
    await sleep(150);
  }
  console.log(JSON.stringify({ source: "vehicle-makes-models", license: "ODbL-1.0", fetchedMakeFiles: fetched,
    missingMakeFiles: missing, addedModels: totalModels, addedGenerations: totalGenerations,
    addedEngineVariants: totalEngines, enrichedEngineVariants: enrichedVariants,
    filledSpecificationFields: filledFields, dryRun, report }, null, 2));
  if (!dryRun && (totalModels || totalGenerations || totalEngines || enrichedVariants)) {
    await fs.writeFile(CATALOG_PATH, JSON.stringify(catalog, null, 2) + "\n", "utf8");
    console.log("Каталог обновлён; исходные данные и лицензия сохранены в dataSource каждой записи.");
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error("Open vehicle dataset sync failed:", error); process.exitCode = 1; });
}
