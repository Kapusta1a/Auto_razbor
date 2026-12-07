import fs from "node:fs/promises";
import path from "node:path";

const feeds = [
  { label: "Российский автопром", url: "https://news.google.com/rss/search?q=(автопром+OR+автомобили+OR+новые+модели)+when:2d&hl=ru&gl=RU&ceid=RU:ru" },
  { label: "Мировые премьеры и модели", url: "https://news.google.com/rss/search?q=(премьера+автомобиля+OR+новая+модель+OR+обновление+модели)+when:2d&hl=ru&gl=RU&ceid=RU:ru" },
  { label: "Электромобили и технологии", url: "https://news.google.com/rss/search?q=(электромобили+OR+гибриды+OR+автомобильные+технологии)+when:2d&hl=ru&gl=RU&ceid=RU:ru" },
  { label: "Автопроизводители и бренды", url: "https://news.google.com/rss/search?q=(Toyota+OR+BMW+OR+Mercedes+OR+Nissan+OR+Hyundai+OR+Kia+OR+Geely)+автомобили+when:2d&hl=ru&gl=RU&ceid=RU:ru" },
  { label: "Мировые автомобильные новости", url: "https://news.google.com/rss/search?q=automotive+car+industry+new+model+when:2d&hl=ru&gl=US&ceid=US:en" },
  { label: "Электрокары мира", url: "https://news.google.com/rss/search?q=electric+vehicles+automakers+new+models+when:2d&hl=en&gl=US&ceid=US:en" }
];

const decode = v => String(v || "")
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ")
  .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const getTag = (xml, name) => {
  const m = xml.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i"));
  return m ? decode(m[1]) : "";
};
const items = [];
for (const source of feeds) {
  try {
    const response = await fetch(source.url, {
      headers: { "user-agent": "AUTO_RAZBOR-NewsBot/1.0", "accept": "application/rss+xml, application/xml, text/xml" },
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const xml = await response.text();
    for (const block of xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || []) {
      const title = getTag(block, "title");
      const url = getTag(block, "link");
      const summary = getTag(block, "description");
      const date = getTag(block, "pubDate");
      if (!title || !/^https?:\/\//i.test(url)) continue;
      const publishedAt = date && !Number.isNaN(Date.parse(date)) ? new Date(date).toISOString() : null;
      if (!publishedAt || Date.now() - Date.parse(publishedAt) > 48 * 60 * 60 * 1000) continue;
      if (/погиб|пожар|дтп|авари|мошенн|crime|weather/i.test(title)) continue;
      items.push({ id: url, title, summary, url, sourceLabel: source.label, publishedAt });
    }
  } catch (e) { console.warn("Feed failed:", source.label, e.message); }
}
const normalize = s => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const unique = [];
for (const item of items.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))) {
  const title = normalize(item.title);
  if (unique.some(x => normalize(x.title) === title)) continue;
  unique.push(item);
}
const result = unique.slice(0, 80);
const target = path.resolve("public/news-feed.json");
await fs.mkdir(path.dirname(target), { recursive: true });
await fs.writeFile(target, JSON.stringify({ updatedAt: new Date().toISOString(), items: result }, null, 2) + "\n");
console.log("Collected fresh automotive leads:", result.length, "from", feeds.length, "RSS searches");
if (!result.length) process.exitCode = 1;
