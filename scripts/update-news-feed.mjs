import fs from "node:fs/promises";
import path from "node:path";

const feeds = [
  { label: "Автомобильные новости", url: "https://news.google.com/rss/search?q=автомобили+автопром+новинки+when:7d&hl=ru&gl=RU&ceid=RU:ru" },
  { label: "Новости электромобилей", url: "https://news.google.com/rss/search?q=электромобили+автопроизводители+when:7d&hl=ru&gl=RU&ceid=RU:ru" }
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
const meta = (html, key) => {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp('<meta[^>]+property=["\\']' + escaped + '["\\'][^>]+content=["\\']([^"\\']+)["\\']', "i"),
    new RegExp('<meta[^>]+content=["\\']([^"\\']+)["\\'][^>]+property=["\\']' + escaped + '["\\']', "i"),
    new RegExp('<meta[^>]+name=["\\']' + escaped + '["\\'][^>]+content=["\\']([^"\\']+)["\\']', "i")
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return decode(match[1]);
  }
  return "";
};
const enrich = async item => {
  try {
    const response = await fetch(item.url, {
      redirect: "follow",
      headers: { "user-agent": "Mozilla/5.0 (compatible; AUTO_RAZBOR/1.0)", "accept": "text/html" },
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error("article HTTP " + response.status);
    const html = await response.text();
    const imageUrl = meta(html, "og:image") || meta(html, "twitter:image");
    const description = meta(html, "og:description") || meta(html, "description") || item.summary;
    const title = meta(html, "og:title") || item.title;
    if (!imageUrl || !/^https:\/\//i.test(imageUrl)) return null;
    return { ...item, title: title.slice(0, 220), summary: description.slice(0, 700), imageUrl };
  } catch (error) {
    console.warn("Article enrichment failed:", item.title, error.message);
    return null;
  }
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
      if (publishedAt && Date.now() - Date.parse(publishedAt) > 36 * 60 * 60 * 1000) continue;
      if (/подожг|погиб|авари|дтп|мошенн/i.test(title)) continue;
      rawItems.push({ id: url, title, summary, url, sourceLabel: feed.label, publishedAt });
    }
  } catch (error) {
    console.warn("News feed failed:", feed.label, error.message);
  }
}

const unique = [...new Map(rawItems.map(item => [item.url, item])).values()]
  .sort((a, b) => (Date.parse(b.publishedAt || 0) || 0) - (Date.parse(a.publishedAt || 0) || 0))
  .slice(0, 24);

const enriched = [];
for (const item of unique) {
  const result = await enrich(item);
  if (result) enriched.push(result);
  if (enriched.length >= 16) break;
}
const target = path.resolve("public/news-feed.json");
await fs.mkdir(path.dirname(target), { recursive: true });
await fs.writeFile(target, JSON.stringify({ updatedAt: new Date().toISOString(), items: enriched }, null, 2) + "\n");
console.log("News feed updated with image-backed stories:", enriched.length);
if (!enriched.length) process.exitCode = 1;
