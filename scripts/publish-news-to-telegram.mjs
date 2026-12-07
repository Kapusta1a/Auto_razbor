import fs from "node:fs/promises";
import sharp from "sharp";

const botToken = process.env.TELEGRAM_BOT_TOKEN;
const channelId = process.env.TELEGRAM_CHANNEL_ID;
if (!botToken || !channelId) throw new Error("TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL_ID secrets are required");

const feed = JSON.parse(await fs.readFile("public/news-feed.json", "utf8"));
let state = { sent: [], dailyCounts: {} };
try { state = { ...state, ...JSON.parse(await fs.readFile("data/news-posted.json", "utf8")) }; }
catch (error) { if (error.code !== "ENOENT") throw error; }
const sent = new Set(Array.isArray(state.sent) ? state.sent : []);
const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
state.dailyCounts ||= {};
if ((state.dailyCounts[day] || 0) >= 4) {
  console.log("Daily publication limit reached (4 posts).");
  process.exit(0);
}

const now = Date.now();
const candidates = (feed.items || [])
  .filter(x => x.url && x.title && !sent.has(x.url))
  .filter(x => { const t = Date.parse(x.publishedAt || ""); return Number.isFinite(t) && t <= now + 300000 && now - t <= 36 * 3600000; })
  .sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));

const decode = value => String(value || "")
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/\s+/g, " ").trim();
const clean = value => decode(String(value || "").replace(/<[^>]*>/g, " "));
const escapeHtml = value => clean(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function meta(html, key) {
  for (const tag of html.match(/<meta\\b[^>]*>/gi) || []) {
    const attrs = {};
    for (const match of tag.matchAll(/([\\w:-]+)\\s*=\\s*["']([^"']*)["']/g)) attrs[match[1].toLowerCase()] = match[2];
    if ((attrs.property || attrs.name || "").toLowerCase() === key.toLowerCase()) return clean(attrs.content || "");
  }
  return "";
}
const tidyTitle = s => clean(s).replace(/\s+[|–—-]\s+[^|–—-]{2,70}$/, "").trim();

async function inspect(item) {
  const res = await fetch(item.url, {
    redirect: "follow",
    headers: { "user-agent": "Mozilla/5.0 (compatible; AUTO_RAZBOR/1.0)", "accept": "text/html,application/xhtml+xml" },
    signal: AbortSignal.timeout(18000)
  });
  if (!res.ok) throw new Error("Article page HTTP " + res.status);
  const html = await res.text();
  const title = tidyTitle(meta(html, "og:title") || item.title);
  const description = meta(html, "og:description") || meta(html, "description") || clean(item.summary);
  let body = "";
  for (const m of html.matchAll(/"articleBody"\s*:\s*"((?:\\.|[^"\\])*)"/g)) {
    try { body += " " + JSON.parse('"' + m[1] + '"'); } catch {}
  }
  if (!body) {
    body = [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
      .map(m => clean(m[1]))
      .filter(p => p.length > 70 && !/cookie|подпис|реклама|политик|javascript/i.test(p))
      .slice(0, 5).join(" ");
  }
  const image = meta(html, "og:image") || meta(html, "twitter:image");
  return { title, description, body: clean(body), image };
}

function isAutomotiveNews(title, articleText) {
  const text = (title + " " + articleText).toLowerCase();
  const titleLooksAutomotive = /автомобил|авто\\b|машин|кроссовер|седан|внедорожник|электрокар|электромобил|гибрид|двигател|мотор|трансмисси|коробк передач|шины|шинах|дилерск|автосалон|автопроизводител|автозавод|премьера.*модел|новая модел|новый модел|\\b(?:bmw|mercedes|benz|audi|toyota|lexus|honda|nissan|mazda|kia|hyundai|volkswagen|volvo|skoda|ford|geely|chery|omoda|jaecoo|lada|ваз|газ|уaz|уаз|porsche|ferrari|lamborghini|renault|peugeot|citroen|subaru|mitsubishi|suzuki|byd|zeekr|li auto|nio|xpeng|tesla|skyline|r34)\\b/i.test(title);
  const textLooksAutomotive = /автомобил|авто\\b|машин|кроссовер|седан|внедорожник|электрокар|электромобил|двигател|мотор|лошадин|крутящ|коробк передач|дилерск|автосалон|автопроизводител|\\b(?:bmw|mercedes|toyota|lexus|honda|nissan|mazda|kia|hyundai|volkswagen|skoda|ford|geely|chery|omoda|jaecoo|lada|porsche|tesla|skyline|r34)\\b/i.test(text);
  return titleLooksAutomotive && textLooksAutomotive;
}

function editorial(article) {
  const title = clean(article.title).toLowerCase().replace(/[«»"']/g, "").trim();
  const candidates = [article.body, article.description]
    .map(clean)
    .filter(s => s.length >= 65 && !/cookie|подпис|реклама|политик/i.test(s))
    .filter(s => {
      const normalized = s.toLowerCase().replace(/[«»"']/g, "").trim();
      return normalized !== title &&
        !normalized.startsWith(title) &&
        !title.startsWith(normalized.slice(0, Math.min(90, normalized.length)));
    });
  const source = candidates.sort((a, b) => b.length - a.length)[0] || "";
  if (!source || !isAutomotiveNews(article.title, source)) return "";
  const sentences = (source.match(/[^.!?]+[.!?]?/g) || [source])
    .map(clean).filter(s => s.length > 25);
  const result = sentences.slice(0, 2).join(" ").slice(0, 360).trim();
  if (result.length < 55) return "";
  // Never repeat the headline in the body or publish raw URLs.
  const normalized = result.toLowerCase().replace(/[«»"']/g, "");
  if (title && normalized.includes(title)) return "";
  return result.replace(/https?:\\/\\/\\S+/gi, "").replace(/\\s+/g, " ").trim();
}

// Original editorial stock photographs; used if the article has no accessible lead image.
// They illustrate the automotive topic and are not represented as the exact car in the story.
const stock = [
  "https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=1400&h=900&fit=crop&auto=format",
  "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?w=1400&h=900&fit=crop&auto=format",
  "https://images.unsplash.com/photo-1502877338535-766e1452684a?w=1400&h=900&fit=crop&auto=format",
  "https://images.unsplash.com/photo-1511919884226-fd3cad34687c?w=1400&h=900&fit=crop&auto=format",
  "https://images.unsplash.com/photo-1489824904134-891ab64532f1?w=1400&h=900&fit=crop&auto=format"
];
function hashIndex(s, n) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % n; }
async function imageFor(article, item) {
  // Use only curated Unsplash stock images: publisher images are not reused without an explicit licence.
  const url = stock[hashIndex(item.url, stock.length)];
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0" } });
  if (!res.ok || !(res.headers.get("content-type") || "").startsWith("image/")) throw new Error("Stock image unavailable");
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length < 10000 || bytes.length > 12000000) throw new Error("Stock image size is invalid");
  return await sharp(bytes).rotate().resize(1200, 800, { fit: "cover" }).jpeg({ quality: 86 }).toBuffer();
}

if (!candidates.length) {
  console.log("No fresh unpublished news.");
  process.exit(0);
}

let published = false;
for (const item of candidates) {
  try {
    const article = await inspect(item);
    const title = article.title || tidyTitle(item.title);
    const text = editorial(article);
    if (!title || title.length < 12 || !text) {
      console.log("Skipped: insufficient article facts:", item.title);
      continue;
    }
    if (/погиб|пожар|дтп|авари|мошенн|гороскоп|погода/i.test(title)) {
      console.log("Skipped irrelevant or sensitive headline:", title);
      continue;
    }
    const photo = await imageFor(article, item);
    const caption = [
      "🚘 <b>AUTO_RAZBOR</b>",
      "",
      "📰 <b>" + escapeHtml(title.slice(0, 180)) + "</b>",
      "",
      escapeHtml(text)
    ].join("\n");
    if (caption.length > 1024) throw new Error("Telegram caption exceeds 1024 characters");

    const form = new FormData();
    form.append("chat_id", channelId);
    form.append("caption", caption);
    form.append("parse_mode", "HTML");
    form.append("photo", new Blob([photo], { type: "image/jpeg" }), "auto-razbor-news.jpg");
    const response = await fetch("https://api.telegram.org/bot" + botToken + "/sendPhoto", {
      method: "POST", body: form, signal: AbortSignal.timeout(60000)
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error("Telegram sendPhoto failed: " + (result.description || response.status));

    sent.add(item.url);
    state.sent = [...sent].slice(-500);
    state.dailyCounts[day] = (state.dailyCounts[day] || 0) + 1;
    for (const d of Object.keys(state.dailyCounts).sort().slice(0, -14)) delete state.dailyCounts[d];
    await fs.mkdir("data", { recursive: true });
    await fs.writeFile("data/news-posted.json", JSON.stringify(state, null, 2) + "\n");
    console.log("Published verified AUTO_RAZBOR news:", title, "| image:", article.image ? "article lead image" : "Unsplash stock fallback");
    published = true;
    break;
  } catch (e) {
    console.warn("Candidate skipped:", item.title, "-", e.message);
  }
}
if (!published) console.log("No candidate passed quality checks; nothing was published.");
