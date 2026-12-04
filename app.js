const $ = id => document.getElementById(id);
const messages = $("messages");
const modeSelect = $("mode");
const API_BASE = (window.GALAXY_API_BASE_URL || "").replace(/\/$/, "");

function addBubble(role, text) {
  const welcome = messages.querySelector(".welcome");
  if (welcome) welcome.remove();
  const bubble = document.createElement("div");
  bubble.className = `bubble ${role}`;
  const who = document.createElement("div");
  who.className = "who";
  who.textContent = role === "user" ? "ТЫ" : "GALAXY";
  const content = document.createElement("div");
  content.textContent = text;
  bubble.append(who, content);
  messages.appendChild(bubble);
  messages.scrollTop = messages.scrollHeight;
  return bubble;
}

document.querySelectorAll(".nav").forEach(button => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".nav").forEach(item => item.classList.toggle("active", item === button));
    const page = button.dataset.page;
    $("chat-page").classList.toggle("hidden", page !== "chat");
    $("memory-page").classList.toggle("hidden", page !== "memory");
    $("page-title").textContent = page === "chat" ? "Galaxy Chat" : "Galaxy Memory";
    if (page === "memory") loadMemories();
  });
});

$("chat-form").addEventListener("submit", async event => {
  event.preventDefault();
  const input = $("message-input");
  const message = input.value.trim();
  if (!message) return;
  input.value = "";
  addBubble("user", message);
  const pending = addBubble("assistant", "Galaxy обрабатывает сообщение…");
  const button = $("chat-form").querySelector("button");
  button.disabled = true;
  try {
    const response = await fetch(`${API_BASE}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, mode: modeSelect.value })
    });
    const data = await response.json();
    pending.lastChild.textContent = data.reply || data.error || "Неизвестная ошибка.";
  } catch {
    pending.lastChild.textContent = "Не удалось связаться с сервером.";
  } finally {
    button.disabled = false;
    messages.scrollTop = messages.scrollHeight;
  }
});

async function loadMemories() {
  const list = $("memory-list");
  list.innerHTML = "";
  try {
    const response = await fetch(`${API_BASE}/api/memory`);
    const data = await response.json();
    if (!data.memories?.length) {
      list.innerHTML = '<div class="empty">Пока память пуста. Добавь первое воспоминание выше.</div>';
      return;
    }
    for (const memory of data.memories) {
      const item = document.createElement("div");
      item.className = "memory-item";
      const body = document.createElement("div");
      const text = document.createElement("p");
      text.textContent = memory.content;
      const category = document.createElement("small");
      category.textContent = memory.category;
      body.append(text, category);
      const remove = document.createElement("button");
      remove.className = "delete";
      remove.textContent = "Удалить";
      remove.addEventListener("click", async () => {
        await fetch(`${API_BASE}/api/memory/${encodeURIComponent(memory.id)}`, { method: "DELETE" });
        loadMemories();
      });
      item.append(body, remove);
      list.append(item);
    }
  } catch {
    list.innerHTML = '<div class="empty">Не удалось загрузить память.</div>';
  }
}

$("memory-form").addEventListener("submit", async event => {
  event.preventDefault();
  const content = $("memory-content").value.trim();
  if (!content) return;
  const response = await fetch(`${API_BASE}/api/memory`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, category: $("memory-category").value })
  });
  if (response.ok) {
    $("memory-content").value = "";
    loadMemories();
  } else {
    alert("Не удалось сохранить заметку.");
  }
});
