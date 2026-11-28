import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_PATH = path.join(ROOT, "data", "catalog.seed.json");
const RAW = "https://raw.githubusercontent.com/vehiclesdb/vehiclesdb/";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function normalize(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function toSlug(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

const COUNTRY_NAMES = {
  ar: "Argentina", au: "Australia", at: "Austria", be: "Belgium", br: "Brazil",
  ca: "Canada", ch: "Switzerland", cn: "China", cz: "Czech Republic", de: "Germany",
  es: "Spain", fi: "Finland", fr: "France", gb: "United Kingdom", hr: "Croatia",
  hu: "Hungary", id: "Indonesia", ie: "Ireland", il: "Israel", in: "India",
  it: "Italy", jp: "Japan", kr: "South Korea", lu: "Luxembourg", mx: "Mexico",
  my: "Malaysia", nl: "Netherlands", no: "Norway", nz: "New Zealand", pl: "Poland",
  pt: "Portugal", ro: "Romania", ru: "Russia", se: "Sweden", si: "Slovenia",
  sk: "Slovakia", th: "Thailand", tr: "Türkiye", ua: "Ukraine", us: "United States",
  za: "South Africa", tw: "Taiwan"
};

function uniqueId(base, used, suffix) {
  let candidate = toSlug(base) || suffix;
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  const withSuffix = candidate + "-" + suffix;
  candidate = withSuffix;
  let index = 2;
  while (used.has(candidate)) candidate = withSuffix + "-" + index++;
  used.add(candidate);
  return candidate;
}

function allIds(catalog) {
  const ids = new Set();
  for (const brand of catalog.brands || []) {
    if (brand.id) ids.add(brand.id);
    for (const model of brand.models || []) {
      if (model.id) ids.add(model.id);
      for (const generation of model.generations || []) if (generation.id) ids.add(generation.id);
    }
  }
  return ids;
}

function sourceMetadata(make, model, version, retrievedAt) {
  const availability = Array.isArray(model.availability) ? model.availability : [];
  return {
    provider: "VehiclesDB",
    datasetVersion: version,
    license: "CC BY 4.0",
    sourceUrl: "https://github.com/vehiclesdb/vehiclesdb",
    sourceModelId: model.id || null,
    sourceMakeId: make.id || null,
    sourceMakeName: make.name || null,
    availableMarkets: [...new Set(availability.map(item => String(item.country || "").toLowerCase()).filter(Boolean))].sort(),
    marketEvidence: availability.map(item => ({
      country: item.country,
      evidence: item.evidence,
      source: item.source,
      lastObserved: item.last_observed || undefined
    })),
    regions: Array.isArray(model.regions) ? model.regions : [],
    bodyTypes: Array.isArray(model.body_types) ? model.body_types : [],
    lifecycle: model.lifecycle || null,
    retrievedAt
  };
}

export function mergeVehiclesDbCatalog(catalog, makes, models, version = "unknown", retrievedAt = new Date().toISOString()) {
  if (!catalog || !Array.isArray(catalog.brands) || !Array.isArray(makes) || !Array.isArray(models)) {
    throw new Error("VehiclesDB: invalid catalog, makes or models input");
  }
  const modelsByMake = new Map();
  for (const model of models) {
    if (model.kind && model.kind !== "car") continue;
    const makeId = String(model.make_id || "");
    if (!makeId || !String(model.name || "").trim()) continue;
    if (!modelsByMake.has(makeId)) modelsByMake.set(makeId, []);
    modelsByMake.get(makeId).push(model);
  }

  const used = allIds(catalog);
  const brandIndex = new Map();
  for (const brand of catalog.brands) {
    for (const name of [brand.name, ...(Array.isArray(brand.aliases) ? brand.aliases : [])]) {
      const key = normalize(name);
      if (key && !brandIndex.has(key)) brandIndex.set(key, brand);
    }
  }

  let addedBrands = 0;
  let addedModels = 0;
  let linkedModels = 0;
  let skippedModels = 0;
  const report = [];

  for (const make of makes) {
    const makeModels = modelsByMake.get(String(make.id || ""));
    if (!makeModels || !makeModels.length) continue;
    const key = normalize(make.name || make.slug);
    let brand = brandIndex.get(key) || brandIndex.get(normalize(make.slug));
    if (!brand) {
      const brandId = uniqueId(make.slug || make.name, used, "make");
      const originCode = String(make.country || "").toLowerCase();
      brand = {
        id: brandId,
        name: String(make.name || make.slug).trim(),
        country: COUNTRY_NAMES[originCode] || (originCode ? originCode.toUpperCase() : "Не указана"),
        models: [],
        externalSources: {
          vehiclesDb: {
            provider: "VehiclesDB",
            datasetVersion: version,
            sourceMakeId: make.id || null,
            countryOfOriginCode: originCode || null,
            countryTier: make.country_tier || null,
            evidencedMarkets: Array.isArray(make.countries) ? make.countries : [],
            sourceUrl: "https://github.com/vehiclesdb/vehiclesdb"
          }
        }
      };
      catalog.brands.push(brand);
      brandIndex.set(key, brand);
      addedBrands++;
    } else {
      brand.externalSources = brand.externalSources || {};
      const brandMetadata = {
        provider: "VehiclesDB",
        datasetVersion: version,
        sourceMakeId: make.id || null,
        countryOfOriginCode: String(make.country || "").toLowerCase() || null,
        countryTier: make.country_tier || null,
        evidencedMarkets: Array.isArray(make.countries) ? make.countries : [],
        sourceUrl: "https://github.com/vehiclesdb/vehiclesdb"
      };
      if (JSON.stringify(brand.externalSources.vehiclesDb || null) !== JSON.stringify(brandMetadata)) {
        brand.externalSources.vehiclesDb = brandMetadata;
      }
    }

    const known = new Map();
    for (const existing of brand.models || []) {
      for (const name of [existing.name, ...(Array.isArray(existing.aliases) ? existing.aliases : [])]) {
        const modelKey = normalize(name);
        if (modelKey && !known.has(modelKey)) known.set(modelKey, existing);
      }
    }

    const brandAdded = [];
    for (const sourceModel of makeModels) {
      const modelKey = normalize(sourceModel.name);
      if (!modelKey) {
        skippedModels++;
        continue;
      }
      const existing = known.get(modelKey);
      const previousMetadata = existing && existing.externalSources && existing.externalSources.vehiclesDb;
      const stableRetrievedAt = previousMetadata && previousMetadata.datasetVersion === version
        ? (previousMetadata.retrievedAt || retrievedAt)
        : retrievedAt;
      const metadata = sourceMetadata(make, sourceModel, version, stableRetrievedAt);
      if (existing) {
        existing.externalSources = existing.externalSources || {};
        if (JSON.stringify(previousMetadata || null) !== JSON.stringify(metadata)) {
          existing.externalSources.vehiclesDb = metadata;
          linkedModels++;
        }
        continue;
      }

      const modelId = uniqueId(brand.id + "-" + (sourceModel.slug || sourceModel.name), used, "model");
      const entry = {
        id: modelId,
        name: String(sourceModel.name).trim(),
        generations: [],
        researchStatus: "needs-verification",
        externalSources: { vehiclesDb: metadata }
      };
      brand.models = brand.models || [];
      brand.models.push(entry);
      known.set(modelKey, entry);
      brandAdded.push(entry.name);
      addedModels++;
    }
    if (brandAdded.length) report.push({ brand: brand.name, added: brandAdded.length, examples: brandAdded.slice(0, 8) });
  }

  catalog.externalDataSources = catalog.externalDataSources || {};
  const previousCatalogSource = catalog.externalDataSources.vehiclesDb;
  const catalogRetrievedAt = previousCatalogSource && previousCatalogSource.datasetVersion === version
    ? (previousCatalogSource.retrievedAt || retrievedAt)
    : retrievedAt;
  catalog.externalDataSources.vehiclesDb = {
    provider: "VehiclesDB",
    datasetVersion: version,
    license: "CC BY 4.0",
    attribution: "Vehicle data by VehiclesDB",
    attributionUrl: "https://vehiclesdb.com",
    upstreamNoticesUrl: "https://github.com/vehiclesdb/vehiclesdb/blob/main/ATTRIBUTION.md",
    repository: "https://github.com/vehiclesdb/vehiclesdb",
    retrievedAt: catalogRetrievedAt
  };

  return {
    addedBrands,
    addedModels,
    linkedModels,
    skippedModels,
    totalBrands: catalog.brands.length,
    totalModels: catalog.brands.reduce((sum, brand) => sum + (brand.models || []).length, 0),
    report
  };
}

async function fetchText(url) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { accept: "application/json,text/plain", "user-agent": "AUTO_RAZBOR-catalog-sync/1.0" },
        signal: AbortSignal.timeout(60000)
      });
      if (response.status === 429 || response.status >= 500) throw new Error("HTTP " + response.status);
      if (!response.ok) throw new Error("HTTP " + response.status + " for " + url);
      const text = await response.text();
      if (text.length > 50000000) throw new Error("VehiclesDB source file is unexpectedly large");
      return text;
    } catch (error) {
      lastError = error;
      if (attempt < 3) await sleep(1000 * (2 ** attempt));
    }
  }
  throw lastError;
}

async function fetchJson(url) {
  const text = await fetchText(url);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("VehiclesDB returned invalid JSON: " + url);
  }
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const catalog = JSON.parse(await fs.readFile(CATALOG_PATH, "utf8"));
  const manifest = await fetchJson(RAW + "main/manifest.json");
  const version = String(manifest.version || "");
  if (!/^202\d\.\d{1,2}\.\d+$/.test(version) || manifest.license !== "CC-BY-4.0" ||
      !manifest.kinds || !manifest.kinds.car || manifest.schema_version !== 3) {
    throw new Error("VehiclesDB manifest failed version/schema/license checks");
  }

  const ref = "v" + version;
  const base = RAW + ref + "/";
  const [makes, models] = await Promise.all([
    fetchJson(base + "catalog/car/makes.json"),
    fetchJson(base + "catalog/car/models.json")
  ]);
  if (!Array.isArray(makes) || !Array.isArray(models)) throw new Error("VehiclesDB car files are not arrays");
  if (makes.length < 50 || makes.length > 1000 || models.length < 1000 || models.length > 20000) {
    throw new Error("VehiclesDB car dataset counts are outside safety bounds; refusing to alter catalog");
  }
  const result = mergeVehiclesDbCatalog(catalog, makes, models, version);
  console.log(JSON.stringify({
    source: "VehiclesDB",
    version,
    license: manifest.license,
    sourceMakes: makes.length,
    sourceCarModels: models.length,
    ...result,
    dryRun
  }, null, 2));

  if (!dryRun && (result.addedBrands || result.addedModels || result.linkedModels)) {
    await fs.writeFile(CATALOG_PATH, JSON.stringify(catalog, null, 2) + "\n", "utf8");
    console.log("AUTO_RAZBOR catalog updated. New models are navigation placeholders marked needs-verification; no generations or technical specs were invented.");
  } else if (dryRun) {
    console.log("Dry run: catalog file was not changed.");
  } else {
    console.log("VehiclesDB data is already linked; no catalog changes.");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error("VehiclesDB catalog sync failed:", error.message);
    process.exitCode = 1;
  });
}
