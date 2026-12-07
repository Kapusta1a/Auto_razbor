import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_PATH = path.join(ROOT, "data", "catalog.seed.json");
const ENRICHMENT_PATH = path.join(ROOT, "data", "catalog.enrichment.json");
const LIMIT = Math.max(1, Number(process.env.MAX_NEW_IMAGES || 12));
const USER_AGENT = "AUTO_RAZBOR/1.0 (vehicle catalog image attribution; GitHub Actions)";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const norm = value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function reusableLicense(meta) {
  const license = String(meta?.LicenseShortName?.value || "").trim();
  const url = String(meta?.LicenseUrl?.value || "").trim();
  const text = license.toLowerCase();
  const allowed = /^cc by(?:-sa)?(?:\\s|$)/i.test(text) ||
    /^cc0(?:\\s|$)/i.test(text) || /public domain/i.test(text);
  return Boolean(url) && allowed ? { license, licenseUrl: url } : null;
}

function plain(value) {
  return String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

async function searchCommons(query) {
  const params = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: query,
    gsrnamespace: "6",
    gsrlimit: "8",
    prop: "imageinfo",
    iiprop: "url|extmetadata",
    iiurlwidth: "1400",
    format: "json",
    origin: "*"
  });
  const response = await fetch("https://commons.wikimedia.org/w/api.php?" + params, {
    headers: { "user-agent": USER_AGENT, accept: "application/json" },
    signal: AbortSignal.timeout(25000)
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
      caption: plain(meta.ImageDescription?.value) || page.title.replace(/^File:/, ""),
      sourceLabel: "Wikimedia Commons; лицензия и автор указаны в карточке файла"
    }];
  });
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const catalog = JSON.parse(await fs.readFile(CATALOG_PATH, "utf8"));
  let enrichment = { schemaVersion: 1, note: "Проверенные дополнения к поколениям.", generations: [] };
  try { enrichment = JSON.parse(await fs.readFile(ENRICHMENT_PATH, "utf8")); } catch {}
  enrichment.generations ||= [];
  const extraById = new Map(enrichment.generations.map(item => [item.id, item]));
  const jobs = [];
  for (const brand of catalog.brands || []) {
    for (const model of brand.models || []) {
      for (const generation of model.generations || []) {
        const extra = extraById.get(generation.id);
        const hasImage = (generation.images || []).length || (extra?.images || []).length;
        if (hasImage) continue;
        jobs.push({ brand: brand.name, model: model.name, generation });
      }
    }
  }

  let added = 0, checked = 0;
  for (const job of jobs) {
    if (added >= LIMIT) break;
    const { brand, model, generation } = job;
    const query = [brand, model, generation.code, generation.years, "car"].filter(Boolean).join(" ");
    checked++;
    try {
      const candidates = await searchCommons(query);
      const match = candidates.find(item => {
        const caption = norm(item.caption);
        const brandName = norm(brand);
        const modelName = norm(model);
        return brandName && modelName && caption.includes(brandName) && caption.includes(modelName);
      });
      if (match) {
        const extra = extraById.get(generation.id) || { id: generation.id, researchStatus: "partially-sourced" };
        extra.images ||= [];
        if (!extra.images.some(image => image.sourceUrl === match.sourceUrl)) {
          extra.images.push(match);
          extraById.set(generation.id, extra);
          added++;
          console.log("Image candidate added:", generation.id, match.license);
        }
      }
    } catch (error) {
      console.warn("Image search skipped:", generation.id, error.message);
    }
    await sleep(500);
  }

  console.log(JSON.stringify({ checked, added, remainingWithoutImages: jobs.length - checked, dryRun }, null, 2));
  if (!dryRun && added) {
    enrichment.generations = [...extraById.values()];
    await fs.writeFile(ENRICHMENT_PATH, JSON.stringify(enrichment, null, 2) + "\n", "utf8");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error("Wikimedia image enrichment failed:", error); process.exitCode = 1; });
}
