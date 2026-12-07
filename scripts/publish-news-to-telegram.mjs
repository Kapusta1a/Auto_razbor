import fs from "node:fs/promises";

const botToken = process.env.TELEGRAM_BOT_TOKEN;
const channelId = process.env.TELEGRAM_CHANNEL_ID;
if (!botToken || !channelId) {
  throw new Error("TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL_ID GitHub Actions secrets are required");
}

const feedPath = "public/news-feed.json";
const statePath = "data/news-posted.json";
const feed = JSON.parse(await fs.readFile(feedPath, "utf8"));
let state = { sent: [] };
try {
  state = JSON.parse(await fs.readFile(statePath, "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const sent = new Set(Array.isArray(state.sent) ? state.sent : []);

const clean = value => String(value || "")
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/<[^>]*>/g, " ")
  .replace(/&nbsp;/g, " ")
  .replace(/&amp;/g, "&")
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/\s+/g, " ")
  .trim();
const escapeHtml = value => clean(value)
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

const now = Date.now();
const fresh = (feed.items || [])
  .filter(item => item.url && item.title && !sent.has(item.url))
  .filter(item => {
    const time = Date.parse(item.publishedAt || "");
    return Number.isFinite(time) && time <= now + 5 * 60_000 && now - time <= 36 * 60 * 60_000;
  })
  .sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));

if (!fresh.length) {
  console.log("No fresh unpublished automotive news; nothing posted.");
  process.exit(0);
}

const item = fresh[0];
const title = escapeHtml(item.title).slice(0, 350);
const summary = escapeHtml(item.summary).slice(0, 500);
const source = escapeHtml(item.sourceLabel || "Автомобильные новости");
const published = new Date(item.publishedAt).toLocaleString("ru-RU", {
  timeZone: "Europe/Moscow",
  day: "2-digit",
  month: "long",
  hour: "2-digit",
  minute: "2-digit"
});
const message = [
  "🚘 <b>AUTO_RAZBOR | АВТОНОВОСТИ</b>",
  "",
  "📰 <b>" + title + "</b>",
  summary ? "\n" + summary : "",
  "",
  "🔎 Источник: " + source,
  "🕒 " + published + " (МСК)",
  "",
  '<a href="' + escapeHtml(item.url) + '">Читать первоисточник</a>'
].filter(Boolean).join("\n");

const response = await fetch("https://api.telegram.org/bot" + botToken + "/sendMessage", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    chat_id: channelId,
    text: message,
    parse_mode: "HTML",
    disable_web_page_preview: false
  }),
  signal: AbortSignal.timeout(20000)
});
const result = await response.json();
if (!response.ok || !result.ok) {
  throw new Error("Telegram sendMessage failed: " + (result.description || response.status));
}

sent.add(item.url);
state.sent = [...sent].slice(-300);
await fs.mkdir("data", { recursive: true });
await fs.writeFile(statePath, JSON.stringify(state, null, 2) + "\n");
console.log("Published automotive news:", item.title);
