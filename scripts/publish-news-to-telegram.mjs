import fs from "node:fs/promises";

const botToken = process.env.TELEGRAM_BOT_TOKEN;
const channelId = process.env.TELEGRAM_CHANNEL_ID;
if (!botToken || !channelId) throw new Error("TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL_ID secrets are required");

const feed = JSON.parse(await fs.readFile("public/news-feed.json", "utf8"));
let state = { sent: [] };
try {
  state = JSON.parse(await fs.readFile("data/news-posted.json", "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const sent = new Set(Array.isArray(state.sent) ? state.sent : []);
const now = Date.now();
const candidates = (feed.items || [])
  .filter(item => item.url && item.title && item.imageUrl && !sent.has(item.url))
  .filter(item => {
    const time = Date.parse(item.publishedAt || "");
    return Number.isFinite(time) && time <= now + 5 * 60_000 && now - time <= 36 * 60 * 60_000;
  })
  .sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));

if (!candidates.length) {
  console.log("No fresh unpublished story with a verified article image; nothing posted.");
  process.exit(0);
}

const item = candidates[0];
const clean = value => String(value || "")
  .replace(/<[^>]*>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/\s+/g, " ").trim();
const escapeHtml = value => clean(value)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const title = escapeHtml(item.title).slice(0, 220);
const summary = escapeHtml(item.summary).slice(0, 650);
const caption = [
  "🚘 <b>AUTO_RAZBOR</b>",
  "",
  "📰 <b>" + title + "</b>",
  "",
  summary || "Свежая новость автомобильного мира.",
  "",
  "<i>Новости автомобильного мира</i>"
].join("\n").slice(0, 1024);

const response = await fetch("https://api.telegram.org/bot" + botToken + "/sendPhoto", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    chat_id: channelId,
    photo: item.imageUrl,
    caption,
    parse_mode: "HTML"
  }),
  signal: AbortSignal.timeout(25000)
});
const result = await response.json();
if (!response.ok || !result.ok) {
  throw new Error("Telegram sendPhoto failed: " + (result.description || response.status));
}

sent.add(item.url);
state.sent = [...sent].slice(-300);
await fs.mkdir("data", { recursive: true });
await fs.writeFile("data/news-posted.json", JSON.stringify(state, null, 2) + "\n");
console.log("Published image news card:", item.title, "| internal source:", item.url);
