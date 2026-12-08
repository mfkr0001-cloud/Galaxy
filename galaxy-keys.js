
"use strict";

// Galaxy connects to Galaxy AI Server using its existing GALAXY_API_KEY.
const KEY_TIMEOUT_MS = 90000;

function keysBaseUrl() {
  return String(
    process.env.GALAXY_KEYS_API_URL ||
    "https://galaxy-ai-server.onrender.com"
  ).replace(/\/+$/, "");
}

function sharedKey() {
  return String(process.env.GALAXY_API_KEY || "").trim();
}

function isEnabled() {
  return Boolean(sharedKey() && keysBaseUrl());
}

async function keysRequest(path, { body = {}, timeoutMs = KEY_TIMEOUT_MS } = {}) {
  const key = sharedKey();

  if (!key) {
    throw Object.assign(
      new Error("Galaxy AI API key is not configured"),
      { kind: "not_configured" }
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let response;

    try {
      response = await fetch(keysBaseUrl() + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`
        },
        body: JSON.stringify(body),
        signal: controller.signal,
        redirect: "error"
      });
    } catch {
      throw Object.assign(
        new Error("Galaxy AI request failed"),
        {
          kind: controller.signal.aborted ? "timeout" : "network"
        }
      );
    }

    let data = null;

    try {
      data = await response.json();
    } catch {}

    return {
      status: response.status,
      data
    };
  } finally {
    clearTimeout(timer);
  }
}

function gkError(status, code, userMessage) {
  return Object.assign(new Error(userMessage), {
    galaxyKeys: true,
    status,
    code,
    userMessage
  });
}

async function initTable() {
  // No separate API-key table is required.
}

function registerRoutes(app, { requireUser }) {
  app.get("/api/galaxy-keys/status", requireUser, async (_req, res) => {
    res.set("Cache-Control", "no-store");

    if (!sharedKey()) {
      return res.json({
        configured: false,
        status: "not_configured"
      });
    }

    try {
      const result = await keysRequest("/api/chat", {
        body: {},
        timeoutMs: 20000
      });

      if (
        result.status === 400 ||
        (result.status >= 200 && result.status < 300)
      ) {
        return res.json({
          configured: true,
          status: "connected"
        });
      }

      if (result.status === 429) {
        return res.json({
          configured: true,
          status: "limit"
        });
      }

      if (result.status === 401) {
        return res.json({
          configured: true,
          status: "invalid"
        });
      }

      if (result.status >= 500) {
        return res.json({
          configured: true,
          status: "unavailable"
        });
      }

      return res.json({
        configured: true,
        status: "error"
      });
    } catch (error) {
      return res.json({
        configured: Boolean(sharedKey()),
        status: error.kind === "not_configured"
          ? "not_configured"
          : "unavailable"
      });
    }
  });
}

async function attachmentsToText(attachments) {
  const parts = [];

  for (const file of attachments || []) {
    if (!file || typeof file.data !== "string") continue;

    const name = String(file.name || "file").slice(0, 120);
    const type = String(file.type || "");

    if (type.startsWith("image/")) {
      throw gkError(
        400,
        "galaxykeys_images_unsupported",
        "Текущий сервер Galaxy Keys принимает текстовые вложения, но не анализирует изображения."
      );
    }

    const raw = file.data.includes(",")
      ? file.data.split(",").pop()
      : file.data;

    if (/\.pdf$/i.test(name) || type === "application/pdf") {
      const pdfParse = require("pdf-parse");
      const parsed = await pdfParse(Buffer.from(raw, "base64"));

      parts.push(
        `Текст PDF-файла ${name}:\n${
          String(parsed.text || "").slice(0, 120000) ||
          "В PDF не найден извлекаемый текст."
        }`
      );
    } else if (
      /\.docx$/i.test(name) ||
      type.includes("wordprocessingml.document")
    ) {
      const mammoth = require("mammoth");

      const extracted = await mammoth.extractRawText({
        buffer: Buffer.from(raw, "base64")
      });

      parts.push(
        `Текст DOCX-файла ${name}:\n${
          String(extracted.value || "").slice(0, 120000)
        }`
      );
    } else if (!file.data.startsWith("data:")) {
      parts.push(
        `Текст файла ${name}:\n${file.data.slice(0, 120000)}`
      );
    } else {
      parts.push(
        `Пользователь прикрепил файл «${name}» (тип: ${type || "неизвестен"}).`
      );
    }
  }

  return parts.join("\n\n");
}

async function chat({
  message,
  history = [],
  memories = [],
  attachments = [],
  useMemory = true
}) {
  if (!sharedKey()) {
    throw gkError(
      503,
      "galaxykeys_not_configured",
      "GALAXY_API_KEY не настроен в Environment Render."
    );
  }

  const fileText = await attachmentsToText(attachments);

  const userText = [
    message || "Проанализируй прикреплённые файлы.",
    fileText
  ].filter(Boolean).join("\n\n");

  const messages = [];

  if (useMemory && memories.length) {
    messages.push({
      role: "system",
      content:
        "Ты Galaxy — персональный ИИ-помощник. Сохранённая память пользователя:\n" +
        memories.map(m => `- [${m.category}] ${m.content}`).join("\n")
    });
  }

  for (const item of history.slice(-20)) {
    if (!item || !["user", "assistant"].includes(item.role)) {
      continue;
    }

    const content = String(
      item.text || item.content || ""
    ).trim();

    if (content) {
      messages.push({
        role: item.role,
        content: content.slice(0, 8000)
      });
    }
  }

  messages.push({
    role: "user",
    content: userText
  });

  let result;

  try {
    result = await keysRequest("/api/chat", {
      body: { messages }
    });
  } catch (error) {
    throw gkError(
      503,
      "galaxykeys_unavailable",
      error.kind === "timeout"
        ? "Сервер Galaxy AI не ответил вовремя. Повтори запрос немного позже."
        : "Не удалось связаться с сервером Galaxy AI."
    );
  }

  const { status, data } = result;

  if (
    status >= 200 &&
    status < 300 &&
    data &&
    typeof data.reply === "string"
  ) {
    return {
      reply: data.reply,
      engine: data.engine,
      model: data.model
    };
  }

  if (status === 401) {
    throw gkError(
      401,
      "galaxykeys_auth",
      "Galaxy AI Server отклонил GALAXY_API_KEY. Проверь одинаковость ключа в Environment обоих Render-сервисов."
    );
  }

  if (status === 429) {
    throw gkError(
      429,
      "galaxykeys_limit",
      "Лимит Galaxy AI исчерпан. Попробуй позже."
    );
  }

  if (status >= 500) {
    throw gkError(
      502,
      "galaxykeys_provider_error",
      "Модель Galaxy AI временно не смогла обработать запрос."
    );
  }

  throw gkError(
    status >= 400 ? status : 502,
    "galaxykeys_error",
    "Galaxy AI не смог выполнить запрос."
  );
}

module.exports = {
  initTable,
  registerRoutes,
  chat,
  isEnabled
};
