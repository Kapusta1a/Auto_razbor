import fs from "node:fs/promises";
import path from "node:path";

// Russian and international automotive creators. Public YouTube Atom feeds.
const channels = [
  // Russian-speaking
  { id: "UChfxDWfcygcggdWKblriXOQ", label: "Александр Михельсон TV", category: "Обзоры" },
  { id: "UCaw90UeD80AuH0ZJXL3yxHw", label: "Дром", category: "Тест-драйвы" },
  { id: "UCqbqVFErhI8HbqSerYFIn7Q", label: "Авторевю", category: "Тест-драйвы" },
  { id: "UC0lT9K8Wfuc1KPqm6YjRf1A", label: "AcademeG", category: "Обзоры и проекты" },
  { id: "UC9XJvt8OT-9_8QHDBdqocaw", label: "Жекич Дубровский", category: "Автопроекты" },
  { id: "UCXWNExSw2KO7e0xCziQly0A", label: "Клубный сервис", category: "Ремонт и надёжность" },
  { id: "UCuWhsa1VzH2CB20aBmCmxQw", label: "Ivan Zenkevich PRO Cars", category: "Обзоры и история" },
  { id: "UCwd0QUcZSa5iGjt-v8z5w2g", label: "Лиса Рулит", category: "Покупка и тест-драйвы" },
  { id: "UCLlSts9lJLf90vFFNx7le4w", label: "Максим Шелков", category: "Проверка автомобилей" },

  // International: reviews, comparisons, engineering, repairs and car culture
  { handle: "@carwow", label: "carwow", category: "Сравнения и тест-драйвы", region: "UK" },
  { handle: "@TopGear", label: "Top Gear", category: "Обзоры и автокультура", region: "UK" },
  { handle: "@DougDeMuro", label: "Doug DeMuro", category: "Обзоры автомобилей", region: "USA" },
  { handle: "@Donut", label: "Donut", category: "Автокультура и проекты", region: "USA" },
  { handle: "@ChrisFix", label: "ChrisFix", category: "Ремонт своими руками", region: "USA" },
  { handle: "@EngineeringExplained", label: "Engineering Explained", category: "Техника и двигатели", region: "USA" },
  { handle: "@throttlehouse", label: "Throttle House", category: "Сравнения и тест-драйвы", region: "Canada" },
  { handle: "@TheStraightPipes", label: "TheStraightPipes", category: "Тест-драйвы", region: "Canada" },
  { handle: "@savagegeese", label: "savagegeese", category: "Техника и подробные обзоры", region: "USA" },
  { handle: "@Hagerty", label: "Hagerty", category: "Классика и автоспорт", region: "USA" },
  { handle: "@JayLenosGarage", label: "Jay Leno's Garage", category: "Коллекционные автомобили", region: "USA" },
  { handle: "@Shmee150", label: "Shmee150", category: "Суперкары и автошоу", region: "UK" },
  { handle: "@SupercarBlondie", label: "Supercar Blondie", category: "Суперкары и новинки", region: "Global" },
  { handle: "@AutoTopNL", label: "AutoTopNL", category: "Разгон и тесты", region: "Netherlands" },
  { handle: "@TheSmokingTire", label: "The Smoking Tire", category: "Тест-драйвы", region: "USA" },
  { handle: "@HarrysGarage", label: "Harry's Garage", category: "Обзоры и классика", region: "UK" },
  { handle: "@MatArmstrong", label: "Mat Armstrong", category: "Восстановление автомобилей", region: "UK" },
  { handle: "@M539Restorations", label: "M539 Restorations", category: "Ремонт BMW", region: "Germany" },
  { handle: "@carthrottle", label: "Car Throttle", category: "Автокультура", region: "UK" },
  { handle: "@MotorTrend", label: "MotorTrend", category: "Обзоры и автоспорт", region: "USA" },
  { handle: "@Autocar", label: "Autocar", category: "Автомобильные новости и тесты", region: "UK" },
  { handle: "@ScottyKilmer", label: "Scotty Kilmer", category: "Советы по обслуживанию", region: "USA" },
  { handle: "@WhistlinDiesel", label: "WhistlinDiesel", category: "Автоэксперименты", region: "USA" },
  { handle: "@CleetusM", label: "Cleetus McFarland", category: "Драг и автоспорт", region: "USA" },
  { handle: "@MightyCarMods", label: "Mighty Car Mods", category: "Тюнинг и проекты", region: "Australia" },
  { handle: "@TheDetailGeek", label: "The Detail Geek", category: "Детейлинг", region: "Canada" },
  { handle: "@MatArmstrongbmx", label: "Mat Armstrong", category: "Восстановление автомобилей", region: "UK" },
  { handle: "@ProjectFarm", label: "Project Farm", category: "Сравнение инструментов и авто-товаров", region: "USA" },
  { handle: "@TheStradman", label: "TheStradman", category: "Суперкары", region: "USA" }
];

const decode = s => String(s || "")
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">").trim();

const tag = (xml, name) => {
  const re = new RegExp("<(?:[\\w-]+:)?" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?" + name + ">", "i");
  const match = xml.match(re);
  return match ? decode(match[1]) : "";
};

async function resolveChannelId(handle) {
  const response = await fetch("https://www.youtube.com/" + handle, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; AUTO_RAZBOR/1.0)" },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error("Channel page HTTP " + response.status);
  const html = await response.text();
  const match = html.match(/"channelId":"(UC[\w-]{20,})"/) ||
    html.match(/"externalId":"(UC[\w-]{20,})"/) ||
    html.match(/<meta itemprop="channelId" content="(UC[\w-]{20,})"/);
  if (!match) throw new Error("Could not resolve channel ID for " + handle);
  return match[1];
}

const items = [];
const maxAgeMs = 45 * 24 * 60 * 60 * 1000;
let activeChannels = 0;

for (const channel of channels) {
  try {
    const channelId = channel.id || await resolveChannelId(channel.handle);
    const url = "https://www.youtube.com/feeds/videos.xml?channel_id=" + encodeURIComponent(channelId);
    const response = await fetch(url, {
      headers: {
        "user-agent": "AUTO_RAZBOR-VideoFeed/1.0",
        "accept": "application/atom+xml, application/xml, text/xml"
      },
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw new Error("Feed HTTP " + response.status);
    activeChannels++;

    const xml = await response.text();
    const entries = xml.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];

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
        region: channel.region || "Россия",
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
  .slice(0, 200);

const target = path.resolve("public/video-feed.json");
await fs.mkdir(path.dirname(target), { recursive: true });
await fs.writeFile(target, JSON.stringify({
  updatedAt: new Date().toISOString(),
  sourceChannels: activeChannels,
  configuredChannels: channels.length,
  items: unique
}, null, 2) + "\n");

console.log("Video feed updated:", unique.length, "items from", activeChannels, "of", channels.length, "channels");
