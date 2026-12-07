import fs from "node:fs/promises";
import path from "node:path";

const feeds = [
  { label: "Автомобильные новости", url: "https://news.google.com/rss/search?q=автомобили+автопром+новинки+when:7d&hl=ru&gl=RU&ceid=RU:ru" },
  { label: "Новости электромобилей", url: "https://news.google.com/rss/search?q=электромобили+автопроизводители+when:7d&hl=ru&gl=RU&ceid=RU:ru" },
  { label: "Мировой автопром", url: "https://news.google.com/rss/search?q=автопроизводители+премьера+автомобиля+when:7d&hl=ru&gl=RU&ceid=RU:ru" }
];

const decode = value => String(value || "")
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ")
  .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const getTag = (xml, name) => {
  const match = xml.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i"));
  return match ? decode(match[1]) : "";
};

const rawItems = [];
for (const feed of feeds) {
  try {
    const response = await fetch(feed.url, {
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
      if (!publishedAt || Date.now() - Date.parse(publishedAt) > 36 * 60 * 60 * 1000) continue;
      if (/подожг|погиб|авари|дтп|мошенн/i.test(title)) continue;
      rawItems.push({ id: url, title, summary, url, sourceLabel: feed.label, publishedAt });
    }
  } catch (error) {
    console.warn("News feed failed:", feed.label, error.message);
  }
}

const unique = [...new Map(rawItems.map(item => [item.url, item])).values()]
  .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  .slice(0, 30);

const target = path.resolve("public/news-feed.json");
await fs.mkdir(path.dirname(target), { recursive: true });
await fs.writeFile(target, JSON.stringify({ updatedAt: new Date().toISOString(), items: unique }, null, 2) + "\n");
console.log("Fresh automotive news leads collected:", unique.length);
if (!unique.length) process.exitCode = 1;
