import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import pg from "pg";
import { fileURLToPath } from "node:url";
import { normalizeNhtsaVinResult } from "./lib/nhtsa-specs.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const BOT_TOKEN = process.env.BOT_TOKEN || "";
const PUBLIC_URL = (process.env.RENDER_EXTERNAL_URL || "").replace(/\/$/, "");
const WEBAPP_URL = process.env.WEBAPP_URL || PUBLIC_URL;
// Keep private-channel invite links in Render environment variables, never in public source.
const TELEGRAM_CHANNEL_URL = process.env.TELEGRAM_CHANNEL_URL || "";
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET || "";
const MAX_AGE = Number(process.env.INIT_DATA_MAX_AGE || 86400);
const DATABASE_URL = process.env.DATABASE_URL || "";
const PRO_PRICE_STARS = Math.max(1, Math.min(10000, Number.parseInt(process.env.PRO_PRICE_STARS || "100", 10) || 100));
const PRO_SUBSCRIPTION_PERIOD = 30 * 24 * 60 * 60;
const db = DATABASE_URL ? new pg.Pool({ connectionString: DATABASE_URL, ssl: DATABASE_URL.includes("localhost") ? false : { rejectUnauthorized: false } }) : null;
let paymentSchemaPromise = null;

function stripTrailingSlashes(value) {
  let result = String(value || "").trim();
  while (result.endsWith("/")) result = result.slice(0, -1);
  return result;
}
const CORS_ALLOWED_ORIGINS = new Set(
  (process.env.CORS_ALLOWED_ORIGINS || "https://kapusta1a.github.io")
    .split(",").map(stripTrailingSlashes).filter(Boolean)
);
function applyCors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return;
  const normalized = stripTrailingSlashes(origin);
  if (normalized !== PUBLIC_URL && !CORS_ALLOWED_ORIGINS.has(normalized)) return;
  res.setHeader("Access-Control-Allow-Origin", normalized);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "600");
}

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || "";
const ADMIN_SESSION_TTL = 8 * 60 * 60;
const adminLoginAttempts = new Map();

function signAdminSession(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", ADMIN_SESSION_SECRET).update(data).digest("base64url");
  return data + "." + signature;
}
function validAdminSession(req) {
  if (!ADMIN_SESSION_SECRET) return false;
  const cookie = (req.headers.cookie || "").split(";").map(v => v.trim()).find(v => v.startsWith("ar_admin="));
  if (!cookie) return false;
  const token = cookie.slice("ar_admin=".length);
  const [data, signature] = token.split(".");
  if (!data || !signature) return false;
  const expected = crypto.createHmac("sha256", ADMIN_SESSION_SECRET).update(data).digest();
  let actual;
  try { actual = Buffer.from(signature, "base64url"); } catch { return false; }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return false;
  try {
    const payload = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    return payload.role === "admin" && Number.isFinite(payload.exp) && payload.exp > Date.now() / 1000;
  } catch { return false; }
}
function adminCookie(req, value, maxAge) {
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  return "ar_admin=" + value + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=" + maxAge + secure;
}
function requireAdmin(req, res) {
  if (validAdminSession(req)) return true;
  json(res, 401, { error: "Требуется вход администратора" });
  return false;
}
function validateCatalogForSave(catalog) {
  if (!catalog || ![1, 2].includes(catalog.schemaVersion) || !Array.isArray(catalog.brands)) return "Неверный формат каталога";
  if (catalog.brands.length > 1000) return "Слишком много марок";
  const ids = new Set();
  const check = (item, type) => {
    if (!item || typeof item.id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.id)) return type + ": неверный ID";
    if (ids.has(item.id)) return "Повторяется ID: " + item.id;
    ids.add(item.id);
    return "";
  };
  for (const brand of catalog.brands) {
    const error = check(brand, "Марка");
    if (error) return error;
    if (!brand.name || !brand.country || !Array.isArray(brand.models)) return "У марки нужны название, страна и список моделей";
    for (const model of brand.models) {
      const error = check(model, "Модель");
      if (error) return error;
      if (!model.name || !Array.isArray(model.generations)) return "У модели нужны название и список поколений";
      for (const gen of model.generations) {
        const error = check(gen, "Поколение");
        if (error) return error;
        if (!gen.code || !gen.years || !Array.isArray(gen.markets)) return "У поколения нужны код, годы и список рынков";
        if (gen.images != null && !Array.isArray(gen.images)) return "Фотографии должны быть списком";
        if (gen.specifications != null && !Array.isArray(gen.specifications)) return "Характеристики должны быть списком";
      }
    }
  }
  return "";
}
async function saveAdminCatalog(catalog) {
  const error = validateCatalogForSave(catalog);
  if (error) throw new Error(error);
  const target = path.resolve(process.env.CATALOG_FILE || path.join(ROOT, "data/catalog.seed.json"));
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  const temp = target + ".tmp";
  await fs.promises.writeFile(temp, JSON.stringify(catalog, null, 2) + "\n", "utf8");
  await fs.promises.rename(temp, target);
}

const nhtsaCache = new Map();
async function fetchNhtsa(pathname) {
  const cached = nhtsaCache.get(pathname);
  if (cached && cached.expiresAt > Date.now()) return cached.data;
  const response = await fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/${pathname}`, {
    headers: { "accept": "application/json" },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error(`NHTSA vPIC вернул HTTP ${response.status}`);
  const data = await response.json();
  if (!data || !Array.isArray(data.Results)) throw new Error("NHTSA vPIC вернул неожиданный формат");
  nhtsaCache.set(pathname, { data, expiresAt: Date.now() + 60 * 60 * 1000 });
  return data;
}

const AUTORU_API_TOKEN = process.env.AUTORU_API_TOKEN || "";
const AUTORU_DATA_USAGE_APPROVED = process.env.AUTORU_DATA_USAGE_APPROVED === "true";

async function fetchAutoRuBreadcrumbs(lookups) {
  if (!AUTORU_API_TOKEN) throw new Error("На сервере не задан AUTORU_API_TOKEN");
  if (!AUTORU_DATA_USAGE_APPROVED) throw new Error("Синхронизация отключена: сначала получите письменное разрешение Auto.ru на нужный сценарий использования данных");
  const url = new URL("https://apiauto.ru/1.0/search/cars/breadcrumbs");
  for (const lookup of lookups) url.searchParams.append("bc_lookup", lookup);
  const response = await fetch(url, {
    headers: { "x-authorization": AUTORU_API_TOKEN, "accept": "application/json" },
    signal: AbortSignal.timeout(20000)
  });
  if (response.status === 429) throw new Error("Auto.ru ограничил частоту запросов (HTTP 429). Повторите позже.");
  if (!response.ok) throw new Error(`Auto.ru API вернул HTTP ${response.status}`);
  const data = await response.json();
  if (!data || !Array.isArray(data.breadcrumbs)) throw new Error("Auto.ru вернул неожиданный формат каталога");
  return data;
}

function summarizeAutoRuBreadcrumbs(data) {
  return {
    status: data.status || "ok",
    levels: data.breadcrumbs.map(item => ({
      level: item.meta_level || "UNKNOWN",
      count: Array.isArray(item.entities) ? item.entities.length : 0,
      examples: (item.entities || []).slice(0, 5).map(entity => ({
        id: entity.id || null,
        name: entity.name || entity.tech_params?.human_name || null,
        years: entity.super_gen ? {
          from: entity.super_gen.year_from || null,
          to: entity.super_gen.year_to || null
        } : null,
        technicalParameters: entity.tech_params ? {
          engineType: entity.tech_params.engine_type || null,
          displacementCc: entity.tech_params.displacement || null,
          drive: entity.tech_params.gear_type || null,
          transmission: entity.tech_params.transmission || null,
          powerHp: entity.tech_params.power || null,
          yearFrom: entity.tech_params.year_start || null,
          yearTo: entity.tech_params.year_stop || null,
          displayName: entity.tech_params.human_name || null
        } : null
      }))
    }))
  };
}

function stripPremiumContent(catalog) {
  for (const brand of catalog.brands || []) {
    for (const model of brand.models || []) {
      for (const generation of model.generations || []) delete generation.premiumContent;
    }
  }
  return catalog;
}

async function loadCatalogFromDisk() {
  const seedPath = path.resolve(ROOT, "data/catalog.seed.json");
  const target = path.resolve(process.env.CATALOG_FILE || seedPath);
  let catalog;
  try {
    catalog = JSON.parse(await fs.promises.readFile(target, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" || target === seedPath) throw error;
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    try {
      await fs.promises.copyFile(seedPath, target, fs.constants.COPYFILE_EXCL);
    } catch (copyError) {
      if (copyError.code !== "EEXIST") throw copyError;
    }
    catalog = JSON.parse(await fs.promises.readFile(target, "utf8"));
  }

  const enrichmentPath = path.resolve(ROOT, "data/catalog.enrichment.json");
  try {
    const enrichment = JSON.parse(await fs.promises.readFile(enrichmentPath, "utf8"));
    const patches = new Map((enrichment.generations || []).map(item => [item.id, item]));
    for (const brand of catalog.brands || []) {
      for (const model of brand.models || []) {
        for (const generation of model.generations || []) {
          const patch = patches.get(generation.id);
          if (patch) Object.assign(generation, patch);
        }
      }
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return catalog;
}


const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

async function readBody(req, limit = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("Request body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function validateInitData(initData) {
  const reject = reason => {
    console.warn("Telegram initData rejected:", reason);
    return null;
  };
  if (!BOT_TOKEN) return reject("BOT_TOKEN is missing");
  if (typeof initData !== "string" || !initData) return reject("initData is empty");
  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  if (!receivedHash || !/^[a-f0-9]{64}$/i.test(receivedHash)) return reject("hash is missing or malformed");
  // Bot-token HMAC validation excludes only `hash`; `signature` remains in the check string.
  params.delete("hash");
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  const expected = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest();
  const actual = Buffer.from(receivedHash, "hex");
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return reject("hash mismatch; check that BOT_TOKEN belongs to the launching bot");
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate)) return reject("auth_date is invalid");
  if (authDate > Date.now() / 1000 + 60) return reject("auth_date is in the future");
  if (Date.now() / 1000 - authDate > MAX_AGE) return reject("initData has expired");
  try {
    const user = JSON.parse(params.get("user") || "null");
    if (!user || !Number.isSafeInteger(user.id)) return reject("Telegram user is missing or invalid");
    return { id: user.id, first_name: user.first_name || "", username: user.username || null, auth_date: authDate };
  } catch {
    return reject("user JSON is malformed");
  }
}

async function telegram(method, payload) {
  if (!BOT_TOKEN) throw new Error("BOT_TOKEN is not configured");
  const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.description || `Telegram API error: ${method}`);
  return result.result;
}
 
async function ensurePaymentsSchema() {
  if (!db) throw new Error("Платёжная база не настроена: добавьте DATABASE_URL в Render");
  if (!paymentSchemaPromise) {
    paymentSchemaPromise = db.query(`
      CREATE TABLE IF NOT EXISTS arpro_subscriptions (
        user_id BIGINT PRIMARY KEY,
        expires_at TIMESTAMPTZ NOT NULL,
        last_payment_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_charge_id TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS arpro_payments (
        charge_id TEXT PRIMARY KEY,
        user_id BIGINT NOT NULL,
        amount_stars INTEGER NOT NULL,
        currency TEXT NOT NULL,
        invoice_payload TEXT NOT NULL,
        subscription_until TIMESTAMPTZ,
        is_recurring BOOLEAN NOT NULL DEFAULT FALSE,
        is_first_recurring BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS arpro_payments_user_id_idx ON arpro_payments(user_id);
      CREATE TABLE IF NOT EXISTS arpro_generation_content (
        generation_id TEXT PRIMARY KEY,
        content JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  }
  await paymentSchemaPromise;
}

function createProPayload(userId, amount) {
  const base = `arpro1:${userId}:${amount}:${crypto.randomBytes(12).toString("hex")}`;
  const signature = crypto.createHmac("sha256", BOT_TOKEN).update(base).digest("hex");
  return `${base}:${signature}`;
}

function verifyProPayload(payload, userId, amount) {
  if (typeof payload !== "string") return false;
  const match = payload.match(/^arpro1:(\d+):(\d+):([a-f0-9]{24}):([a-f0-9]{64})$/);
  if (!match || match[1] !== String(userId) || Number(match[2]) !== Number(amount)) return false;
  const base = payload.split(":").slice(0, 4).join(":");
  const expected = crypto.createHmac("sha256", BOT_TOKEN).update(base).digest();
  const actual = Buffer.from(match[4], "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function getProStatus(userId) {
  await ensurePaymentsSchema();
  const result = await db.query("SELECT expires_at FROM arpro_subscriptions WHERE user_id = $1", [String(userId)]);
  const expiresAt = result.rows[0]?.expires_at || null;
  const active = Boolean(expiresAt && new Date(expiresAt).getTime() > Date.now());
  return { active, expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null, priceStars: PRO_PRICE_STARS, periodDays: 30 };
}

async function saveSuccessfulProPayment(message) {
  const payment = message?.successful_payment;
  const userId = message?.from?.id;
  if (!payment || !Number.isSafeInteger(userId)) return false;
  if (payment.currency !== "XTR" || !verifyProPayload(payment.invoice_payload, userId, payment.total_amount)) {
    console.error("Rejected unverified AUTO_RAZBOR PRO payment update", { userId, currency: payment.currency });
    return false;
  }
  const chargeId = String(payment.telegram_payment_charge_id || "");
  if (!chargeId) throw new Error("Telegram payment is missing telegram_payment_charge_id");
  await ensurePaymentsSchema();
  const expirySeconds = Number(payment.subscription_expiration_date);
  const expiresAt = Number.isFinite(expirySeconds) && expirySeconds > 0
    ? new Date(expirySeconds * 1000)
    : new Date(Date.now() + PRO_SUBSCRIPTION_PERIOD * 1000);
  const client = await db.connect();
  let inserted = false;
  try {
    await client.query("BEGIN");
    const paymentInsert = await client.query(
      `INSERT INTO arpro_payments
        (charge_id, user_id, amount_stars, currency, invoice_payload, subscription_until, is_recurring, is_first_recurring)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (charge_id) DO NOTHING
       RETURNING charge_id`,
      [chargeId, String(userId), payment.total_amount, payment.currency, payment.invoice_payload, expiresAt,
        Boolean(payment.is_recurring), Boolean(payment.is_first_recurring)]
    );
    inserted = paymentInsert.rowCount > 0;
    if (inserted) {
      await client.query(
        `INSERT INTO arpro_subscriptions (user_id, expires_at, last_payment_at, last_charge_id, updated_at)
         VALUES ($1,$2,NOW(),$3,NOW())
         ON CONFLICT (user_id) DO UPDATE SET
           expires_at = GREATEST(arpro_subscriptions.expires_at, EXCLUDED.expires_at),
           last_payment_at = NOW(),
           last_charge_id = EXCLUDED.last_charge_id,
           updated_at = NOW()`,
        [String(userId), expiresAt, chargeId]
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  if (inserted && message.chat?.id) {
    await telegram("sendMessage", {
      chat_id: message.chat.id,
      text: "⭐ Оплата AUTO_RAZBOR PRO получена! Доступ к экспертным разборам активирован. Приятного пользования!"
    });
  }
  return inserted;
}

async function answerProPreCheckout(query) {
  let ok = false;
  let errorMessage = "Не удалось проверить подписку. Попробуйте позже.";
  try {
    if (query.currency === "XTR" && verifyProPayload(query.invoice_payload, query.from?.id, query.total_amount)) {
      await ensurePaymentsSchema();
      ok = true;
    } else {
      errorMessage = "Счёт AUTO_RAZBOR PRO недействителен.";
    }
  } catch (error) {
    errorMessage = "Оплата временно недоступна. Попробуйте позже.";
    console.error("PRO pre-checkout validation failed:", error.message);
  }
  await telegram("answerPreCheckoutQuery", {
    pre_checkout_query_id: query.id,
    ok,
    ...(!ok ? { error_message: errorMessage } : {})
  });
}


async function handleWebhook(req, res) {
  if (!WEBHOOK_SECRET || req.headers["x-telegram-bot-api-secret-token"] !== WEBHOOK_SECRET) {
    return json(res, 403, { ok: false });
  }
  const update = JSON.parse(await readBody(req));
  if (update.pre_checkout_query) {
    await answerProPreCheckout(update.pre_checkout_query);
    return json(res, 200, { ok: true });
  }
  const channelPost = update.channel_post;
  if (channelPost?.chat?.type === "channel") {
    console.log("AUTO_RAZBOR channel ID detected:", channelPost.chat.id);
    return json(res, 200, { ok: true });
  }
  const message = update.message;
  if (message?.successful_payment) {
    await saveSuccessfulProPayment(message);
    return json(res, 200, { ok: true });
  }
  const chatId = message?.chat?.id;
  const text = message?.text || "";
  if (chatId && /^\/start(?:\s|$)/.test(text)) {
    const rows = [];
    if (WEBAPP_URL) rows.push([{ text: "🚘 Открыть AUTO_RAZBOR", web_app: { url: WEBAPP_URL } }]);
    if (TELEGRAM_CHANNEL_URL) rows.push([{ text: "📢 Наш Telegram-канал", url: TELEGRAM_CHANNEL_URL }]);
    const keyboard = rows.length ? { inline_keyboard: rows } : undefined;
    await telegram("sendMessage", {
      chat_id: chatId,
      text: "Добро пожаловать в AUTO_RAZBOR! 🚘\\n\\nЗдесь ты найдёшь марки, модели, поколения, характеристики и экспертные разборы автомобилей. Подписывайся на наш канал, чтобы не пропускать автомобильные новости!",
      ...(keyboard ? { reply_markup: keyboard } : {})
    });
  } else if (chatId && text === "/help") {
    const rows = [];
    if (WEBAPP_URL) rows.push([{ text: "🚘 Открыть AUTO_RAZBOR", web_app: { url: WEBAPP_URL } }]);
    if (TELEGRAM_CHANNEL_URL) rows.push([{ text: "📢 Наш Telegram-канал", url: TELEGRAM_CHANNEL_URL }]);
    await telegram("sendMessage", {
      chat_id: chatId,
      text: "Используй кнопки ниже, чтобы открыть автомобильную энциклопедию или перейти в наш канал.",
      ...(rows.length ? { reply_markup: { inline_keyboard: rows } } : {})
    });
  } else if (chatId && text === "/terms") {
    await telegram("sendMessage", { chat_id: chatId, text: "AUTO_RAZBOR PRO предоставляет доступ к экспертным материалам на 30 дней за указанное в счёте количество Telegram Stars. Подписка автоматически продлевается каждые 30 дней, пока её не отменить в настройках Telegram. Цифровой доступ предоставляется после подтверждения успешного платежа. По вопросам условий и возврата: /paysupport." });
  } else if (chatId && text.startsWith("/paysupport")) {
    const supportChatId = process.env.PAYMENTS_SUPPORT_CHAT_ID || "";
    if (supportChatId) {
      await telegram("sendMessage", { chat_id: supportChatId, text: "Запрос поддержки AUTO_RAZBOR PRO от пользователя Telegram ID " + message.from.id });
      await telegram("forwardMessage", { chat_id: supportChatId, from_chat_id: chatId, message_id: message.message_id });
      await telegram("sendMessage", { chat_id: chatId, text: "Запрос передан в поддержку. Не отправляйте коды входа, пароли или данные банковских карт." });
    } else {
      await telegram("sendMessage", { chat_id: chatId, text: "Поддержка платежей пока не настроена владельцем AUTO_RAZBOR. Пожалуйста, попробуйте позже. Не отправляйте коды входа или пароли." });
    }
  }
  json(res, 200, { ok: true });
}

async function serveStatic(req, res, pathname) {
  const requested = pathname === "/" ? "/index.html" : pathname;
  const file = path.resolve(ROOT, "public", "." + requested);
  const base = path.resolve(ROOT, "public");
  if (!file.startsWith(base + path.sep)) return json(res, 403, { error: "Forbidden" });
  try {
    const body = await fs.promises.readFile(file);
    const ext = path.extname(file);
    const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };
    res.writeHead(200, { "content-type": types[ext] || "application/octet-stream", "x-content-type-options": "nosniff" });
    res.end(body);
  } catch {
    json(res, 404, { error: "Not found" });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    applyCors(req, res);
    if (req.method === "OPTIONS") { res.writeHead(204, { "cache-control": "no-store" }); return res.end(); }
    if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { ok: true, app: "AUTO_RAZBOR" });
    if (req.method === "GET" && url.pathname === "/api/catalog") {
      const catalog = await loadCatalogFromDisk();
      return json(res, 200, stripPremiumContent(catalog));
    }
    if (req.method === "POST" && url.pathname === "/api/admin/login") {
      if (!ADMIN_PASSWORD || !ADMIN_SESSION_SECRET) return json(res, 503, { error: "Админ-доступ не настроен на сервере" });
      const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket.remoteAddress || "unknown";
      const attempt = adminLoginAttempts.get(ip) || { count: 0, until: 0 };
      if (attempt.until > Date.now() && attempt.count >= 8) return json(res, 429, { error: "Слишком много попыток. Попробуйте через 15 минут." });
      const body = JSON.parse(await readBody(req, 8 * 1024));
      const supplied = Buffer.from(String(body.password || ""));
      const expected = Buffer.from(ADMIN_PASSWORD);
      const valid = supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
      if (!valid) {
        const next = attempt.until > Date.now() ? attempt : { count: 0, until: Date.now() + 15 * 60 * 1000 };
        next.count++;
        adminLoginAttempts.set(ip, next);
        return json(res, 401, { error: "Неверный пароль" });
      }
      adminLoginAttempts.delete(ip);
      const token = signAdminSession({ role: "admin", exp: Math.floor(Date.now() / 1000) + ADMIN_SESSION_TTL });
      res.setHeader("Set-Cookie", adminCookie(req, token, ADMIN_SESSION_TTL));
      return json(res, 200, { ok: true, expiresIn: ADMIN_SESSION_TTL });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/logout") {
      res.setHeader("Set-Cookie", adminCookie(req, "", 0));
      return json(res, 200, { ok: true });
    }
    if (req.method === "GET" && url.pathname === "/api/admin/session") {
      return json(res, 200, { authenticated: validAdminSession(req), configured: Boolean(ADMIN_PASSWORD && ADMIN_SESSION_SECRET) });
    }
    if (req.method === "GET" && url.pathname === "/api/admin/integrations/nhtsa/makes") {
      if (!requireAdmin(req, res)) return;
      const data = await fetchNhtsa("GetAllMakes?format=json");
      const makes = data.Results.map(item => ({
        id: item.Make_ID ?? null,
        name: item.Make_Name || null
      })).filter(item => item.name);
      return json(res, 200, { source: "NHTSA vPIC", count: makes.length, makes });
    }
    if (req.method === "GET" && url.pathname === "/api/admin/integrations/nhtsa/models") {
      if (!requireAdmin(req, res)) return;
      const make = String(url.searchParams.get("make") || "").trim();
      if (!make || make.length > 100) return json(res, 400, { error: "Укажите марку в параметре make" });
      const data = await fetchNhtsa(`GetModelsForMake/${encodeURIComponent(make)}?format=json`);
      const models = data.Results.map(item => ({
        id: item.Model_ID ?? null,
        name: item.Model_Name || null
      })).filter(item => item.name);
      return json(res, 200, { source: "NHTSA vPIC", make, count: models.length, models });
    }
    if (req.method === "GET" && url.pathname === "/api/admin/integrations/nhtsa/models-by-year") {
      if (!requireAdmin(req, res)) return;
      const makeId = Number(url.searchParams.get("makeId"));
      const year = Number(url.searchParams.get("year"));
      if (!Number.isInteger(makeId) || makeId <= 0) return json(res, 400, { error: "Укажите корректный makeId" });
      if (!Number.isInteger(year) || year < 1996 || year > new Date().getFullYear() + 2) {
        return json(res, 400, { error: "Год должен быть от 1996 до текущего года + 2" });
      }
      const data = await fetchNhtsa(`GetModelsForMakeIdYear/makeId/${makeId}/modelyear/${year}?format=json`);
      const models = data.Results.map(item => ({
        id: item.Model_ID ?? null,
        name: item.Model_Name || null,
        vehicleType: item.VehicleTypeName || null
      })).filter(item => item.name);
      return json(res, 200, { source: "NHTSA vPIC", market: "USA-focused", makeId, year, count: models.length, models });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/integrations/nhtsa/decode-vin") {
      if (!requireAdmin(req, res)) return;
      const body = JSON.parse(await readBody(req, 8 * 1024));
      const vin = String(body.vin || "").trim().toUpperCase();
      const year = Number(body.modelYear);
      if (!/^[A-HJ-NPR-Z0-9]{5,17}$/.test(vin)) return json(res, 400, { error: "VIN должен содержать от 5 до 17 допустимых символов" });
      if (!Number.isInteger(year) || year < 1981 || year > new Date().getFullYear() + 2) {
        return json(res, 400, { error: "Укажите корректный модельный год" });
      }
      const data = await fetchNhtsa(`DecodeVinValuesExtended/${encodeURIComponent(vin)}?format=json&modelyear=${year}`);
      const row = data.Results?.[0];
      if (!row) return json(res, 502, { error: "NHTSA не вернул результат декодирования" });
      const decoded = normalizeNhtsaVinResult(row, vin, year);
      return json(res, 200, {
        ...decoded,
        imported: false,
        note: "Это кандидат характеристик конкретного VIN. Он не добавлен в каталог автоматически: сначала проверьте соответствие поколения, рынка и комплектации."
      });
    }
    if (req.method === "GET" && url.pathname === "/api/admin/integrations/autoru/status") {
      if (!requireAdmin(req, res)) return;
      return json(res, 200, {
        provider: "Auto.ru",
        configured: Boolean(AUTORU_API_TOKEN),
        usageApproved: AUTORU_DATA_USAGE_APPROVED,
        ready: Boolean(AUTORU_API_TOKEN && AUTORU_DATA_USAGE_APPROVED),
        endpoint: "/1.0/search/cars/breadcrumbs",
        note: "Сначала проверка каталога; автоматическая запись в базу будет включаться только после проверки разрешений и сопоставления данных."
      });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/integrations/autoru/preview") {
      if (!requireAdmin(req, res)) return;
      const body = JSON.parse(await readBody(req, 16 * 1024));
      const lookups = Array.isArray(body.bcLookup) ? body.bcLookup : [];
      if (lookups.length > 10 || lookups.some(value => typeof value !== "string" || !value.trim() || value.length > 300)) {
        return json(res, 400, { error: "Передайте не более 10 корректных bcLookup идентификаторов или пустой список для списка марок" });
      }
      const data = await fetchAutoRuBreadcrumbs(lookups.map(value => value.trim()));
      return json(res, 200, {
        preview: summarizeAutoRuBreadcrumbs(data),
        imported: false,
        note: "Это предварительный просмотр. Данные и изображения ещё не записывались в AUTO_RAZBOR."
      });
    }
    if (req.method === "GET" && url.pathname === "/api/admin/catalog") {
      if (!requireAdmin(req, res)) return;
      const catalog = await loadCatalogFromDisk();
      return json(res, 200, catalog);
    }
    if (req.method === "PUT" && url.pathname === "/api/admin/catalog") {
      if (!requireAdmin(req, res)) return;
      const body = JSON.parse(await readBody(req, 80 * 1024 * 1024));
      await saveAdminCatalog(body);
      return json(res, 200, { ok: true, brands: body.brands.length });
    }
    if (req.method === "GET" && url.pathname === "/api/admin/premium-content") {
      if (!requireAdmin(req, res)) return;
      const generationId = String(url.searchParams.get("generationId") || "");
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(generationId)) return json(res, 400, { error: "Укажите корректный generationId" });
      await ensurePaymentsSchema();
      const result = await db.query("SELECT content, updated_at FROM arpro_generation_content WHERE generation_id = $1", [generationId]);
      return json(res, 200, { generationId, premiumContent: result.rows[0]?.content || {}, updatedAt: result.rows[0]?.updated_at || null });
    }
    if (req.method === "PUT" && url.pathname === "/api/admin/premium-content") {
      if (!requireAdmin(req, res)) return;
      const body = JSON.parse(await readBody(req, 128 * 1024));
      const generationId = String(body.generationId || "");
      const content = body.premiumContent;
      const allowedKeys = ["weaknesses", "bestEngines", "worstEngines", "pros", "cons", "buyingTips"];
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(generationId) || !content || typeof content !== "object" || Array.isArray(content)) {
        return json(res, 400, { error: "Неверный generationId или premiumContent" });
      }
      const clean = {};
      for (const key of allowedKeys) {
        const items = content[key] ?? [];
        if (!Array.isArray(items) || items.length > 100 || items.some(item => typeof item !== "string" || !item.trim() || item.length > 2000)) {
          return json(res, 400, { error: "Каждый раздел должен быть списком текстовых пунктов (до 100 пунктов по 2000 символов)" });
        }
        clean[key] = items.map(item => item.trim());
      }
      const catalog = await loadCatalogFromDisk();
      const exists = (catalog.brands || []).some(brand => (brand.models || []).some(model => (model.generations || []).some(item => item.id === generationId)));
      if (!exists) return json(res, 404, { error: "Поколение не найдено в каталоге" });
      await ensurePaymentsSchema();
      await db.query(
        `INSERT INTO arpro_generation_content (generation_id, content, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (generation_id) DO UPDATE SET content = EXCLUDED.content, updated_at = NOW()`,
        [generationId, JSON.stringify(clean)]
      );
      return json(res, 200, { ok: true, generationId });
    }
    if (req.method === "GET" && url.pathname === "/api/telegram/pro/config") {
      return json(res, 200, { priceStars: PRO_PRICE_STARS, periodDays: 30, currency: "XTR" });
    }
    if (req.method === "POST" && url.pathname === "/api/telegram/pro/status") {
      const body = JSON.parse(await readBody(req, 32 * 1024));
      const user = validateInitData(body.initData);
      if (!user) return json(res, 401, { error: "Откройте AUTO_RAZBOR через Telegram" });
      return json(res, 200, await getProStatus(user.id));
    }
    if (req.method === "POST" && url.pathname === "/api/telegram/pro/invoice") {
      const body = JSON.parse(await readBody(req, 32 * 1024));
      const user = validateInitData(body.initData);
      if (!user) return json(res, 401, { error: "Откройте AUTO_RAZBOR через Telegram" });
      await ensurePaymentsSchema();
      const payload = createProPayload(user.id, PRO_PRICE_STARS);
      const invoiceUrl = await telegram("createInvoiceLink", {
        title: "AUTO_RAZBOR PRO",
        description: "Полный доступ к экспертным разборам автомобилей на 30 дней. Подписка автоматически продлевается раз в месяц; её можно отменить в настройках Telegram.",
        payload,
        currency: "XTR",
        prices: [{ label: "AUTO_RAZBOR PRO · 30 дней", amount: PRO_PRICE_STARS }],
        subscription_period: PRO_SUBSCRIPTION_PERIOD
      });
      return json(res, 200, { invoiceUrl, priceStars: PRO_PRICE_STARS, periodDays: 30 });
    }
    if (req.method === "POST" && url.pathname === "/api/telegram/pro/generation") {
      const body = JSON.parse(await readBody(req, 32 * 1024));
      const user = validateInitData(body.initData);
      if (!user) return json(res, 401, { error: "Откройте AUTO_RAZBOR через Telegram" });
      const status = await getProStatus(user.id);
      if (!status.active) return json(res, 403, { error: "Активная подписка PRO не найдена" });
      const generationId = String(body.generationId || "");
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(generationId)) return json(res, 400, { error: "Неверный ID поколения" });
      const catalog = await loadCatalogFromDisk();
      const exists = (catalog.brands || []).some(brand => (brand.models || []).some(model => (model.generations || []).some(item => item.id === generationId)));
      if (!exists) return json(res, 404, { error: "Поколение не найдено" });
      const result = await db.query("SELECT content FROM arpro_generation_content WHERE generation_id = $1", [generationId]);
      return json(res, 200, { premiumContent: result.rows[0]?.content || {}, expiresAt: status.expiresAt });
    }
    if (req.method === "POST" && url.pathname === "/api/telegram/auth") {
      const body = JSON.parse(await readBody(req, 32 * 1024));
      const user = validateInitData(body.initData);
      return user ? json(res, 200, { ok: true, user }) : json(res, 401, { ok: false, error: "Invalid Telegram initData" });
    }
    if (req.method === "POST" && url.pathname === "/webhook") return await handleWebhook(req, res);
    if (req.method === "GET") return await serveStatic(req, res, url.pathname);
    json(res, 405, { error: "Method not allowed" });
  } catch (error) {
    json(res, 400, { error: error.message || "Bad request" });
  }
});

server.listen(PORT, "0.0.0.0", () => console.log(`AUTO_RAZBOR listening on :${PORT}`));

async function configureTelegram() {
  if (!BOT_TOKEN) {
    console.log("BOT_TOKEN missing: running in preview mode; Telegram API setup is disabled.");
    return;
  }

  // Telegram allows only one active webhook per bot. Never replace an existing
  // webhook merely because the service restarted or was redeployed.
  if (process.env.ENABLE_TELEGRAM_MENU_BUTTON === "true") {
    if (!WEBAPP_URL) throw new Error("WEBAPP_URL is required to configure the Mini App menu button");
    await telegram("setChatMenuButton", {
      menu_button: { type: "web_app", text: "AUTO_RAZBOR", web_app: { url: WEBAPP_URL } }
    });
    console.log("Telegram Mini App menu button configured.");
  }

  // Webhook changes are deliberately opt-in and must be enabled only after
  // the current bot host and its commands have been migrated and verified.
  if (process.env.ENABLE_TELEGRAM_WEBHOOK === "true") {
    const webhookUrl = process.env.TELEGRAM_WEBHOOK_URL || (PUBLIC_URL ? `${PUBLIC_URL}/webhook` : "");
    if (!webhookUrl || !WEBHOOK_SECRET) {
      throw new Error("TELEGRAM_WEBHOOK_URL (or RENDER_EXTERNAL_URL) and TELEGRAM_WEBHOOK_SECRET are required");
    }
    await telegram("setWebhook", {
      url: webhookUrl,
      secret_token: WEBHOOK_SECRET,
      allowed_updates: ["message", "channel_post", "pre_checkout_query"]
    });
    console.log("Telegram webhook configured by explicit opt-in.");
  }
}
configureTelegram().catch(error => console.error("Telegram setup failed:", error.message));
