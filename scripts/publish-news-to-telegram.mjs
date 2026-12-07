import fs from "node:fs/promises";
import sharp from "sharp";

const botToken = process.env.TELEGRAM_BOT_TOKEN;
const channelId = process.env.TELEGRAM_CHANNEL_ID;
if (!botToken || !channelId) throw new Error("TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL_ID secrets are required");

const feed = JSON.parse(await fs.readFile("public/news-feed.json", "utf8"));
let state = { sent: [], sentTitles: [], dailyCounts: {} };
try { state = { ...state, ...JSON.parse(await fs.readFile("data/news-posted.json", "utf8")) }; }
catch (e) { if (e.code !== "ENOENT") throw e; }
const sent = new Set(state.sent || []);
const sentTitles = new Set(state.sentTitles || []);
const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
state.dailyCounts ||= {};
if ((state.dailyCounts[day] || 0) >= 4) {
  console.log("Daily publication limit reached.");
  process.exit(0);
}

const now = Date.now();
const candidates = (feed.items || [])
  .filter(x => x.url && x.title && !sent.has(x.url))
  .filter(x => {
    const t = Date.parse(x.publishedAt || "");
    return Number.isFinite(t) && t <= now + 5 * 60_000 && now - t <= 48 * 60 * 60_000;
  })
  .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));

const decode = v => String(v || "")
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/\s+/g, " ").trim();
const clean = v => decode(String(v || "").replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " ").replace(/<[^>]*>/g, " "));
const escapeHtml = v => clean(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function meta(html, key) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const attrs = {};
    for (const m of tag.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)) attrs[m[1].toLowerCase()] = m[2];
    if ((attrs.property || attrs.name || "").toLowerCase() === key.toLowerCase()) return clean(attrs.content || "");
  }
  return "";
}
const tidyTitle = v => clean(v).replace(/\s+[|–—-]\s+[^|–—-]{2,70}$/, "").trim();
const normalizeTitle = v => clean(v).toLowerCase()
  .replace(/ё/g, "е").replace(/https?:\/\/\S+/g, "")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function similarTitle(a, b) {
  const aa = new Set(normalizeTitle(a).split(" ").filter(w => w.length > 2));
  const bb = new Set(normalizeTitle(b).split(" ").filter(w => w.length > 2));
  if (!aa.size || !bb.size) return false;
  let common = 0;
  for (const w of aa) if (bb.has(w)) common++;
  return common / Math.min(aa.size, bb.size) >= 0.78;
}
function isAutomotive(title, body) {
  const titleOk = /автомобил|авто\b|машин|кроссовер|седан|внедорожник|электрокар|электромобил|двигател|мотор|трансмисси|дилерск|автосалон|\b(bmw|mercedes|audi|toyota|lexus|honda|nissan|mazda|kia|hyundai|volkswagen|volvo|skoda|ford|geely|chery|omoda|jaecoo|lada|porsche|tesla|byd|zeekr|skyline|jaguar|land rover|range rover|mini|subaru|mitsubishi|suzuki|renault|peugeot|citroen|opel|fiat|dodge|jeep|cadillac|chevrolet|gmc|buick|lincoln|acura|infiniti|genesis|rivian|lucid|nio|xpeng|li auto|avatr|dongfeng|haval|tank|gac|jac|moskvich|уаз|газ|урал|камаз)\b/i.test(title);
  const bodyOk = /автомобил|авто\b|машин|кроссовер|седан|внедорожник|электрокар|электромобил|двигател|мотор|лошадин|коробк передач|автопроизводител|\b(bmw|mercedes|toyota|lexus|honda|nissan|mazda|kia|hyundai|volkswagen|skoda|ford|geely|chery|omoda|jaecoo|lada|porsche|tesla|byd|zeekr|skyline)\b/i.test(body);
  return titleOk;
}

async function inspect(item) {
  const res = await fetch(item.url, {
    redirect: "follow",
    headers: { "user-agent": "Mozilla/5.0 (compatible; AUTO_RAZBOR/1.0)", "accept": "text/html,application/xhtml+xml" },
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw new Error("Article HTTP " + res.status);
  const html = await res.text();
  const title = tidyTitle(meta(html, "og:title") || item.title);
  const description = meta(html, "og:description") || meta(html, "description") || "";
  let articleBody = "";
  const jsonBodies = [];
  for (const m of html.matchAll(/"articleBody"\s*:\s*"((?:\\.|[^"\\])*)"/g)) {
    try { jsonBodies.push(JSON.parse('"' + m[1] + '"')); } catch {}
  }
  articleBody = jsonBodies.join(" ");
  if (!articleBody) {
    const paragraphs = [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
      .map(m => clean(m[1]))
      .filter(p => p.length > 55 && !/cookie|подпис|реклама|политик|согласие|читайте также/i.test(p));
    articleBody = paragraphs.join(" ");
  }
  return { title, description: clean(description), body: clean(articleBody) };
}

function makeText(article) {
  const titleNorm = normalizeTitle(article.title);
  const sources = [article.body, article.description, article.summary]
    .map(clean)
    .filter(s => s.length >= 45);
  for (const source of sources) {
    const sentences = source.split(/(?<=[.!?])\s+/)
      .map(clean)
      .filter(s => s.length >= 25 && !/cookie|подпис|реклама|политик|читайте также/i.test(s));
    const unique = [];
    for (const sentence of sentences) {
      const n = normalizeTitle(sentence);
      if (!n || n === titleNorm || n.includes(titleNorm) || titleNorm.includes(n)) continue;
      if (unique.some(x => similarTitle(x, sentence))) continue;
      unique.push(sentence);
    }
    let result = "";
    for (const sentence of unique) {
      const candidate = (result + " " + sentence).trim();
      if (candidate.length > 350) {
        if (!result) result = sentence.slice(0, 347).replace(/\s+\S*$/, "") + "...";
        break;
      }
      result = candidate;
    }
    if (result.length >= 55) {
      return result.replace(/https?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim();
    }
  }
  return "";
}

// Curated automotive stock images are used when an article has no usable image.
const stock = [
  "https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=1400&h=900&fit=crop&auto=format",
  "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?w=1400&h=900&fit=crop&auto=format",
  "https://images.unsplash.com/photo-1502877338535-766e1452684a?w=1400&h=900&fit=crop&auto=format",
  "https://images.unsplash.com/photo-1511919884226-fd3cad34687c?w=1400&h=900&fit=crop&auto=format",
  "https://images.unsplash.com/photo-1489824904134-891ab64532f1?w=1400&h=900&fit=crop&auto=format"
];
function hashIndex(s, n) { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % n; }
async function imageFor(item) {
  const url = stock[hashIndex(item.url, stock.length)];
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0" } });
  if (!res.ok || !(res.headers.get("content-type") || "").startsWith("image/")) throw new Error("Stock image unavailable");
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length < 10000 || bytes.length > 12000000) throw new Error("Invalid stock image");
  return sharp(bytes).rotate().resize(1200, 800, { fit: "cover" }).jpeg({ quality: 86 }).toBuffer();
}

for (const item of candidates) {
  try {
    const key = normalizeTitle(item.title);
    if ([...sentTitles].some(old => similarTitle(old, item.title))) {
      console.log("Skipped duplicate headline:", item.title);
      continue;
    }
    const article = await inspect(item);
    const title = article.title || tidyTitle(item.title);
    const articleText = [article.body, article.description, item.summary].filter(Boolean).join(" ");
    if (!title || title.length < 12 || !isAutomotive(title + " " + item.title, articleText)) {
      console.log("Skipped non-automotive or weak article:", item.title);
      continue;
    }
    if ([...sentTitles].some(old => similarTitle(old, title))) {
      console.log("Skipped syndicated duplicate:", title);
      continue;
    }
    const text = makeText({ ...article, title, summary: item.summary });
    if (!text) {
      console.log("Skipped: no substantial unique article body:", title);
      continue;
    }
    if (/погиб|пожар|дтп|авари|мошенн|гороскоп|погода/i.test(title)) continue;

    const photo = await imageFor(item);
    const caption = [
      "🚘 <b>AUTO_RAZBOR</b>",
      "",
      "📰 <b>" + escapeHtml(title.slice(0, 180)) + "</b>",
      "",
      escapeHtml(text)
    ].join("\n");
    if (caption.length > 1024) throw new Error("Caption too long");

    const form = new FormData();
    form.append("chat_id", channelId);
    form.append("caption", caption);
    form.append("parse_mode", "HTML");
    form.append("photo", new Blob([photo], { type: "image/jpeg" }), "auto-razbor-news.jpg");
    const response = await fetch("https://api.telegram.org/bot" + botToken + "/sendPhoto", {
      method: "POST", body: form, signal: AbortSignal.timeout(60000)
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error("Telegram sendPhoto: " + (result.description || response.status));

    sent.add(item.url);
    sentTitles.add(key);
    sentTitles.add(normalizeTitle(title));
    state.sent = [...sent].slice(-700);
    state.sentTitles = [...sentTitles].slice(-700);
    state.dailyCounts[day] = (state.dailyCounts[day] || 0) + 1;
    for (const d of Object.keys(state.dailyCounts).sort().slice(0, -14)) delete state.dailyCounts[d];
    await fs.mkdir("data", { recursive: true });
    await fs.writeFile("data/news-posted.json", JSON.stringify(state, null, 2) + "\n");
    console.log("Published one original-format automotive post:", title);
    process.exit(0);
  } catch (e) {
    console.warn("Candidate skipped:", item.title, "-", e.message);
  }
}
console.log("No fresh article passed title/RSS relevance and minimum text checks. Nothing published.");
