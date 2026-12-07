import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_PATH = path.join(ROOT, "data", "catalog.seed.json");
const ENRICHMENT_PATH = path.join(ROOT, "data", "catalog.enrichment.json");
const MAX_NEW_IMAGES = Math.max(1, Number(process.env.MAX_NEW_IMAGES || 60));
const MAX_GENERATIONS_PER_RUN = Math.max(1, Number(process.env.MAX_GENERATIONS_PER_RUN || 40));
const IMAGES_PER_GENERATION = Math.max(1, Math.min(12, Number(process.env.IMAGES_PER_GENERATION || 12)));
const IMAGE_RETRY_DAYS = Math.max(1, Number(process.env.IMAGE_RETRY_DAYS || 7));
const USER_AGENT = "AUTO_RAZBOR/1.0 (vehicle catalog image attribution; GitHub Actions)";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function norm(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function plain(value) {
  return String(value || "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
}

function reusableLicense(meta) {
  const license = String(meta?.LicenseShortName?.value || "").trim();
  const url = String(meta?.LicenseUrl?.value || "").trim();
  const allowed = /^cc by(?:-sa)?(?:\s|$)/i.test(license) ||
    /^cc0(?:\s|$)/i.test(license) || /public domain/i.test(license);
  return Boolean(url) && allowed ? { license, licenseUrl: url } : null;
}

function isRelevant(candidate, brand, model, generation) {
  const text = norm([candidate.title, candidate.caption].join(" "));
  const brandName = norm(brand);
  const modelName = norm(model);
  if (!brandName || !modelName || !text.includes(brandName) || !text.includes(modelName)) return false;

  const code = norm(generation.code);
  const years = String(generation.years || "").match(/(?:19|20)\d{2}/g) || [];
  const hasGenerationMarker = (code && text.includes(code)) || years.some(year => text.includes(year));
  // Make/model is mandatory. A generation marker improves confidence, but is not
  // mandatory because many correctly licensed Commons files omit generation codes.
  candidate.matchConfidence = hasGenerationMarker ? "generation-marker" : "make-model";
  return true;
}

async function searchCommons(query) {
  const params = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: query,
    gsrnamespace: "6",
    gsrlimit: "50",
    prop: "imageinfo",
    iiprop: "url|extmetadata",
    iiurlwidth: "1400",
    format: "json",
    origin: "*"
  });
  const response = await fetch("https://commons.wikimedia.org/w/api.php?" + params, {
    headers: { "user-agent": USER_AGENT, accept: "application/json" },
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error("Wikimedia Commons HTTP " + response.status);
  const payload = await response.json();
  return Object.values(payload.query?.pages || []).flatMap(page => {
    const info = page.imageinfo?.[0];
    if (!info || !info.thumburl || /\.svg(?:$|\?)/i.test(info.url || "")) return [];
    const meta = info.extmetadata || {};
    const licenseInfo = reusableLicense(meta);
    if (!licenseInfo) return [];
    const author = plain(meta.Artist?.value || meta.Credit?.value);
    if (!author) return [];
    return [{
      url: info.thumburl,
      sourceUrl: info.descriptionurl,
      author,
      license: licenseInfo.license,
      licenseUrl: licenseInfo.licenseUrl,
      title: page.title.replace(/^File:/, ""),
      caption: plain(meta.ImageDescription?.value) || page.title.replace(/^File:/, ""),
      sourceLabel: "Wikimedia Commons; автор и лицензия указаны в карточке файла"
    }];
  });
}

function imageQueries(brand, model, generation) {
  const identity = [brand, model].filter(Boolean).join(" ");
  const code = String(generation.code || "").trim();
  const years = String(generation.years || "").trim();
  return [...new Set([
    [identity, code, "car"].filter(Boolean).join(" "),
    [identity, years, "car"].filter(Boolean).join(" "),
    [identity, "automobile"].join(" ")
  ])];
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const catalog = JSON.parse(await fs.readFile(CATALOG_PATH, "utf8"));
  let enrichment = { schemaVersion: 1, note: "Проверенные дополнения к поколениям.", generations: [] };
  try { enrichment = JSON.parse(await fs.readFile(ENRICHMENT_PATH, "utf8")); } catch {}
  enrichment.generations ||= [];
  const extraById = new Map(enrichment.generations.map(item => [item.id, item]));
  const jobs = [];
  let incompleteGenerations = 0, deferredByRetry = 0;

  for (const brand of catalog.brands || []) {
    for (const model of brand.models || []) {
      for (const generation of model.generations || []) {
        const extra = extraById.get(generation.id);
        const existing = [...(generation.images || []), ...(extra?.images || [])];
        const uniqueExisting = new Set(existing.map(image => image.sourceUrl || image.url).filter(Boolean));
        if (uniqueExisting.size >= IMAGES_PER_GENERATION) continue;
        incompleteGenerations++;
        const parsedAttempt = extra?.lastImageSearchAt ? Date.parse(extra.lastImageSearchAt) : 0;
        const lastAttempt = Number.isFinite(parsedAttempt) ? parsedAttempt : 0;
        const retryAfter = IMAGE_RETRY_DAYS * 24 * 60 * 60 * 1000;
        if (lastAttempt && Date.now() - lastAttempt < retryAfter) {
          deferredByRetry++;
          continue;
        }
        jobs.push({
          brand: brand.name,
          model: model.name,
          generation,
          extra,
          existingCount: uniqueExisting.size,
          lastAttempt
        });
      }
    }
  }

  // Fill the least-complete generations first, rather than repeatedly visiting
  // the same already well-illustrated records.
  // Process every eligible generation once before retrying unsuccessful searches.
  // Within the same photo count, the oldest/never-attempted generation goes first.
  jobs.sort((a, b) => a.existingCount - b.existingCount || a.lastAttempt - b.lastAttempt);
  let added = 0, checked = 0, failed = 0;
  const report = [];

  for (const job of jobs.slice(0, MAX_GENERATIONS_PER_RUN)) {
    if (added >= MAX_NEW_IMAGES) break;
    const { brand, model, generation } = job;
    const extra = job.extra || { id: generation.id, researchStatus: "partially-sourced" };
    extra.images ||= [];
    const knownUrls = new Set([
      ...(generation.images || []).map(image => image.sourceUrl || image.url),
      ...extra.images.map(image => image.sourceUrl || image.url)
    ].filter(Boolean));
    const selected = [];
    checked++;

    try {
      const candidates = [];
      for (const query of imageQueries(brand, model, generation)) {
        candidates.push(...await searchCommons(query));
        await sleep(350);
        if (candidates.length >= 50) break;
      }

      const relevant = candidates
        .filter(candidate => isRelevant(candidate, brand, model, generation))
        .sort((a, b) => Number(b.matchConfidence === "generation-marker") - Number(a.matchConfidence === "generation-marker"));

      for (const candidate of relevant) {
        if (added >= MAX_NEW_IMAGES) break;
        if (knownUrls.size >= IMAGES_PER_GENERATION) break;
        const key = candidate.sourceUrl || candidate.url;
        if (!key || knownUrls.has(key)) continue;
        knownUrls.add(key);
        const { title, matchConfidence, ...image } = candidate;
        extra.images.push({ ...image, title, matchConfidence });
        selected.push(title);
        added++;
      }

      extra.lastImageSearchAt = new Date().toISOString();
      extra.imageSearchAttempts = (Number(extra.imageSearchAttempts) || 0) + 1;
      extra.imageSearchStatus = selected.length ? "images-found" : "no-match";
      if (selected.length) {
        extra.researchStatus = "partially-sourced";
        report.push({ generationId: generation.id, brand, model, added: selected.length });
      }
      extraById.set(generation.id, extra);
    } catch (error) {
      failed++;
      extra.lastImageSearchAt = new Date().toISOString();
      extra.imageSearchAttempts = (Number(extra.imageSearchAttempts) || 0) + 1;
      extra.imageSearchStatus = "error";
      extra.lastImageSearchError = String(error.message || "Unknown error").slice(0, 300);
      extraById.set(generation.id, extra);
      console.warn("Image search skipped:", generation.id, error.message);
    }
  }

  const remaining = jobs.length - checked;
  const summary = {
    source: "Wikimedia Commons",
    generationsNeedingImages: incompleteGenerations,
    eligibleGenerationsThisRun: jobs.length,
    deferredByRetry,
    checkedGenerations: checked,
    addedImages: added,
    maxImagesPerGeneration: IMAGES_PER_GENERATION,
    maxImagesPerRun: MAX_NEW_IMAGES,
    remainingGenerationsNotCheckedThisRun: remaining,
    failedGenerationSearches: failed,
    dryRun,
    report
  };
  console.log(JSON.stringify(summary, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) {
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,
      "## AUTO_RAZBOR — фото каталога\n\n" +
      "- Проверено поколений: " + checked + "\n" +
      "- Добавлено лицензированных фото: " + added + "\n" +
      "- Поколений ещё ждут фото: " + jobs.length + "\n" +
      "- Ошибок поиска: " + failed + "\n");
  }
  if (!dryRun && checked) {
    enrichment.generations = [...extraById.values()];
    await fs.writeFile(ENRICHMENT_PATH, JSON.stringify(enrichment, null, 2) + "\n", "utf8");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error("Wikimedia image enrichment failed:", error);
    process.exitCode = 1;
  });
}
