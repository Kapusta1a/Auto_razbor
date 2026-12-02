import fs from "node:fs/promises";
import path from "node:path";

// Curated Russian-language automotive channels. YouTube Atom feeds are public.
const channels = [
  { id: "UChfxDWfcygcggdWKblriXOQ", label: "Александр Михельсон TV", category: "Обзоры" },
  { id: "UCaw90UeD80AuH0ZJXL3yxHw", label: "Дром", category: "Тест-драйвы" },
  { id: "UCqbqVFErhI8HbqSerYFIn7Q", label: "Авторевю", category: "Тест-драйвы" },
  { id: "UC0lT9K8Wfuc1KPqm6YjRf1A", label: "AcademeG", category: "Обзоры и проекты" },
  { id: "UC9XJvt8OT-9_8QHDBdqocaw", label: "Жекич Дубровский", category: "Автопроекты" },
  { id: "UCXWNExSw2KO7e0xCziQly0A", label: "Клубный сервис", category: "Ремонт и надёжность" },
  { id: "UCuWhsa1VzH2CB20aBmCmxQw", label: "Ivan Zenkevich PRO Cars", category: "Обзоры и история" },
  { id: "UCwd0QUcZSa5iGjt-v8z5w2g", label: "Лиса Рулит", category: "Покупка и тест-драйвы" },
  { id: "UCLlSts9lJLf90vFFNx7le4w", label: "Максим Шелков", category: "Проверка автомобилей" }
];

const decode = s => String(s || "")
  .replace(/<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>/g, "$1")
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">").trim();

const tag = (xml, name) => {
  const re = new RegExp("<(?:[\\w-]+:)?" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?" + name + ">", "i");
  const match = xml.match(re);
  return match ? decode(match[1]) : "";
};

const items = [];
const maxAgeMs = 45 * 24 * 60 * 60 * 1000;

for (const channel of channels) {
  try {
    const url = "https://www.youtube.com/feeds/videos.xml?channel_id=" + encodeURIComponent(channel.id);
    const response = await fetch(url, {
      headers: {
        "user-agent": "AUTO_RAZBOR-VideoFeed/1.0",
        "accept": "application/atom+xml, application/xml, text/xml"
      },
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw new Error("HTTP " + response.status);

    const xml = await response.text();
    const entries = xml.match(/<entry\\b[\\s\\S]*?<\\/entry>/gi) || [];

    for (const entry of entries) {
      const videoId = tag(entry, "videoId");
      const title = tag(entry, "title");
      const published = tag(entry, "published");
      const linkMatch = entry.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (!videoId || !title) continue;

      const publishedTime = published ? Date.parse(published) : NaN;
      if (Number.isFinite(publishedTime) && Date.now() - publishedTime > maxAgeMs) continue;

      const publishedAt = Number.isFinite(publishedTime) ? new Date(publishedTime).toISOString() : null;
      items.push({
        id: videoId,
        videoId,
        title,
        url: linkMatch ? decode(linkMatch[1]) : "https://www.youtube.com/watch?v=" + videoId,
        channel: channel.label,
        category: channel.category,
        publishedAt,
        thumbnail: "https://i.ytimg.com/vi/" + encodeURIComponent(videoId) + "/hqdefault.jpg"
      });
    }
  } catch (error) {
    console.warn("Video feed failed:", channel.label, error?.message || String(error));
  }
}

const unique = [...new Map(items.map(item => [item.videoId, item])).values()]
  .sort((a, b) => (Date.parse(b.publishedAt || 0) || 0) - (Date.parse(a.publishedAt || 0) || 0))
  .slice(0, 100);

const target = path.resolve("public/video-feed.json");
await fs.mkdir(path.dirname(target), { recursive: true });
await fs.writeFile(target, JSON.stringify({
  updatedAt: new Date().toISOString(),
  sourceChannels: channels.length,
  items: unique
}, null, 2) + "\\n");

console.log("Video feed updated:", unique.length, "items from", channels.length, "channels");
