"use strict";
// Интеграция с сервером Galaxy Keys (https://galaxy-ai-server.onrender.com).
//
// Реальные маршруты Galaxy Keys (из его репозитория, src/server.js):
//   POST /api/chat   — заголовок Authorization: Bearer Galaxy_<цифры>AI (или X-API-Key),
//                      тело { message, history[] } или { messages[] }, ответ { reply, engine, model, ... }.
//                      Порядок проверок на сервере Keys: ключ (401) -> лимиты (429) -> тело (400).
//   GET  /health     — проверка работоспособности.
// Отдельного маршрута «проверить ключ» у Keys нет, поэтому ключ проверяется пустым запросом
// POST /api/chat с телом {}: 401 = ключ не принят, 400 = ключ принят (ИИ при этом не вызывается
// и квота не тратится), 429 = ключ принят, но лимит исчерпан.
//
// Безопасность: ключ принимается только по HTTPS, хранится в PostgreSQL в зашифрованном виде
// (AES-256-GCM, секрет GALAXY_KEYS_ENCRYPTION_SECRET живёт только в переменных окружения Render),
// привязан к Google-аккаунту (req.user.sub), в браузер и в логи не возвращается.

const crypto = require("crypto");

const KEY_PATTERN = /^Galaxy_\d{8,128}AI$/;
const PROBE_TIMEOUT_MS = 20000;
const CHAT_TIMEOUT_MS = 90000;
const VERIFY_CACHE_MS = 60000;
const SAVE_WINDOW_MS = 10 * 60 * 1000;
const SAVE_MAX_ATTEMPTS = 10;

function keysBaseUrl() {
  return String(process.env.GALAXY_KEYS_API_URL || "https://galaxy-ai-server.onrender.com").replace(/\/+$/, "");
}

// ---------- Шифрование ----------
let derived = { secret: "", key: null };
function encryptionKey() {
  const secret = String(process.env.GALAXY_KEYS_ENCRYPTION_SECRET || "");
  if (secret.length < 32) return null;
  if (derived.secret !== secret) derived = { secret, key: crypto.scryptSync(secret, "galaxy-keys:v1", 32) };
  return derived.key;
}
function isEnabled(pool) { return Boolean(pool && encryptionKey()); }

function encryptSecret(plain, userId) {
  const key = encryptionKey();
  if (!key) throw new Error("GALAXY_KEYS_ENCRYPTION_SECRET is not configured");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(String(userId), "utf8")); // шифртекст нельзя перенести к другому пользователю
  const body = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}
function decryptSecret(blob, userId) {
  try {
    const key = encryptionKey();
    const [version, iv, tag, body] = String(blob || "").split(".");
    if (!key || version !== "v1" || !iv || !tag || !body) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    decipher.setAAD(Buffer.from(String(userId), "utf8"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// ---------- Запросы к серверу Galaxy Keys ----------
async function keysRequest(path, { key, body, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetch(keysBaseUrl() + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify(body === undefined ? {} : body),
        signal: controller.signal,
        redirect: "error" // ключ не должен уходить на другой адрес при редиректе
      });
    } catch {
      // Текст исходной ошибки не пробрасываем: в нём не должно быть ничего лишнего.
      throw Object.assign(new Error("Galaxy Keys request failed"), { kind: controller.signal.aborted ? "timeout" : "network" });
    }
    let data = null;
    try { data = await response.json(); } catch { data = null; }
    return { status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

function classifyProbe({ status, data }) {
  if (status === 401) return { state: "invalid" };
  if (status === 400 || (status >= 200 && status < 300)) return { state: "connected" };
  if (status === 429) return { state: "connected", limit: String((data && data.error) || "rate_limit") };
  if (status >= 500) return { state: "unavailable" };
  return { state: "error" };
}
async function probeKey(key) {
  try {
    return classifyProbe(await keysRequest("/api/chat", { key, body: {}, timeoutMs: PROBE_TIMEOUT_MS }));
  } catch {
    return { state: "unavailable" };
  }
}

// ---------- База данных ----------
async function initTable(pool) {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS galaxy_keys_credentials (
      user_id TEXT PRIMARY KEY,
      ciphertext TEXT NOT NULL,
      key_hint TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'connected',
      checked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}
async function getRecord(pool, userId) {
  const result = await pool.query(
    "SELECT ciphertext, key_hint, status, checked_at FROM galaxy_keys_credentials WHERE user_id = $1",
    [userId]
  );
  return result.rows[0] || null;
}
async function saveRecord(pool, userId, ciphertext, hint, status) {
  await pool.query(
    `INSERT INTO galaxy_keys_credentials(user_id, ciphertext, key_hint, status, checked_at)
     VALUES($1, $2, $3, $4, NOW())
     ON CONFLICT(user_id) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, key_hint = EXCLUDED.key_hint,
       status = EXCLUDED.status, checked_at = NOW(), updated_at = NOW()`,
    [userId, ciphertext, hint, status]
  );
}
async function setStatus(pool, userId, status) {
  await pool.query(
    "UPDATE galaxy_keys_credentials SET status = $2, checked_at = NOW(), updated_at = NOW() WHERE user_id = $1",
    [userId, status]
  );
}
async function removeRecord(pool, userId) {
  await pool.query("DELETE FROM galaxy_keys_credentials WHERE user_id = $1", [userId]);
}

// ---------- Ошибки для чата ----------
function gkError(status, code, userMessage, extra = {}) {
  return Object.assign(new Error(userMessage), { galaxyKeys: true, status, code, userMessage }, extra);
}

// Простой ограничитель попыток сохранения ключа на пользователя.
const saveAttempts = new Map();
function allowSaveAttempt(userId) {
  const now = Date.now();
  let item = saveAttempts.get(userId);
  if (!item || now - item.start >= SAVE_WINDOW_MS) item = { start: now, count: 0 };
  if (item.count >= SAVE_MAX_ATTEMPTS) return false;
  item.count++;
  saveAttempts.set(userId, item);
  return true;
}

// ---------- Маршруты ----------
function registerRoutes(app, { pool, requireUser }) {
  const noStore = res => res.set("Cache-Control", "no-store");

  // Статус берётся с сервера: запись в базе + (при ?verify=1) реальная проверка ключа на Galaxy Keys.
  app.get("/api/galaxy-keys/status", requireUser, async (req, res) => {
    noStore(res);
    if (!isEnabled(pool)) return res.json({ configured: false, status: "disabled" });
    try {
      const record = await getRecord(pool, req.user.sub);
      if (!record) return res.json({ configured: false, status: "not_configured" });
      let status = record.status;
      const hint = record.key_hint;
      const checkedAt = record.checked_at ? new Date(record.checked_at).getTime() : 0;
      const stale = !checkedAt || Date.now() - checkedAt >= VERIFY_CACHE_MS;
      if (req.query.verify === "1" && stale) {
        const key = decryptSecret(record.ciphertext, req.user.sub);
        if (!key) return res.json({ configured: true, status: "error", reason: "decrypt", hint });
        const probe = await probeKey(key);
        if (probe.state === "invalid") { status = "invalid"; await setStatus(pool, req.user.sub, status); }
        else if (probe.state === "connected") { status = probe.limit ? "limit" : "connected"; await setStatus(pool, req.user.sub, status); }
        else return res.json({ configured: true, status: probe.state, hint }); // unavailable | error — временные, в базу не пишем
      }
      res.json({ configured: true, status, hint });
    } catch (error) {
      console.error("Galaxy Keys status error:", error.message);
      res.status(500).json({ configured: false, status: "error" });
    }
  });

  app.put("/api/galaxy-keys/key", requireUser, async (req, res) => {
    noStore(res);
    if (!isEnabled(pool)) return res.status(503).json({ status: "disabled", error: "Хранение ключей Galaxy Keys не настроено на сервере." });
    const userId = req.user.sub;
    if (!allowSaveAttempt(userId)) return res.status(429).json({ status: "error", error: "Слишком много попыток. Повтори через несколько минут." });
    const key = String((req.body && req.body.key) || "").trim();
    if (key.length > 200 || !KEY_PATTERN.test(key)) {
      return res.status(400).json({ status: "invalid_format", error: "Ключ должен выглядеть как Galaxy_…AI. Проверь, что скопировал его полностью." });
    }
    try {
      const probe = await probeKey(key);
      if (probe.state === "invalid") return res.status(400).json({ status: "invalid", error: "Galaxy Keys не принял этот ключ. Выпусти новый в кабинете Galaxy Keys." });
      if (probe.state === "unavailable") return res.status(503).json({ status: "unavailable", error: "Сервер Galaxy Keys сейчас недоступен. Ключ не сохранён — попробуй позже." });
      if (probe.state !== "connected") return res.status(502).json({ status: "error", error: "Не удалось проверить ключ. Ключ не сохранён." });
      const status = probe.limit ? "limit" : "connected";
      const hint = "…" + key.slice(-6);
      await saveRecord(pool, userId, encryptSecret(key, userId), hint, status);
      res.json({ configured: true, status, hint });
    } catch (error) {
      console.error("Galaxy Keys save error:", error.message);
      res.status(500).json({ status: "error", error: "Не удалось сохранить ключ." });
    }
  });

  app.delete("/api/galaxy-keys/key", requireUser, async (req, res) => {
    noStore(res);
    if (!pool) return res.status(503).json({ status: "disabled" });
    try {
      await removeRecord(pool, req.user.sub);
      res.json({ configured: false, status: "not_configured" });
    } catch (error) {
      console.error("Galaxy Keys delete error:", error.message);
      res.status(500).json({ status: "error", error: "Не удалось удалить ключ." });
    }
  });
}

// ---------- Вложения (Galaxy Keys принимает только текст) ----------
async function attachmentsToText(attachments) {
  const parts = [];
  for (const file of attachments) {
    if (!file || typeof file.data !== "string") continue;
    const name = String(file.name || "file").slice(0, 120);
    const type = String(file.type || "");
    if (type.startsWith("image/")) {
      throw gkError(400, "galaxykeys_images_unsupported", "Galaxy Keys принимает только текст и не умеет разбирать изображения. Для картинок выбери другого провайдера.");
    }
    if (/\.pdf$/i.test(name) || type === "application/pdf") {
      const pdfParse = require("pdf-parse");
      const parsed = await pdfParse(Buffer.from(file.data.split(",").pop(), "base64"));
      parts.push(`Текст PDF-файла ${name}:\n${String(parsed.text || "").slice(0, 120000) || "В PDF не найден извлекаемый текст."}`);
    } else if (/\.docx$/i.test(name) || type.includes("wordprocessingml.document")) {
      const mammoth = require("mammoth");
      const extracted = await mammoth.extractRawText({ buffer: Buffer.from(file.data.split(",").pop(), "base64") });
      parts.push(`Текст DOCX-файла ${name}:\n${String(extracted.value || "").slice(0, 120000)}`);
    } else if (!file.data.startsWith("data:")) {
      parts.push(`Текст файла ${name}:\n${file.data.slice(0, 120000)}`);
    } else {
      parts.push(`Пользователь прикрепил файл «${name}» (тип: ${type || "неизвестен"}). Его содержимое недоступно этому провайдеру.`);
    }
  }
  return parts.join("\n\n");
}

// ---------- Чат через Galaxy Keys ----------
async function chat({ pool, userId, message, memories = [], attachments = [], useMemory = true }) {
  if (!userId) throw gkError(401, "galaxykeys_login_required", "Чтобы использовать Galaxy Keys, войди через Google и добавь личный ключ в настройках.");
  if (!isEnabled(pool)) throw gkError(503, "galaxykeys_disabled", "Хранение ключей Galaxy Keys не настроено на сервере.");
  const record = await getRecord(pool, userId);
  if (!record) throw gkError(400, "galaxykeys_key_missing", "Личный ключ Galaxy Keys не добавлен. Добавь его в Настройках.");
  const key = decryptSecret(record.ciphertext, userId);
  if (!key) throw gkError(400, "galaxykeys_key_missing", "Сохранённый ключ Galaxy Keys не удалось прочитать. Добавь его в Настройках заново.");

  const fileText = await attachmentsToText(attachments);
  const userText = [message || "Проанализируй прикреплённые файлы.", fileText].filter(Boolean).join("\n\n");
  const messages = [];
  if (useMemory && memories.length) {
    messages.push({ role: "system", content: "Ты Galaxy — персональный ИИ-помощник. Сохранённая память пользователя:\n" + memories.map(m => `- [${m.category}] ${m.content}`).join("\n") });
  }
  messages.push({ role: "user", content: userText });

  let result;
  try {
    result = await keysRequest("/api/chat", { key, body: { messages }, timeoutMs: CHAT_TIMEOUT_MS });
  } catch (error) {
    throw gkError(503, "galaxykeys_unavailable", error.kind === "timeout"
      ? "Сервер Galaxy Keys не ответил вовремя. Он может просыпаться — повтори через минуту."
      : "Не удалось связаться с сервером Galaxy Keys.");
  }
  const { status, data } = result;
  if (status >= 200 && status < 300 && data && typeof data.reply === "string") {
    if (record.status !== "connected") setStatus(pool, userId, "connected").catch(() => {});
    return { reply: data.reply, engine: data.engine, model: data.model };
  }
  if (status === 401) {
    setStatus(pool, userId, "invalid").catch(() => {});
    throw gkError(401, "galaxykeys_auth", "Galaxy Keys не принял ключ (возможно, он перевыпущен). Добавь новый ключ в настройках.");
  }
  if (status === 429) {
    const code = data && data.error;
    if (code === "galaxy_daily_limit") throw gkError(429, "galaxykeys_daily_limit", "Суточный лимит запросов Galaxy Keys исчерпан. Попробуй завтра или выбери другого провайдера.");
    if (code === "galaxy_rate_limit") throw gkError(429, "galaxykeys_rate_limit", "Превышен лимит запросов Galaxy Keys в минуту.", { retryAt: Date.now() + 60000 });
    throw gkError(429, "galaxykeys_provider_limit", "Модель за Galaxy Keys временно ограничила запросы. Повтори позже.");
  }
  if (status === 400) throw gkError(400, "galaxykeys_bad_request", "Galaxy Keys отклонил запрос.");
  throw gkError(502, "galaxykeys_error", "Galaxy Keys не смог выполнить запрос.");
}

module.exports = {
  initTable,
  registerRoutes,
  chat,
  isEnabled,
  _internal: { encryptSecret, decryptSecret, probeKey, classifyProbe, KEY_PATTERN, allowSaveAttempt }
};
