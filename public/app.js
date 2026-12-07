// ===== Проверка API серверов =====
const API_CHECK_TIMEOUT_MS = 8000;

const API_SERVERS = {
  galaxy: {
    name: 'Galaxy',
    url: 'https://galaxy-ai-q09e.onrender.com',
    path: '/health',            // ← проверьте путь
    statusId: 'apiStatus'       // ← проверьте id элемента
  },
  keys: {
    name: 'Galaxy Keys',
    url: 'https://galaxy-ai-server.onrender.com',
    path: '/health',            // ← проверьте путь
    statusId: 'keysStatus'      // ← проверьте id элемента
  }
};

function setApiStatus(server, state, message) {
  const el = document.getElementById(server.statusId);
  if (!el) return;
  const icon = state === 'ok' ? '✅ ' : state === 'error' ? '❌ ' : '';
  el.textContent = icon + server.name + ': ' + message;
  el.dataset.state = state;
}

async function checkServer(server) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_CHECK_TIMEOUT_MS);

  try {
    const res = await fetch(server.url + server.path, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal
    });

    if (!res.ok) {
      return {
        ok: false,
        message: 'сервер ответил ошибкой (HTTP ' + res.status + ')'
      };
    }

    // Ответ может быть не JSON (например, страница пробуждения Render) —
    // это не должно ломать проверку.
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }

    return { ok: true, data: data, message: 'работает' };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return {
        ok: false,
        message: 'не отвечает (тайм-аут 8 с). Сервер может просыпаться — повторите через минуту'
      };
    }
    return {
      ok: false,
      message: 'ошибка сети, не удалось подключиться'
    };
  } finally {
    clearTimeout(timer);
  }
}

async function checkAndShowServer(server) {
  setApiStatus(server, 'checking', 'Проверка…');
  let result;
  try {
    result = await checkServer(server);
  } catch (_) {
    result = { ok: false, message: 'непредвиденная ошибка проверки' };
  }
  setApiStatus(server, result.ok ? 'ok' : 'error', result.message);
  return result;
}

async function refreshApiStatus() {
  // Серверы проверяются параллельно и независимо:
  // сбой или тайм-аут одного не влияет на второй.
  const results = await Promise.allSettled(
    Object.values(API_SERVERS).map(checkAndShowServer)
  );
  return results.map(r => (r.status === 'fulfilled' ? r.value : { ok: false }));
}
