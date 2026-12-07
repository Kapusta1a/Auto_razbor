import fs from "node:fs/promises";
import sharp from "sharp";

const botToken = process.env.TELEGRAM_BOT_TOKEN;
const channelId = process.env.TELEGRAM_CHANNEL_ID;
if (!botToken || !channelId) throw new Error("TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL_ID secrets are required");

const feed = JSON.parse(await fs.readFile("public/news-feed.json", "utf8"));
let state = { sent: [], dailyCounts: {} };
try {
  state = { ...state, ...JSON.parse(await fs.readFile("data/news-posted.json", "utf8")) };
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const sent = new Set(Array.isArray(state.sent) ? state.sent : []);
const moscowDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit"
}).format(new Date());
state.dailyCounts ||= {};
if ((state.dailyCounts[moscowDate] || 0) >= 4) {
  console.log("Daily publication limit reached (4 posts).");
  process.exit(0);
}

const now = Date.now();
const candidates = (feed.items || [])
  .filter(item => item.url && item.title && !sent.has(item.url))
  .filter(item => {
    const time = Date.parse(item.publishedAt || "");
    return Number.isFinite(time) && time <= now + 5 * 60_000 && now - time <= 36 * 60 * 60_000;
  })
  .sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));

const decode = value => String(value || "")
  .replace(/<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>/g, "$1")
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ")
  .replace(/&#(\\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([\\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/\\s+/g, " ").trim();
const clean = value => decode(String(value || "").replace(/<[^>]*>/g, " "));
const escapeHtml = value => clean(value).replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const getMeta = (html, key) => {
  const escaped = key.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&");
  const patterns = [
    new RegExp('<meta[^>]+(?:property|name)=["\\']' + escaped + '["\\'][^>]+content=["\\']([^"\\']+)["\\']', "i"),
    new RegExp('<meta[^>]+content=["\\']([^"\\']+)["\\'][^>]+(?:property|name)=["\\']' + escaped + '["\\']', "i")
  ];
  for (const pattern of patterns) { const m = html.match(pattern); if (m) return clean(m[1]); }
  return "";
};
const stripSourceSuffix = value => clean(value)
  .replace(/\\s+[|–—-]\\s+[^|–—-]{2,70}$/, "")
  .replace(/^«|»$/g, "").trim();

async function inspectArticle(item) {
  const response = await fetch(item.url, {
    redirect: "follow",
    headers: { "user-agent": "Mozilla/5.0 (compatible; AUTO_RAZBOR/1.0; +https://auto-razbor.onrender.com)", "accept": "text/html,application/xhtml+xml" },
    signal: AbortSignal.timeout(18000)
  });
  if (!response.ok) throw new Error("Article page HTTP " + response.status);
  const html = await response.text();
  const title = stripSourceSuffix(getMeta(html, "og:title") || item.title);
  const description = getMeta(html, "og:description") || getMeta(html, "description") || clean(item.summary);
  let articleBody = "";
  for (const match of html.matchAll(/"articleBody"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"/g)) {
    try { articleBody += " " + JSON.parse('"' + match[1] + '"'); } catch {}
  }
  if (!articleBody) {
    const paragraphs = [...html.matchAll(/<p\\b[^>]*>([\\s\\S]*?)<\\/p>/gi)]
      .map(m => clean(m[1])).filter(p => p.length > 70 && !/cookie|подпис|реклама|политик|javascript/i.test(p));
    articleBody = paragraphs.slice(0, 5).join(" ");
  }
  const text = clean(articleBody || description);
  const image = getMeta(html, "og:image") || getMeta(html, "twitter:image");
  return { title, description, text, image, finalUrl: response.url };
}

function makeEditorialText(article) {
  const source = clean(article.description || article.text);
  if (source.length < 55) return "";
  const sentences = source.match(/[^.!?]+[.!?]?/g) || [source];
  const useful = sentences.map(s => clean(s)).filter(s => s.length >= 25 && !/cookie|подпис|реклама/i.test(s));
  const excerpt = (useful.slice(0, 2).join(" ") || source).slice(0, 430).trim();
  if (excerpt.length < 55) return "";
  return excerpt;
}

// Curated Unsplash automotive photos are used when the publisher has no usable lead image.
// These are illustrative photos, not claimed to depict the exact model or event.
const stockPhotos = [
  "https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=1400&h=900&fit=crop&auto=format",
  "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?w=1400&h=900&fit=crop&auto=format",
  "https://images.unsplash.com/photo-1502877338535-766e1452684a?w=1400&h=900&fit=crop&auto=format",
  "https://images.unsplash.com/photo-1511919884226-fd3cad34687c?w=1400&h=900&fit=crop&auto=format",
  "https://images.unsplash.com/photo-1489824904134-891ab64532f1?w=1400&h=900&fit=crop&auto=format"
];
function hashIndex(value, length) {
  let hash = 0;
  for (const char of value) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % length;
}
async function loadImage(article, item) {
  const choices = [];
  if (article.image && /^https?:\\/\\//i.test(article.image)) choices.push(article.image);
  choices.push(stockPhotos[hashIndex(item.url, stockPhotos.length)]);
  for (const url of choices) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0" } });
      if (!response.ok) continue;
      const type = response.headers.get("content-type") || "";
      if (!type.startsWith("image/")) continue;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length < 10000 || bytes.length > 12_000_000) continue;
      return await sharp(bytes).rotate().resize(1200, 800, { fit: "cover" }).jpeg({ quality: 86 }).toBuffer();
    } catch (error) {
      console.warn("Image candidate failed:", error.message);
    }
  }
  throw new Error("No suitable article or licensed stock image could be loaded; skip this item.");
}

if (!candidates.length) {
  console.log("No fresh unpublished news.");
  process.exit(0);
}

let published = false;
for (const item of candidates) {
  try {
    const article = await inspectArticle(item);
    const title = article.title || stripSourceSuffix(item.title);
    const body = makeEditorialText(article);
    if (!title || title.length < 12 || !body) {
      console.log("Skipped: article has insufficient readable facts:", item.title);
      continue;
    }
    if (/погиб|пожар|дтп|авари|мошенн|гороскоп|погода/i.test(title)) {
      console.log("Skipped irrelevant or sensitive headline:", title);
      continue;
    }
    const imageBuffer = await loadImage(article, item);
    const caption = [
      "🚘 <b>AUTO_RAZBOR</b>",
      "",
      "📰 <b>" + escapeHtml(title.slice(0, 180)) + "</b>",
      "",
      escapeHtml(body),
      "",
      "<i>Автомобильный мир — без лишнего шума</i>"
    ].join("\\n");
    if (caption.length > 1024) throw new Error("Telegram caption exceeds 1024 characters");

    const form = new FormData();
    form.append("chat_id", channelId);
    form.append("caption", caption);
    form.append("parse_mode", "HTML");
    form.append("photo", new Blob([imageBuffer], { type: "image/jpeg" }), "auto-razbor-news.jpg");
    const response = await fetch("https://api.telegram.org/bot" + botToken + "/sendPhoto", {
      method: "POST", body: form, signal: AbortSignal.timeout(60000)
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error("Telegram sendPhoto failed: " + (result.description || response.status));

    sent.add(item.url);
    state.sent = [...sent].slice(-500);
    state.dailyCounts[moscowDate] = (state.dailyCounts[moscowDate] || 0) + 1;
    for (const date of Object.keys(state.dailyCounts).sort().slice(0, -14)) delete state.dailyCounts[date];
    await fs.mkdir("data", { recursive: true });
    await fs.writeFile("data/news-posted.json", JSON.stringify(state, null, 2) + "\\n");
    console.log("Published checked AUTO_RAZBOR news:", title, "| image:", article.image ? "article image" : "licensed stock fallback");
    published = true;
    break;
  } catch (error) {
    console.warn("Candidate skipped:", item.title, "-", error.message);
  }
}
if (!published) console.log("No candidate passed article and image quality checks; nothing was published.");
