import fs from "node:fs/promises";
import path from "node:path";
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

if (!candidates.length) {
  console.log("No fresh unpublished news.");
  process.exit(0);
}

const item = candidates[0];
const clean = value => String(value || "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&")
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const escapeHtml = value => clean(value).replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const title = clean(item.title).replace(/\s+-\s+[^-]{2,60}$/, "").slice(0, 180);
if (!title) throw new Error("News title is empty");

// Free editorial copy: do not reuse RSS descriptions or claim unverified details.
// Keep the post transparent and concise instead of inventing facts.
const body = "В автомобильном мире — новое событие. Разбираемся, что это может означать для рынка и автолюбителей. Подробности и подтверждённые характеристики будем дополнять по мере появления официальной информации.";

const svg = `<svg width="1200" height="800" viewBox="0 0 1200 800" xmlns="http://www.w3.org/2000/svg">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#090d14"/><stop offset="1" stop-color="#252b35"/></linearGradient>
  <linearGradient id="red" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#7d1018"/><stop offset="1" stop-color="#ed2939"/></linearGradient>
  <linearGradient id="metal" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#e7ebef"/><stop offset="1" stop-color="#68717c"/></linearGradient>
  <filter id="glow"><feGaussianBlur stdDeviation="35"/></filter>
</defs>
<rect width="1200" height="800" fill="url(#bg)"/>
<circle cx="970" cy="210" r="220" fill="#c51e2b" opacity=".22" filter="url(#glow)"/>
<path d="M0 570 L1200 420 L1200 800 L0 800Z" fill="#111720"/>
<path d="M0 650 L1200 510" stroke="#343d49" stroke-width="3"/>
<path d="M110 680 L1090 555" stroke="#a71925" stroke-width="7" opacity=".9"/>
<g transform="translate(90 155)">
  <path d="M140 395 L190 300 Q215 265 280 250 L420 155 Q455 135 510 135 L720 145 Q770 148 815 195 L900 295 L950 320 Q980 335 980 370 L970 420 L910 440 L130 440 L90 420 L95 385Z" fill="url(#metal)" stroke="#f3f4f5" stroke-width="7"/>
  <path d="M300 255 L440 170 Q465 158 510 158 L590 162 L590 255Z" fill="#152332" stroke="#aeb8c2" stroke-width="5"/>
  <path d="M615 164 L715 170 Q755 175 785 210 L825 255 L615 255Z" fill="#152332" stroke="#aeb8c2" stroke-width="5"/>
  <path d="M610 165 L610 255" stroke="#8c96a2" stroke-width="7"/>
  <path d="M160 365 L255 350 L280 375 L180 390Z" fill="#d9e6f2"/>
  <path d="M860 350 L945 365 L930 390 L850 382Z" fill="#e52335"/>
  <path d="M110 415 L965 415" stroke="#272e38" stroke-width="12"/>
  <circle cx="285" cy="425" r="82" fill="#0b0e13" stroke="#8b929b" stroke-width="12"/>
  <circle cx="285" cy="425" r="37" fill="#78818c" stroke="#dce1e6" stroke-width="8"/>
  <circle cx="790" cy="425" r="82" fill="#0b0e13" stroke="#8b929b" stroke-width="12"/>
  <circle cx="790" cy="425" r="37" fill="#78818c" stroke="#dce1e6" stroke-width="8"/>
</g>
<rect x="72" y="65" width="14" height="90" rx="7" fill="url(#red)"/>
<text x="112" y="115" fill="#ffffff" font-family="Arial,sans-serif" font-size="48" font-weight="800" letter-spacing="4">AUTO_RAZBOR</text>
<text x="112" y="163" fill="#aeb7c2" font-family="Arial,sans-serif" font-size="22" letter-spacing="7">АВТОМОБИЛЬНЫЕ НОВОСТИ</text>
<text x="1090" y="740" fill="#aeb7c2" font-family="Arial,sans-serif" font-size="18" text-anchor="end">РЕДАКЦИОННАЯ ИЛЛЮСТРАЦИЯ</text>
</svg>`;
const imageBuffer = await sharp(Buffer.from(svg)).png().toBuffer();

const caption = [
  "🚘 <b>AUTO_RAZBOR</b>",
  "",
  "📰 <b>" + escapeHtml(title) + "</b>",
  "",
  escapeHtml(body),
  "",
  "<i>Автомобильный мир — без лишнего шума</i>"
].join("\n");
if (caption.length > 1024) throw new Error("Telegram caption exceeds 1024 characters");

const form = new FormData();
form.append("chat_id", channelId);
form.append("caption", caption);
form.append("parse_mode", "HTML");
form.append("photo", new Blob([imageBuffer], { type: "image/png" }), "auto-razbor-card.png");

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
await fs.writeFile("data/news-posted.json", JSON.stringify(state, null, 2) + "\n");
console.log("Published free original AUTO_RAZBOR vector news card:", title);
