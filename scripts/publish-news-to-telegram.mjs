import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

const botToken = process.env.TELEGRAM_BOT_TOKEN;
const channelId = process.env.TELEGRAM_CHANNEL_ID;
const openaiKey = process.env.OPENAI_API_KEY;
if (!botToken || !channelId) throw new Error("TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL_ID secrets are required");
if (!openaiKey) throw new Error("OPENAI_API_KEY secret is required");

const textModel = process.env.OPENAI_TEXT_MODEL || "gpt-6.2-sol";
const imageModel = process.env.OPENAI_IMAGE_MODEL || "gpt-image-2";
const feed = JSON.parse(await fs.readFile("public/news-feed.json", "utf8"));
let state = { sent: [] };
try {
  state = JSON.parse(await fs.readFile("data/news-posted.json", "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const sent = new Set(Array.isArray(state.sent) ? state.sent : []);
const moscowDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
state.dailyCounts ||= {};
if ((state.dailyCounts[moscowDate] || 0) >= 4) {
  console.log("Daily AI publication limit reached (4 posts); skipping to protect API budget.");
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
  console.log("No fresh unpublished automotive news lead; nothing posted.");
  process.exit(0);
}

const lead = candidates[0];
const response = await fetch("https://api.openai.com/v1/responses", {
  method: "POST",
  headers: {
    "authorization": "Bearer " + openaiKey,
    "content-type": "application/json"
  },
  body: JSON.stringify({
    model: textModel,
    tools: [{ type: "web_search" }],
    input: [
      {
        role: "system",
        content: "Ты редактор автомобильного медиа AUTO_RAZBOR. Подготовь оригинальную новость на русском языке. Сначала проверь факт по свежим веб-источникам. Не копируй чужие формулировки, не выдумывай характеристики, даты, цены, цитаты или заявления. Если надёжного подтверждения новости нет, верни ровно SKIP. Не включай ссылки, названия СМИ, авторов, фото-кредиты и источники в текст публикации. Не утверждай, что сгенерированная иллюстрация является реальной фотографией или официальным изображением. Верни только JSON: {"title":"короткий заголовок","body":"2-4 коротких абзаца","image_prompt":"подробный запрос для оригинальной редакционной иллюстрации без текста, логотипов, водяных знаков и копирования конкретного пресс-фото"}. Пиши живо, но без кликбейта. Если важные детали не подтверждены, не включай их."
      },
      {
        role: "user",
        content: "Новостной повод из RSS (это только зацепка, не готовый текст для копирования):\nЗаголовок: " + lead.title + "\nКраткое описание: " + (lead.summary || "нет") + "\nДата: " + lead.publishedAt + "\nСсылка для проверки фактов: " + lead.url + "\n\nПроверь, что произошло, и подготовь самостоятельную публикацию."
      }
    ],
    max_output_tokens: 900
  }),
  signal: AbortSignal.timeout(90000)
});
const responseData = await response.json();
if (!response.ok) {
  throw new Error("OpenAI text generation failed: " + (responseData.error?.message || response.status));
}
const outputText = responseData.output_text || (responseData.output || [])
  .flatMap(item => item.content || [])
  .filter(item => item.type === "output_text")
  .map(item => item.text).join("\n");
if (!outputText || outputText.trim() === "SKIP") {
  console.log("AI fact-check declined this lead; skipping publication.");
  process.exit(0);
}
const jsonMatch = outputText.match(/\{[\s\S]*\}/);
if (!jsonMatch) throw new Error("AI returned no valid article JSON");
let article;
try { article = JSON.parse(jsonMatch[0]); }
catch { throw new Error("AI returned malformed article JSON"); }
if (!article.title || !article.body || !article.image_prompt) {
  throw new Error("AI article is missing title, body or image prompt");
}

const imagePrompt = [
  "Create a premium, photorealistic automotive editorial illustration for a Russian car news channel.",
  "Subject and scene: " + String(article.image_prompt).slice(0, 1800),
  "Wide landscape composition, 16:9, cinematic natural lighting, sophisticated automotive magazine art direction.",
  "No text, no captions, no letters, no numbers, no logos, no watermarks, no visible brand badges.",
  "Do not imitate or reproduce any existing press photograph. The result must be an original illustrative visual."
].join("\n");

const imageResponse = await fetch("https://api.openai.com/v1/images/generations", {
  method: "POST",
  headers: {
    "authorization": "Bearer " + openaiKey,
    "content-type": "application/json"
  },
  body: JSON.stringify({
    model: imageModel,
    prompt: imagePrompt,
    size: "1536x1024",
    quality: "medium",
    output_format: "png"
  }),
  signal: AbortSignal.timeout(180000)
});
const imageData = await imageResponse.json();
if (!imageResponse.ok) {
  throw new Error("OpenAI image generation failed: " + (imageData.error?.message || imageResponse.status));
}
const imageBase64 = imageData.data?.[0]?.b64_json;
if (!imageBase64) throw new Error("OpenAI image API returned no image data");
const imageBuffer = Buffer.from(imageBase64, "base64");

const clean = value => String(value || "").replace(/\s+/g, " ").trim();
const escapeHtml = value => clean(value)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const caption = [
  "🚘 <b>AUTO_RAZBOR</b>",
  "",
  "📰 <b>" + escapeHtml(article.title).slice(0, 180) + "</b>",
  "",
  escapeHtml(article.body).slice(0, 760),
  "",
  "<i>Автомобильный мир — без лишнего шума</i>"
].join("\n");
if (caption.length > 1024) throw new Error("Generated Telegram caption exceeds 1024 characters");

const form = new FormData();
form.append("chat_id", channelId);
form.append("caption", caption);
form.append("parse_mode", "HTML");
form.append("photo", new Blob([imageBuffer], { type: "image/png" }), "auto-razbor-ai.png");

const telegramResponse = await fetch("https://api.telegram.org/bot" + botToken + "/sendPhoto", {
  method: "POST",
  body: form,
  signal: AbortSignal.timeout(60000)
});
const telegramResult = await telegramResponse.json();
if (!telegramResponse.ok || !telegramResult.ok) {
  throw new Error("Telegram sendPhoto failed: " + (telegramResult.description || telegramResponse.status));
}

sent.add(lead.url);
state.sent = [...sent].slice(-500);
state.dailyCounts ||= {};
state.dailyCounts[moscowDate] = (state.dailyCounts[moscowDate] || 0) + 1;
for (const date of Object.keys(state.dailyCounts).sort().slice(0, -14)) delete state.dailyCounts[date];
await fs.mkdir("data", { recursive: true });
await fs.writeFile("data/news-posted.json", JSON.stringify(state, null, 2) + "\n");
console.log("Published original AI-written news card:", article.title, "| lead:", lead.url, "| image bytes:", imageBuffer.length);
