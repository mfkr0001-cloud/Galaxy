const $ = id => document.getElementById(id);
const API_BASE = (window.GALAXY_API_BASE_URL || '').replace(/\/$/, '');
const GALAXY_KEYS_API_BASE = (window.GALAXY_KEYS_API_BASE_URL || 'https://galaxy-ai-server.onrender.com').replace(/\/$/, '');
const state = { attachments: [], chats: [], currentChatId: null, recognition: null, token: localStorage.getItem('galaxy.authToken') || '', user: null };

function loadState() { state.chats = []; state.currentChatId = null; }
let saveTimer;
function saveState() {
  if ($('mode')?.value === 'offline' || !state.token || !state.currentChatId) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const chat = currentChat(); if (!chat) return;
    try { await apiFetch(`${API_BASE}/api/chats/${encodeURIComponent(chat.id)}`, {method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:chat.title,messages:chat.messages})}); }
    catch (error) { console.warn('Galaxy: sync error', error); }
  }, 350);
}
function apiFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.token) headers.set('Authorization', `Bearer ${state.token}`);
  return fetch(url, {...options, headers});
}
window.handleGoogleCredential = async function(response) {
  const status = $('account-status'); status.textContent = 'Проверяю аккаунт Google…';
  try {
    const result = await fetch(`${API_BASE}/api/auth/google`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({credential:response.credential})});
    const data = await result.json(); if (!result.ok) throw new Error(data.error || 'Ошибка входа.');
    state.token=data.token; state.user=data.user; localStorage.setItem('galaxy.authToken',state.token);
    await loadAccountChats(); updateAccountUI(); $('account-modal').classList.add('hidden');
  } catch(error) { status.textContent=error.message; }
};
async function loadAccountChats() {
  const response=await apiFetch(`${API_BASE}/api/chats`); if(!response.ok) throw new Error('Не удалось загрузить историю аккаунта.');
  const data=await response.json(); state.chats=Array.isArray(data.chats)?data.chats:[]; state.currentChatId=state.chats[0]?.id||null;
  if(!currentChat()) newChat(); renderChat(); renderHistory();
}
function updateAccountUI() { $('account-button').textContent=state.user?(state.user.name||state.user.email):'Войти'; $('sign-out').classList.toggle('hidden',!state.user); }
function setupGoogleButton() {
  const clientId=window.GALAXY_GOOGLE_CLIENT_ID;
  if(!clientId||clientId.includes('PASTE_')) { $('account-status').textContent='Добавь Google Client ID в public/config.js.'; return; }
  const draw=()=>{ if(!window.google?.accounts?.id)return false; google.accounts.id.initialize({client_id:clientId,callback:window.handleGoogleCredential}); google.accounts.id.renderButton($('google-signin'),{theme:'filled_black',size:'large',shape:'pill',text:'continue_with',width:280}); return true; };
  if(!draw()) setTimeout(draw,1000);
}
async function initAccount() {
  $('account-button').addEventListener('click',()=>{$('account-modal').classList.remove('hidden');setupGoogleButton();});
  $('account-close').addEventListener('click',()=>$('account-modal').classList.add('hidden'));
  $('sign-out').addEventListener('click',()=>{state.token='';state.user=null;state.chats=[];state.currentChatId=null;localStorage.removeItem('galaxy.authToken');newChat();updateAccountUI();$('account-modal').classList.add('hidden');});
  if(state.token) {
    try { const response=await apiFetch(`${API_BASE}/api/auth/me`); if(!response.ok)throw new Error(); state.user=(await response.json()).user; await loadAccountChats(); }
    catch { state.token='';state.user=null;state.chats=[];state.currentChatId=null;localStorage.removeItem('galaxy.authToken');newChat(); }
  }
  updateAccountUI(); setupGoogleButton();
}
function currentChat() { return state.chats.find(c => c.id === state.currentChatId); }
function makeId() { return `${Date.now()}-${Math.random().toString(16).slice(2)}`; }
function esc(value) { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function markdownToHtml(value) {
  let source = esc(value || '');
  const blocks = [];
  source = source.replace(/```([\w+-]*)\n([\s\S]*?)```/g, (_match, lang, code) => { const token = `@@CODE${blocks.length}@@`; blocks.push(`<pre><code>${code.replace(/\n$/, '')}</code></pre>`); return token; });
  source = source.replace(/`([^`]+)`/g, '<code>$1</code>');
  source = source.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>');
  source = source.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  source = source.replace(/^### (.+)$/gm, '<h4>$1</h4>').replace(/^## (.+)$/gm, '<h3>$1</h3>').replace(/^# (.+)$/gm, '<h2>$1</h2>');
  source = source.replace(/\n/g, '<br>');
  blocks.forEach((html, index) => { source = source.replace(`@@CODE${index}@@`, html); });
  return source;
}
function iconSvg(name) {
  const paths = {
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    speaker: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/>',
    check: '<path d="m5 12 4 4L19 6"/>'
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name] || ''}</svg>`;
}
function renderMessage(role, text, images = []) {
  const messages = $('messages'); const welcome = messages.querySelector('.welcome'); if (welcome) welcome.remove();
  const bubble = document.createElement('article'); bubble.className = `bubble ${role}`;
  const who = document.createElement('div'); who.className = 'who'; who.textContent = role === 'user' ? 'ВЫ' : 'GALAXY';
  const content = document.createElement('div'); content.className = 'bubble-content'; content.innerHTML = markdownToHtml(text || '');
  bubble.append(who, content);
  for (const image of images) { const img = document.createElement('img'); img.className = 'bubble-image'; img.alt = 'Изображение Galaxy'; img.src = image; bubble.append(img); }
  const actions = document.createElement('div'); actions.className = 'bubble-actions';
  const copy = document.createElement('button'); copy.type = 'button'; copy.className = 'icon-action'; copy.title = 'Копировать ответ'; copy.setAttribute('aria-label', 'Копировать ответ'); copy.innerHTML = iconSvg('copy');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text || ''); copy.innerHTML = iconSvg('check'); copy.title = 'Скопировано'; setTimeout(() => { copy.innerHTML = iconSvg('copy'); copy.title = 'Копировать ответ'; }, 1200); }
    catch { const area = document.createElement('textarea'); area.value = text || ''; document.body.append(area); area.select(); document.execCommand('copy'); area.remove(); }
  });
  actions.append(copy);
  if (role === 'assistant' && text) { const speak = document.createElement('button'); speak.type = 'button'; speak.className = 'icon-action'; speak.title = 'Озвучить ответ'; speak.setAttribute('aria-label', 'Озвучить ответ'); speak.innerHTML = iconSvg('speaker'); speak.addEventListener('click', () => speakText(text)); actions.append(speak); }
  bubble.append(actions); messages.append(bubble); messages.scrollTop = messages.scrollHeight; return bubble;
}
function renderThinkingMessage() {
  const bubble = renderMessage('assistant', '');
  bubble.classList.add('thinking-bubble');
  const content = bubble.querySelector('.bubble-content');
  content.innerHTML = '<span class="thinking-label">Galaxy думает</span><span class="thinking-dots" aria-label="Ожидание"><i></i><i></i><i></i></span>';
  return bubble;
}
function addToChat(role, text, images = []) {
  const chat = currentChat(); if (!chat) return;
  chat.messages.push({ role, text, images }); if (chat.title === 'Новый чат' && role === 'user') chat.title = text.slice(0, 42) || 'Новый чат';
  saveState(); renderHistory(); return renderMessage(role, text, images);
}
function renderChat() {
  const messages = $('messages'); messages.innerHTML = '';
  const chat = currentChat();
  if (!chat || !chat.messages.length) { messages.innerHTML = '<div class="welcome"><div class="welcome-orb">✦</div><h2>Чем займёмся?</h2><p>Я Galaxy. Могу помочь с вопросами, идеями, текстами и кодом.</p><div class="suggestions"><button data-prompt="Объясни мне сложную тему простыми словами">Объяснить тему</button><button data-prompt="Помоги написать или исправить код">Помочь с кодом</button><button data-prompt="Помоги придумать идею для проекта">Придумать проект</button></div></div>'; }
  else chat.messages.forEach(m => renderMessage(m.role, m.text, m.images || []));
  $('page-title').textContent = chat?.title || 'Новый чат';
}
function renderHistory() {
  const list = $('chat-history'); list.innerHTML = '';
  if (!state.chats.length) { list.innerHTML = '<div class="history-empty">Здесь появятся разговоры</div>'; return; }
  [...state.chats].reverse().forEach(chat => {
    const button = document.createElement('button'); button.className = `history-item ${chat.id === state.currentChatId ? 'active' : ''}`;
    const icon = document.createElement('b'); icon.textContent = '◌'; const title = document.createElement('span'); title.textContent = chat.title;
    button.append(icon, title); button.addEventListener('click', () => { state.currentChatId = chat.id; saveState(); renderChat(); renderHistory(); showPage('chat'); closeSidebar(); }); list.append(button);
  });
}
function newChat() { const chat = { id: makeId(), title: 'Новый чат', messages: [], createdAt: Date.now() }; state.chats.push(chat); state.currentChatId = chat.id; saveState(); renderChat(); renderHistory(); showPage('chat'); $('message-input').focus(); }
function showPage(page) {
  ['chat','hub','tree','memory','settings'].forEach(name => { $(`${name}-page`).classList.toggle('hidden', name !== page); document.querySelector(`.nav[data-page="${name}"]`)?.classList.toggle('active', name === page); });
  $('page-title').textContent = page === 'chat' ? (currentChat()?.title || 'Новый чат') : ({hub:'Galaxy Hub',tree:'Наряди ёлку',memory:'Память',settings:'Настройки'}[page] || 'Galaxy');
  if (page === 'memory') loadMemories(); if (page === 'settings') loadSettings(); if (page === 'hub') renderHub(); if (page === 'tree') renderTreeQuest();
}
function closeSidebar() { $('sidebar').classList.remove('open'); $('sidebar-scrim').classList.remove('show'); }
function openSidebar() { $('sidebar').classList.add('open'); $('sidebar-scrim').classList.add('show'); }

$('new-chat').addEventListener('click', newChat);
document.querySelectorAll('.nav').forEach(button => button.addEventListener('click', () => { showPage(button.dataset.page); closeSidebar(); }));
$('menu-toggle').addEventListener('click', openSidebar); $('sidebar-close').addEventListener('click', closeSidebar); $('sidebar-scrim').addEventListener('click', closeSidebar);
$('messages').addEventListener('click', event => { const button = event.target.closest('[data-prompt]'); if (button) { $('message-input').value = button.dataset.prompt; $('message-input').focus(); } });

function updateAttachmentPreview() {
  const box = $('attachment-preview'); box.innerHTML = ''; box.classList.toggle('hidden', !state.attachments.length);
  state.attachments.forEach((file, index) => { const chip = document.createElement('div'); chip.className = 'attachment-chip'; const name = document.createElement('span'); name.textContent = `${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB)`; const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '×'; remove.setAttribute('aria-label','Удалить файл'); remove.addEventListener('click', () => { state.attachments.splice(index,1); updateAttachmentPreview(); }); chip.append(name, remove); box.append(chip); });
}
function readFile(file) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    const textLike = file.type.startsWith('text/') || ['application/json','application/xml','application/x-yaml'].includes(file.type) || /\.(txt|md|csv|json|js|ts|jsx|tsx|html|css|scss|py|cpp|h|hpp|c|java|kt|xml|ya?ml|log|ini|toml|sql|sh|bat|ps1|gradle|properties|svg|tex|rtf)$/i.test(file.name);
    if (file.type.startsWith('image/') || !textLike) reader.readAsDataURL(file);
    else reader.readAsText(file);
  });
}
$('file-input').addEventListener('change', async event => {
  const files = [...event.target.files]; event.target.value = '';
  for (const file of files) {
    if (state.attachments.length >= 5) { alert('Можно прикрепить не более 5 файлов к одному сообщению.'); break; }
    if (state.attachments.reduce((sum, item) => sum + item.size, 0) + file.size > 9 * 1024 * 1024) { alert('Общий размер вложений в одном сообщении не должен превышать 9 МБ.'); break; }
    if (file.size > 5 * 1024 * 1024) { alert(`${file.name}: максимальный размер файла — 5 МБ.`); continue; }
    const textLike = file.type.startsWith('text/') || ['application/json','application/xml','application/x-yaml'].includes(file.type) || /\.(txt|md|csv|json|js|ts|jsx|tsx|html|css|scss|py|cpp|h|hpp|c|java|kt|xml|ya?ml|log|ini|toml|sql|sh|bat|ps1|gradle|properties|svg|tex|rtf)$/i.test(file.name);
    try { state.attachments.push({ name: file.name, type: file.type || (textLike ? 'text/plain' : 'application/octet-stream'), size: file.size, data: await readFile(file) }); }
    catch { alert(`Не удалось прочитать ${file.name}.`); }
  }
  updateAttachmentPreview();
});


let apiProviderName = 'API';
const supportedProviders = { openrouter: 'OpenRouter', gemini: 'Gemini', groq: 'Groq', 'galaxy-keys': 'Galaxy Keys' };
function selectedAIProvider() { return localStorage.getItem('galaxy.aiProvider') || 'openrouter'; }
function updateProviderSettingStatus(data) {
  const provider = selectedAIProvider();
  const configured = data?.providerConfigured?.[provider];
  const label = supportedProviders[provider] || provider;
  const status = $('provider-setting-status');
  if (!status) return;
  if (provider === 'galaxy-keys') {
    status.textContent = localStorage.getItem('galaxy.keysApiKey') ? 'Galaxy Keys выбран. Личный ключ сохранён в этом браузере.' : 'Galaxy Keys выбран. Добавь личный ключ в поле ниже.';
    return;
  }
  status.textContent = configured === false ? `${label}: ключ API ещё не добавлен в Render. Выбор сохранён, но запросы не заработают до настройки ключа.` : `${label} выбран. Переключение применяется к следующим сообщениям.`;
}
let apiRetryAt = 0;
let apiCountdownTimer = null;
function setApiStatus(message, type = '') {
  const box = $('api-limit-status'), label = $('api-limit-text');
  if (!box || !label) return;
  box.className = `api-limit-status ${type}`.trim();
  label.textContent = message;
}
function formatWait(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return h ? `${h} ч ${m} мин` : m ? `${m} мин ${s} сек` : `${s} сек`;
}
function showApiCooldown(retryAt, provider, fallbackMessage = '') {
  apiRetryAt = Number(retryAt) || 0;
  apiProviderName = provider || apiProviderName;
  if (apiCountdownTimer) clearInterval(apiCountdownTimer);
  const update = () => {
    if (apiRetryAt > Date.now()) {
      setApiStatus(`${apiProviderName}: лимит запросов исчерпан. Повтор через ${formatWait(apiRetryAt - Date.now())}. Можно переключить API-провайдера.`, 'warning');
    } else {
      apiRetryAt = 0;
      if (apiCountdownTimer) clearInterval(apiCountdownTimer);
      apiCountdownTimer = null;
      setApiStatus(`${apiProviderName}: время ожидания прошло. Можно попробовать снова.`, 'warning');
    }
  };
  if (apiRetryAt > Date.now()) { update(); apiCountdownTimer = setInterval(update, 1000); }
  else setApiStatus(`${apiProviderName}: ${fallbackMessage || 'лимит или баланс не позволяет выполнить запрос.'} Точное время сброса провайдер не сообщил.`, 'warning');
}
async function refreshApiStatus() {
  const selected = selectedAIProvider();
  const names = { openrouter: 'OpenRouter', gemini: 'Gemini', groq: 'Groq', 'galaxy-keys': 'Galaxy Keys' };
  apiProviderName = names[selected] || 'API';
  if ($('mode').value === 'offline') { updateProviderSettingStatus(); setApiStatus('Офлайн-режим: ответы формируются на устройстве, API не используется.', 'offline'); return; }
  if (selected === 'galaxy-keys') {
    updateProviderSettingStatus();
    if (!localStorage.getItem('galaxy.keysApiKey')) { setApiStatus('Galaxy Keys: сначала добавь личный API-ключ в настройках.', 'warning'); return; }
    try {
      const response = await fetch(`${GALAXY_KEYS_API_BASE}/health`);
      const data = await response.json();
      if (!response.ok || data.status !== 'ok') throw new Error(data.error || 'Сервер Galaxy Keys недоступен.');
      setApiStatus('Galaxy Keys подключён. Личный ключ найден; можно отправлять текстовые сообщения.', '');
    } catch { setApiStatus('Не удалось проверить Galaxy Keys. Проверь сервер и настройки CORS.', 'error'); }
    return;
  }
  try {
    const response = await fetch(`${API_BASE}/api/health`), data = await response.json();
    apiProviderName = names[selected] || names[data.aiProvider] || data.aiProvider || 'API';
    updateProviderSettingStatus(data);
    if (data.providerConfigured && data.providerConfigured[selected] === false) setApiStatus(`${apiProviderName}: API-ключ не настроен на сервере. Добавь его в Render.`, 'warning');
    else setApiStatus(`Выбран ${apiProviderName}. При исчерпании лимита здесь появится время ожидания.`, '');
  } catch { updateProviderSettingStatus(); setApiStatus('Сервер API недоступен. Проверь подключение или включи офлайн-режим.', 'error'); }
}
$('mode').addEventListener('change', () => {
  if ($('mode').value === 'offline') setApiStatus('Офлайн-режим: ответы формируются на устройстве, API не используется.', 'offline');
  else refreshApiStatus();
});

function localPreparedReply(message) {
  const text = String(message || '').trim(), lower = text.toLocaleLowerCase('ru');
  const choose = items => items[Math.floor(Math.random() * items.length)];
  const patterns = [
    [/^(привет|приветик|здравствуй|здравствуйте|доброе утро|добрый день|добрый вечер|хай|hello|hi)\b/i, ['Привет! Я Galaxy. Что будем делать сегодня?', 'Рад продолжить наш разговор. Чем могу помочь?', 'Привет! Я на связи — рассказывай, что задумал.']],
    [/(кто ты|как тебя зовут|что такое galaxy)/i, ['Я Galaxy — персональный помощник внутри этого приложения. Сейчас я отвечаю локально, без подключения к ИИ-провайдеру.', 'Меня зовут Galaxy. В офлайн-режиме я использую заранее подготовленные ответы.']],
    [/(что ты умеешь|чем можешь помочь|твои возможности)/i, ['В онлайн-режиме я отвечаю с помощью подключённой модели. В офлайн-режиме доступны простые подготовленные ответы.', 'Я могу поддержать простой разговор и подсказать по Galaxy. Для сложных вопросов включи онлайн-режим.']],
    [/(спасибо|благодарю|сенкс)/i, ['Пожалуйста! Рад, что пригодилось.', 'Не за что. Обращайся, когда понадобится помощь.', 'Всегда пожалуйста!']],
    [/(помоги|помощь|что делать)/i, ['Могу подсказать по работе Galaxy. Для сложного вопроса включи онлайн-режим — тогда ответит выбранная ИИ-модель.', 'Опиши задачу чуть подробнее. В офлайн-режиме я отвечаю только на знакомые типы сообщений.']],
    [/(офлайн|без интернета|без подключения)/i, ['Офлайн-режим не отправляет сообщения на сервер и не использует OpenRouter или Gemini. Он отвечает заранее подготовленными фразами.', 'Сейчас я работаю локально. Сложные вопросы, анализ файлов и актуальный поиск в этом режиме недоступны.']],
    [/(как дела|как ты)/i, ['Работаю штатно. Сейчас отвечаю из локального набора фраз.', 'Всё готово к работе. Чем займёмся?']],
    [/(пока|до свидания|увидимся)/i, ['До встречи! Удачи с проектами.', 'Пока! Возвращайся, когда понадобится помощь.']]
  ];
  for (const [pattern, replies] of patterns) if (pattern.test(lower)) return choose(replies);
  if (text.endsWith('?')) return 'Я пока работаю в базовом офлайн-режиме и не могу ответить на этот вопрос по знаниям. Переключись на онлайн, чтобы обратиться к выбранной модели.';
  return 'Сообщение получено. В офлайн-режиме доступны только подготовленные ответы. Для полноценного диалога включи онлайн-режим.';
}

$('chat-form').addEventListener('submit', async event => {
  event.preventDefault(); const input = $('message-input'); const message = input.value.trim();
  if (!message && !state.attachments.length) return;
  if (!currentChat()) newChat();
  const attachments = state.attachments.splice(0); updateAttachmentPreview(); input.value = '';
  const attachmentNames = attachments.map(a => a.name).join(', ');
  addToChat('user', `${message}${attachmentNames ? `\n\nФайлы: ${attachmentNames}` : ''}`);
  const pending = renderThinkingMessage(); const button = $('send-button'); button.disabled = true;
  try {
    let data;
    if ($('mode').value === 'offline') {
      data = { reply: attachments.length
        ? 'В офлайн-режиме анализ файлов и изображений недоступен. Переключись в онлайн, чтобы отправить вложения выбранной модели.'
        : localPreparedReply(message), images: [] };
    } else if (selectedAIProvider() === 'galaxy-keys') {
      const key = localStorage.getItem('galaxy.keysApiKey');
      if (!key) throw Object.assign(new Error('Добавь личный ключ Galaxy Keys в Настройки → ИИ и подключение.'), { handled: true });
      if (attachments.length) throw Object.assign(new Error('Galaxy Keys пока принимает только текстовые сообщения. Удали вложения или выбери OpenRouter, Gemini либо Groq для анализа файлов.'), { handled: true });
      const response = await fetch(`${GALAXY_KEYS_API_BASE}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': key }, body: JSON.stringify({ message }) });
      data = await response.json();
      if (!response.ok) {
        if (response.status === 429) showApiCooldown(data.retryAt, 'Galaxy Keys', data.error || 'Лимит запросов исчерпан.');
        else if (response.status === 402) setApiStatus(data.error || 'Galaxy Keys: квота исчерпана.', 'warning');
        throw Object.assign(new Error(data.error || `Galaxy Keys: ошибка API ${response.status}`), { handled: true });
      }
    } else {
      const response = await apiFetch(`${API_BASE}/api/chat`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ message: message || 'Проанализируй прикреплённые файлы.', mode:'online', provider:selectedAIProvider(), attachments, useMemory: localStorage.getItem('galaxy.useMemory') !== 'false' }) });
      data = await response.json();
      if (!response.ok) {
        if (response.status === 429) showApiCooldown(data.retryAt, data.provider || apiProviderName, data.error || 'Провайдер ограничил запросы.');
        else if (response.status === 402) setApiStatus(`${data.error || `${apiProviderName}: недостаточно доступной квоты или баланса.`} Переключи API-провайдера или проверь тариф.`, 'warning');
        throw Object.assign(new Error(data.error || `Ошибка API: ${response.status}`), { handled: true });
      }
    }
    pending.classList.remove('thinking-bubble');
    pending.querySelector('.bubble-content').innerHTML = markdownToHtml(data.reply || data.error || 'Неизвестная ошибка.');
    const images = (data.images || []).map(item => item.url || (item.b64 ? `data:image/png;base64,${item.b64}` : '')).filter(Boolean);
    images.forEach(src => { const img = document.createElement('img'); img.className='bubble-image'; img.src=src; img.alt='Изображение из ответа'; pending.append(img); });
    const chat = currentChat(); if (chat) { chat.messages.push({ role:'assistant', text:data.reply || data.error || '', images }); saveState(); }
    if (localStorage.getItem('galaxy.speak') === 'true' && data.reply) speakText(data.reply);
  } catch (error) {
    pending.classList.remove('thinking-bubble');
    pending.querySelector('.bubble-content').textContent = error?.message || 'Не удалось связаться с сервером Galaxy.';
    if (!error?.handled && $('mode').value === 'online') setApiStatus('Не удалось связаться с API. Проверь подключение к серверу.', 'error');
  }
  finally { button.disabled = false; $('messages').scrollTop = $('messages').scrollHeight; }
});
$('message-input').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); $('chat-form').requestSubmit(); } });

async function loadMemories() {
  const list = $('memory-list'); list.innerHTML = '<div class="empty">Загрузка…</div>';
  try { const response = await apiFetch(`${API_BASE}/api/memory`); const data = await response.json(); list.innerHTML = '';
    if (!data.memories?.length) { list.innerHTML = '<div class="empty">Память пока пуста.</div>'; return; }
    data.memories.forEach(memory => { const item = document.createElement('div'); item.className='memory-item'; const body=document.createElement('div'); const text=document.createElement('p'); text.textContent=memory.content; const category=document.createElement('small'); category.textContent=memory.category; body.append(text,category); const remove=document.createElement('button'); remove.className='delete'; remove.textContent='Удалить'; remove.addEventListener('click', async()=>{ if(!confirm('Удалить эту запись из памяти?')) return; await apiFetch(`${API_BASE}/api/memory/${encodeURIComponent(memory.id)}`,{method:'DELETE'}); loadMemories(); }); item.append(body,remove); list.append(item); });
  } catch { list.innerHTML='<div class="empty">Не удалось загрузить память. Проверь подключение.</div>'; }
}
$('memory-form').addEventListener('submit', async event => { event.preventDefault(); const content=$('memory-content').value.trim(); if(!content)return; try { const response=await apiFetch(`${API_BASE}/api/memory`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content,category:$('memory-category').value})}); if(!response.ok)throw new Error(); $('memory-content').value=''; loadMemories(); } catch { alert('Не удалось сохранить запись.'); } });

function loadSettings() {
  $('ai-provider-setting').value=selectedAIProvider(); $('theme-setting').value=localStorage.getItem('galaxy.theme')||'dark'; $('accent-setting').value=localStorage.getItem('galaxy.accent')||'purple'; $('speak-setting').checked=localStorage.getItem('galaxy.speak')==='true'; $('memory-setting').checked=localStorage.getItem('galaxy.useMemory')!=='false'; $('default-mode').value=localStorage.getItem('galaxy.mode')||'online'; $('mode').value=$('default-mode').value; $('recognition-language').value=localStorage.getItem('galaxy.recognitionLanguage')||'ru-RU'; $('voice-rate').value=localStorage.getItem('galaxy.voiceRate')||'1';
  const keyStatus = $('galaxy-keys-key-status');
  if (keyStatus) keyStatus.textContent = localStorage.getItem('galaxy.keysApiKey') ? 'Личный ключ сохранён в этом браузере.' : 'Ключ ещё не добавлен.';
  updateProviderSettingStatus();
  if ('speechSynthesis' in window) { const voices=speechSynthesis.getVoices(); const select=$('voice-setting'); const saved=localStorage.getItem('galaxy.voice')||''; select.innerHTML='<option value="">Системный голос</option>'; voices.forEach(v=>{const option=document.createElement('option');option.value=v.name;option.textContent=`${v.name} (${v.lang})`;select.append(option);}); select.value=saved; }
}
function applyAppearance(){ document.body.classList.toggle('light',localStorage.getItem('galaxy.theme')==='light'); document.body.classList.remove('accent-blue','accent-pink','accent-green'); const accent=localStorage.getItem('galaxy.accent'); if(accent&&accent!=='purple')document.body.classList.add(`accent-${accent}`); }
$('ai-provider-setting').addEventListener('change',e=>{localStorage.setItem('galaxy.aiProvider',e.target.value);refreshApiStatus();});
$('save-galaxy-keys-key').addEventListener('click',()=>{
  const input = $('galaxy-keys-key');
  const status = $('galaxy-keys-key-status');
  const key = input.value.trim();
  if (!key) { status.textContent = 'Вставь личный ключ Galaxy Keys.'; return; }
  localStorage.setItem('galaxy.keysApiKey', key);
  input.value = '';
  status.textContent = 'Ключ сохранён в этом браузере.';
  updateProviderSettingStatus();
  if (selectedAIProvider() === 'galaxy-keys') refreshApiStatus();
});
$('theme-setting').addEventListener('change',e=>{localStorage.setItem('galaxy.theme',e.target.value);applyAppearance();}); $('accent-setting').addEventListener('change',e=>{localStorage.setItem('galaxy.accent',e.target.value);applyAppearance();}); $('speak-setting').addEventListener('change',e=>localStorage.setItem('galaxy.speak',String(e.target.checked))); $('memory-setting').addEventListener('change',e=>localStorage.setItem('galaxy.useMemory',String(e.target.checked))); $('default-mode').addEventListener('change',e=>{localStorage.setItem('galaxy.mode',e.target.value);$('mode').value=e.target.value;}); $('mode').value=localStorage.getItem('galaxy.mode')||'online'; $('mode').addEventListener('change',e=>{localStorage.setItem('galaxy.mode',e.target.value);$('default-mode').value=e.target.value;}); $('voice-setting').addEventListener('change',e=>localStorage.setItem('galaxy.voice',e.target.value)); $('recognition-language').addEventListener('change',e=>localStorage.setItem('galaxy.recognitionLanguage',e.target.value)); $('voice-rate').addEventListener('input',e=>localStorage.setItem('galaxy.voiceRate',e.target.value));
function speechPlainText(text) {
  return String(text || '').replace(/```[\s\S]*?```/g, ' Блок кода. ').replace(/`([^`]+)`/g, '$1').replace(/!\[[^\]]*\]\([^)]*\)/g, ' Изображение. ').replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1').replace(/https?:\/\/\S+/g, ' ссылка ').replace(/[#>*_~]/g, '').replace(/\s+/g, ' ').trim();
}
function speakText(text){
  if(!('speechSynthesis' in window)){alert('Озвучивание не поддерживается в этом приложении.');return;}
  speechSynthesis.cancel();
  const clean = speechPlainText(text);
  if (!clean) return;
  const utterance=new SpeechSynthesisUtterance(clean);
  const selected=localStorage.getItem('galaxy.voice');
  const voice=speechSynthesis.getVoices().find(v=>v.name===selected);
  if(voice)utterance.voice=voice;
  utterance.lang=voice?.lang||localStorage.getItem('galaxy.recognitionLanguage')||'ru-RU';
  utterance.rate=Number(localStorage.getItem('galaxy.voiceRate')||1);
  speechSynthesis.speak(utterance);
}
$('test-voice').addEventListener('click',()=>speakText('Привет! Я Galaxy. Проверка голосовых настроек.')); $('open-memory').addEventListener('click',()=>showPage('memory'));
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged=()=>{if(!$('settings-page').classList.contains('hidden'))loadSettings();};
$('voice-input').innerHTML = iconSvg('mic'); $('voice-input').title = 'Голосовой ввод'; $('voice-input').setAttribute('aria-label', 'Голосовой ввод'); $('voice-input').addEventListener('click',()=>{ const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition; if(!SpeechRecognition){alert('Голосовой ввод не поддерживается этим браузером.');return;} if(state.recognition){state.recognition.stop();state.recognition=null;$('voice-input').classList.remove('recording');return;} const recognition=new SpeechRecognition();state.recognition=recognition;$('voice-input').classList.add('recording');recognition.lang=localStorage.getItem('galaxy.recognitionLanguage')||'ru-RU';recognition.interimResults=false;recognition.onresult=e=>{$('message-input').value+=($('message-input').value?' ':'')+e.results[0][0].transcript;};recognition.onerror=()=>alert('Не удалось распознать речь.');recognition.onend=()=>{state.recognition=null;$('voice-input').classList.remove('recording');};recognition.start(); });

$('image-tool').addEventListener('click',()=>{$('image-modal').classList.remove('hidden');$('image-prompt').focus();}); $('close-image-modal').addEventListener('click',()=>$('image-modal').classList.add('hidden')); $('image-modal').addEventListener('click',e=>{if(e.target===$('image-modal'))$('image-modal').classList.add('hidden');});
$('generate-image').addEventListener('click',async()=>{
  const prompt=$('image-prompt').value.trim();
  if(!prompt){$('image-status').textContent='Сначала опиши изображение.';return;}
  const button=$('generate-image');
  button.disabled=true;
  $('image-status').textContent='Создаю изображение…';
  if(!currentChat())newChat();
  addToChat('user',`Создать изображение: ${prompt}`);
  const bubble=renderMessage('assistant','Создаю изображение…');
  const content=bubble.querySelector('.bubble-content');
  const progress=document.createElement('div');
  progress.className='image-progress';
  progress.innerHTML='<div class="image-progress-top"><span class="image-progress-stage">Подготавливаю описание</span><span class="image-progress-value">5%</span></div><div class="image-progress-track"><div class="image-progress-fill"></div></div><div class="image-progress-note">Процент показывает примерный этап обработки</div>';
  content.after(progress);
  const stage=progress.querySelector('.image-progress-stage');
  const value=progress.querySelector('.image-progress-value');
  const fill=progress.querySelector('.image-progress-fill');
  let percent=5;
  const updateProgress=(next,label)=>{
    percent=Math.max(percent,Math.min(92,next));
    value.textContent=`${percent}%`;
    fill.style.width=`${percent}%`;
    stage.textContent=label;
  };
  const progressTimer=setInterval(()=>{
    if(percent<28) updateProgress(28,'Передаю описание модели');
    else if(percent<57) updateProgress(57,'Модель создаёт изображение');
    else if(percent<82) updateProgress(82,'Обрабатываю результат');
  },4500);
  try{
    $('image-modal').classList.add('hidden');
    const response=await apiFetch(`${API_BASE}/api/images/generate`,{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({prompt})
    });
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'Ошибка генерации.');
    const src=data.url||(data.b64?`data:${data.mimeType||'image/png'};base64,${data.b64}`:'');
    if(!src)throw new Error('Модель не вернула изображение.');
    clearInterval(progressTimer);
    updateProgress(100,'Изображение готово');
    value.textContent='100%';
    content.textContent='Готово! Вот созданное изображение:';
    const img=document.createElement('img');
    img.className='bubble-image';
    img.alt=`Созданное изображение по запросу: ${prompt.slice(0,120)}`;
    img.src=src;
    bubble.append(img);
    const chat=currentChat();
    if(chat){
      chat.messages.push({role:'assistant',text:'Готово! Вот созданное изображение:',images:[src]});
      saveState();
    }
  }catch(error){
    clearInterval(progressTimer);
    progress.classList.add('image-progress-error');
    stage.textContent='Не удалось создать изображение';
    value.textContent='Ошибка';
    fill.style.width=`${percent}%`;
    content.textContent=`Ошибка генерации: ${error.message}`;
    const chat=currentChat();
    if(chat){
      chat.messages.push({role:'assistant',text:`Ошибка генерации: ${error.message}`,images:[]});
      saveState();
    }
  }finally{
    clearInterval(progressTimer);
    button.disabled=false;
    $('image-status').textContent='';
  }
});

// File Studio: ask the configured text model to create a file and download it locally.
$('file-create-tool').addEventListener('click',()=>{$('file-modal').classList.remove('hidden');$('file-prompt').focus();});
$('close-file-modal').addEventListener('click',()=>$('file-modal').classList.add('hidden'));
$('file-modal').addEventListener('click',e=>{if(e.target===$('file-modal'))$('file-modal').classList.add('hidden');});
$('generate-file').addEventListener('click',async()=>{
  const prompt=$('file-prompt').value.trim();
  const filename=$('file-name').value.trim()||'result.txt';
  if(!prompt){$('file-status').textContent='Опиши содержимое файла.';return;}
  if(/[\\/:*?"<>|]/.test(filename)||filename==='.'||filename==='..'){$('file-status').textContent='Укажи допустимое имя файла.';return;}
  const button=$('generate-file');button.disabled=true;$('file-status').textContent='Galaxy создаёт файл…';
  try{
    const response=await apiFetch(`${API_BASE}/api/files/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt,filename})});
    const data=await response.json();if(!response.ok)throw new Error(data.error||'Не удалось создать файл.');
    const blob=new Blob([data.content],{type:data.mimeType||'text/plain;charset=utf-8'});
    const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=data.filename||filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
    $('file-status').textContent=`Файл ${data.filename||filename} создан и сохранён.`;
    if(!currentChat())newChat();
    addToChat('user',`Создать файл ${filename}: ${prompt}`);
    addToChat('assistant',`Файл **${data.filename||filename}** создан. Загрузка началась. Проверь содержимое перед запуском или использованием.`);
  }catch(error){$('file-status').textContent=error.message;}
  finally{button.disabled=false;}
});

async function checkServer(){try{const response=await fetch(`${API_BASE}/api/health`);const data=await response.json();$('connection-label').textContent=data.status==='running'?'Сервер подключён':'Сервер недоступен';$('server-info').textContent=data.status==='running'?'Подключён':'Недоступен';$('server-info').style.color=data.status==='running'?'#a8e0bd':'#e6a0a0';}catch{$('connection-label').textContent='Нет подключения';$('server-info').textContent='Недоступен';$('server-info').style.color='#e6a0a0';}}

// Hub and seasonal quest are stored locally. They do not require a server migration.
const HUB_KEY='galaxy.hub.v1', TREE_KEY='galaxy.treeQuest.2026.v1';
const questItems=[
 ['Первое знакомство','Поздоровайся с Galaxy и расскажи, чем хочешь заняться в декабре.','Игрушка-звезда'],
 ['Идея дня','Попроси Galaxy придумать три идеи для небольшого проекта.','Золотой шар'],
 ['Новая заметка','Создай в Galaxy Hub заметку с одной интересной идеей.','Снежинка'],
 ['Проверка знаний','Попроси Galaxy объяснить тебе что-нибудь новое простыми словами.','Красный шар'],
 ['Мини-план','Составь с Galaxy план на завтра из трёх дел.','Гирлянда'],
 ['Творческий день','Попроси Galaxy придумать короткую зимнюю историю.','Колокольчик'],
 ['Проект недели','Добавь один свой проект в Galaxy Hub.','Синий шар'],
 ['Полезный вопрос','Задай Galaxy вопрос о теме, которую давно хотел понять.','Леденец'],
 ['Порядок в делах','Добавь задачу в Hub и отметь её выполненной.','Золотая звезда'],
 ['Новый навык','Попроси Galaxy подсказать один навык, который можно изучить.','Снежный шар'],
 ['День творчества','Попроси Galaxy помочь придумать дизайн или персонажа.','Розовый шар'],
 ['Маленькая цель','Запиши в заметки одну цель на эту неделю.','Фонарик'],
 ['Поищи решение','Расскажи Galaxy о небольшой проблеме и попроси план решения.','Зелёный шар'],
 ['Время для идей','Попроси Galaxy придумать название для вымышленного приложения.','Бант'],
 ['Улучши проект','Выбери проект в Hub и добавь к нему следующую задачу.','Звёздная игрушка'],
 ['Узнай новое','Попроси Galaxy рассказать интересный факт о космосе или технологиях.','Сосулька'],
 ['Подведи итог','Расскажи Galaxy, что получилось у тебя за последние дни.','Серебряный шар'],
 ['План на выходные','Составь с Galaxy спокойный план интересных занятий.','Мини-подарок'],
 ['Сохрани важное','Добавь в Hub заметку с тем, что не хочешь забыть.','Снежный колокольчик'],
 ['Попробуй иначе','Попроси Galaxy предложить другой способ решения знакомой задачи.','Фиолетовый шар'],
 ['День благодарности','Напиши Galaxy, какая его функция оказалась полезной.','Светящаяся звезда'],
 ['Новая задача','Добавь в Hub задачу для одного из своих проектов.','Конфета'],
 ['Твои итоги','Попроси Galaxy помочь подвести итоги декабря.','Большой шар'],
 ['Финал праздника','Поблагодари Galaxy и выбери украшение для верхушки ёлки.','Праздничная звезда']
];
function readHub(){try{return JSON.parse(localStorage.getItem(HUB_KEY))||{projects:[],tasks:[],notes:[],favorites:[]};}catch{return {projects:[],tasks:[],notes:[],favorites:[]};}}
function writeHub(data){localStorage.setItem(HUB_KEY,JSON.stringify(data));}
function hubEntry(title,detail='',actions=[]){const row=document.createElement('div');row.className='hub-entry';const main=document.createElement('div');main.className='hub-entry-main';const strong=document.createElement('strong');strong.textContent=title;main.append(strong);if(detail){const small=document.createElement('small');small.textContent=detail;main.append(small);}row.append(main);actions.forEach(({label,run})=>{const b=document.createElement('button');b.textContent=label;b.addEventListener('click',run);row.append(b);});return row;}
function fillHubList(id,items,empty,make){const box=$(id);box.innerHTML='';if(!items.length){const e=document.createElement('div');e.className='hub-empty';e.textContent=empty;box.append(e);return;}items.forEach(item=>box.append(make(item)));}
function renderHub(){const d=readHub();const done=d.tasks.filter(x=>x.done).length; $('hub-stats').innerHTML=`<div class="hub-stat"><strong>${d.projects.length}</strong><span>Проектов</span></div><div class="hub-stat"><strong>${done}/${d.tasks.length}</strong><span>Задач выполнено</span></div><div class="hub-stat"><strong>${d.notes.length}</strong><span>Заметок</span></div>`;
 fillHubList('hub-projects',d.projects,'Пока нет проектов. Создай первый!',x=>hubEntry(x.title,x.description,[{label:'Удалить',run:()=>{const v=readHub();v.projects=v.projects.filter(a=>a.id!==x.id);writeHub(v);renderHub();}}]));
 fillHubList('hub-tasks',d.tasks,'Задач пока нет.',x=>hubEntry(x.title,x.done?'Выполнено':'В процессе',[{label:x.done?'↶':'✓',run:()=>{const v=readHub();const a=v.tasks.find(a=>a.id===x.id);if(a)a.done=!a.done;writeHub(v);renderHub();}},{label:'×',run:()=>{const v=readHub();v.tasks=v.tasks.filter(a=>a.id!==x.id);writeHub(v);renderHub();}}]));
 fillHubList('hub-notes',d.notes,'Заметок пока нет.',x=>hubEntry(x.title,x.body,[{label:'Удалить',run:()=>{const v=readHub();v.notes=v.notes.filter(a=>a.id!==x.id);writeHub(v);renderHub();}}]));
 fillHubList('hub-favorites',d.favorites,'Пока ничего не закреплено.',x=>hubEntry(x.title,x.body,[{label:'Убрать',run:()=>{const v=readHub();v.favorites=v.favorites.filter(a=>a.id!==x.id);writeHub(v);renderHub();}}]));}
function addHubItem(kind){const title=prompt(kind==='projects'?'Название проекта':kind==='tasks'?'Текст задачи':'Заголовок заметки');if(!title?.trim())return;const d=readHub(),item={id:makeId(),title:title.trim().slice(0,100)};if(kind==='projects')item.description=(prompt('Краткое описание проекта (необязательно)')||'').slice(0,300);if(kind==='notes')item.body=(prompt('Текст заметки')||'').slice(0,2000);if(kind==='tasks')item.done=false;d[kind].unshift(item);writeHub(d);renderHub();}
$('add-project').addEventListener('click',()=>addHubItem('projects'));$('add-task').addEventListener('click',()=>addHubItem('tasks'));$('add-note').addEventListener('click',()=>addHubItem('notes'));
$('add-favorite').addEventListener('click',()=>{const title=prompt('Что сохранить в избранное?');if(!title?.trim())return;const body=prompt('Комментарий или ссылка (необязательно)')||'';const d=readHub();d.favorites.unshift({id:makeId(),title:title.trim().slice(0,100),body:body.slice(0,500)});writeHub(d);renderHub();});
$('continue-work').addEventListener('click',()=>{showPage('chat');$('message-input').value='Давай продолжим работу над моими проектами. Помоги определить следующий шаг.';$('message-input').focus();});
const questStartDate=new Date(2026,11,7), questEndDate=new Date(2026,11,30);
function localDay(d){return new Date(d.getFullYear(),d.getMonth(),d.getDate());}
function questState(){try{return JSON.parse(localStorage.getItem(TREE_KEY))||{completed:[],started:[]};}catch{return {completed:[],started:[]};}}
function renderTreeQuest(){const now=localDay(new Date());const start=localDay(questStartDate);const day=Math.floor((now-start)/86400000);const active=Math.max(0,Math.min(23,day));const data=questState();const q=questItems[active];const date=new Date(2026,11,7+active);$('quest-date').textContent=date.toLocaleDateString('ru-RU',{day:'numeric',month:'long'});$('quest-title').textContent=q[0];$('quest-description').textContent=q[1];$('quest-reward').textContent=`Награда: ${q[2]} ✨`;
 const inPeriod=day>=0&&day<24;const done=data.completed.includes(active);$('quest-start').disabled=!inPeriod||done;$('quest-start').textContent=done?'Задание выполнено':(data.started.includes(active)?'Продолжить в чате':'Начать задание');$('quest-complete').disabled=!inPeriod||done||!data.started.includes(active);$('quest-foot').textContent=done?'Украшение добавлено на ёлку. Возвращайся за следующим заданием завтра.':!inPeriod?(day<0?'Задания начнутся 7 декабря.':'Все 24 задания завершены! С праздником!'):'Нажми «Начать задание», выполни его с Galaxy, затем подтверди выполнение.';
 const ornaments=$('tree-ornaments');ornaments.innerHTML='';data.completed.forEach(()=>{const b=document.createElement('i');b.className='tree-bauble';ornaments.append(b);});$('tree-progress').textContent=`${data.completed.length} из 24 украшений`;
 const cal=$('quest-calendar');cal.innerHTML='';questItems.forEach((item,i)=>{const b=document.createElement('div');b.className='quest-day'+(data.completed.includes(i)?' done':'')+(i===active&&inPeriod?' today':'')+(i>day?' locked':'');b.innerHTML=`<strong>${7+i}</strong>${data.completed.includes(i)?'✓':i>day?'🔒':'День'}`;cal.append(b);});}
$('quest-start').addEventListener('click',()=>{const now=localDay(new Date()),day=Math.floor((now-localDay(questStartDate))/86400000);if(day<0||day>23)return;const d=questState();if(!d.started.includes(day))d.started.push(day);localStorage.setItem(TREE_KEY,JSON.stringify(d));const q=questItems[day];showPage('chat');$('message-input').value=q[1];$('message-input').focus();renderTreeQuest();});
$('quest-complete').addEventListener('click',()=>{const day=Math.floor((localDay(new Date())-localDay(questStartDate))/86400000);const d=questState();if(day<0||day>23||!d.started.includes(day)||d.completed.includes(day))return;d.completed.push(day);localStorage.setItem(TREE_KEY,JSON.stringify(d));renderTreeQuest();});

function startSnowfall() {
  const layer = $('snow-layer');
  if (!layer || layer.childElementCount) return;
  const count = window.matchMedia('(max-width: 760px)').matches ? 24 : 38;
  for (let i = 0; i < count; i++) {
    const flake = document.createElement('span');
    flake.className = 'snowflake'; flake.textContent = '❄';
    flake.style.left = `${Math.random() * 100}%`;
    flake.style.fontSize = `${8 + Math.random() * 12}px`;
    flake.style.opacity = `${0.25 + Math.random() * 0.55}`;
    flake.style.animationDuration = `${9 + Math.random() * 13}s`;
    flake.style.animationDelay = `${-Math.random() * 20}s`;
    flake.style.setProperty('--snow-drift', `${-45 + Math.random() * 90}px`);
    layer.append(flake);
  }
}
loadState(); if(!currentChat())newChat(); else {renderChat();renderHistory();} applyAppearance(); startSnowfall(); checkServer(); refreshApiStatus(); initAccount();
// Hub and seasonal quest are stored locally.
const HUB_KEY = 'galaxy.hub.v1';
const TREE_KEY = 'galaxy.treeQuest.2026.v1';

const questItems = [
  ['Первое знакомство','Поздоровайся с Galaxy и расскажи, чем хочешь заняться в декабре.','Игрушка-звезда'],
  ['Идея дня','Попроси Galaxy придумать три идеи для небольшого проекта.','Золотой шар'],
  ['Новая заметка','Создай в Galaxy Hub заметку с одной интересной идеей.','Снежинка'],
  ['Проверка знаний','Попроси Galaxy объяснить тебе что-нибудь новое простыми словами.','Красный шар'],
  ['Мини-план','Составь с Galaxy план на завтра из трёх дел.','Гирлянда'],
  ['Творческий день','Попроси Galaxy придумать короткую зимнюю историю.','Колокольчик'],
  ['Проект недели','Добавь один свой проект в Galaxy Hub.','Синий шар'],
  ['Полезный вопрос','Задай Galaxy вопрос о теме, которую давно хотел понять.','Леденец'],
  ['Порядок в делах','Добавь задачу в Hub и отметь её выполненной.','Золотая звезда'],
  ['Новый навык','Попроси Galaxy подсказать один навык, который можно изучить.','Снежный шар'],
  ['День творчества','Попроси Galaxy помочь придумать дизайн или персонажа.','Розовый шар'],
  ['Маленькая цель','Запиши в заметки одну цель на эту неделю.','Фонарик'],
  ['Поищи решение','Расскажи Galaxy о небольшой проблеме и попроси план решения.','Зелёный шар'],
  ['Время для идей','Попроси Galaxy придумать название для вымышленного приложения.','Бант'],
  ['Улучши проект','Выбери проект в Hub и добавь к нему следующую задачу.','Звёздная игрушка'],
  ['Узнай новое','Попроси Galaxy рассказать интересный факт о космосе или технологиях.','Сосулька'],
  ['Подведи итог','Расскажи Galaxy, что получилось у тебя за последние дни.','Серебряный шар'],
  ['План на выходные','Составь с Galaxy спокойный план интересных занятий.','Мини-подарок'],
  ['Сохрани важное','Добавь в Hub заметку с тем, что не хочешь забыть.','Снежный колокольчик'],
  ['Попробуй иначе','Попроси Galaxy предложить другой способ решения знакомой задачи.','Фиолетовый шар'],
  ['День благодарности','Напиши Galaxy, какая его функция оказалась полезной.','Светящаяся звезда'],
  ['Новая задача','Добавь в Hub задачу для одного из своих проектов.','Конфета'],
  ['Твои итоги','Попроси Galaxy помочь подвести итоги декабря.','Большой шар'],
  ['Финал праздника','Поблагодари Galaxy и выбери украшение для верхушки ёлки.','Праздничная звезда']
];

function readHub() {
  try {
    return JSON.parse(localStorage.getItem(HUB_KEY)) || {
      projects: [], tasks: [], notes: [], favorites: []
    };
  } catch {
    return { projects: [], tasks: [], notes: [], favorites: [] };
  }
}

function writeHub(data) {
  localStorage.setItem(HUB_KEY, JSON.stringify(data));
}

function hubEntry(title, detail = '', actions = []) {
  const row = document.createElement('div');
  row.className = 'hub-entry';

  const main = document.createElement('div');
  main.className = 'hub-entry-main';

  const strong = document.createElement('strong');
  strong.textContent = title;
  main.append(strong);

  if (detail) {
    const small = document.createElement('small');
    small.textContent = detail;
    main.append(small);
  }

  row.append(main);

  actions.forEach(({ label, run }) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.addEventListener('click', run);
    row.append(button);
  });

  return row;
}

function fillHubList(id, items, empty, make) {
  const box = $(id);
  box.innerHTML = '';

  if (!items.length) {
    const element = document.createElement('div');
    element.className = 'hub-empty';
    element.textContent = empty;
    box.append(element);
    return;
  }

  items.forEach(item => box.append(make(item)));
}

function renderHub() {
  const data = readHub();
  const done = data.tasks.filter(item => item.done).length;

  $('hub-stats').innerHTML = `
    <div class="hub-stat"><strong>${data.projects.length}</strong><span>Проектов</span></div>
    <div class="hub-stat"><strong>${done}/${data.tasks.length}</strong><span>Задач выполнено</span></div>
    <div class="hub-stat"><strong>${data.notes.length}</strong><span>Заметок</span></div>
  `;

  fillHubList('hub-projects', data.projects, 'Пока нет проектов. Создай первый!',
    item => hubEntry(item.title, item.description, [{
      label: 'Удалить',
      run: () => {
        const current = readHub();
        current.projects = current.projects.filter(x => x.id !== item.id);
        writeHub(current);
        renderHub();
      }
    }])
  );

  fillHubList('hub-tasks', data.tasks, 'Задач пока нет.',
    item => hubEntry(item.title, item.done ? 'Выполнено' : 'В процессе', [
      {
        label: item.done ? '↶' : '✓',
        run: () => {
          const current = readHub();
          const task = current.tasks.find(x => x.id === item.id);
          if (task) task.done = !task.done;
          writeHub(current);
          renderHub();
        }
      },
      {
        label: '×',
        run: () => {
          const current = readHub();
          current.tasks = current.tasks.filter(x => x.id !== item.id);
          writeHub(current);
          renderHub();
        }
      }
    ])
  );

  fillHubList('hub-notes', data.notes, 'Заметок пока нет.',
    item => hubEntry(item.title, item.body, [{
      label: 'Удалить',
      run: () => {
        const current = readHub();
        current.notes = current.notes.filter(x => x.id !== item.id);
        writeHub(current);
        renderHub();
      }
    }])
  );

  fillHubList('hub-favorites', data.favorites, 'Пока ничего не закреплено.',
    item => hubEntry(item.title, item.body, [{
      label: 'Убрать',
      run: () => {
        const current = readHub();
        current.favorites = current.favorites.filter(x => x.id !== item.id);
        writeHub(current);
        renderHub();
      }
    }])
  );
}

function addHubItem(kind) {
  const title = prompt(
    kind === 'projects' ? 'Название проекта' :
    kind === 'tasks' ? 'Текст задачи' : 'Заголовок заметки'
  );

  if (!title?.trim()) return;

  const data = readHub();
  const item = { id: makeId(), title: title.trim().slice(0, 100) };

  if (kind === 'projects') {
    item.description = (prompt('Краткое описание проекта') || '').slice(0, 300);
  }

  if (kind === 'notes') {
    item.body = (prompt('Текст заметки') || '').slice(0, 2000);
  }

  if (kind === 'tasks') item.done = false;

  data[kind].unshift(item);
  writeHub(data);
  renderHub();
}

$('add-project').addEventListener('click', () => addHubItem('projects'));
$('add-task').addEventListener('click', () => addHubItem('tasks'));
$('add-note').addEventListener('click', () => addHubItem('notes'));

$('add-favorite').addEventListener('click', () => {
  const title = prompt('Что сохранить в избранное?');
  if (!title?.trim()) return;

  const body = prompt('Комментарий или ссылка (необязательно)') || '';
  const data = readHub();

  data.favorites.unshift({
    id: makeId(),
    title: title.trim().slice(0, 100),
    body: body.slice(0, 500)
  });

  writeHub(data);
  renderHub();
});

$('continue-work').addEventListener('click', () => {
  showPage('chat');
  $('message-input').value =
    'Давай продолжим работу над моими проектами. Помоги определить следующий шаг.';
  $('message-input').focus();
});

const questStartDate = new Date(2026, 11, 7);

function localDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function questState() {
  try {
    return JSON.parse(localStorage.getItem(TREE_KEY)) || {
      completed: [],
      started: []
    };
  } catch {
    return { completed: [], started: [] };
  }
}

function renderTreeQuest() {
  const now = localDay(new Date());
  const start = localDay(questStartDate);
  const day = Math.floor((now - start) / 86400000);
  const active = Math.max(0, Math.min(23, day));
  const data = questState();
  const quest = questItems[active];

  const date = new Date(2026, 11, 7 + active);

  $('quest-date').textContent =
    date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });

  $('quest-title').textContent = quest[0];
  $('quest-description').textContent = quest[1];
  $('quest-reward').textContent = `Награда: ${quest[2]} ✨`;

  const inPeriod = day >= 0 && day < 24;
  const done = data.completed.includes(active);

  $('quest-start').disabled = !inPeriod || done;
  $('quest-start').textContent = done
    ? 'Задание выполнено'
    : data.started.includes(active)
      ? 'Продолжить в чате'
      : 'Начать задание';

  $('quest-complete').disabled =
    !inPeriod || done || !data.started.includes(active);

  $('quest-foot').textContent = done
    ? 'Украшение добавлено на ёлку. Возвращайся за следующим заданием завтра.'
    : !inPeriod
      ? (day < 0 ? 'Задания начнутся 7 декабря.' : 'Все 24 задания завершены!')
      : 'Нажми «Начать задание», выполни его с Galaxy, затем подтверди выполнение.';

  const ornaments = $('tree-ornaments');
  ornaments.innerHTML = '';

  data.completed.forEach(() => {
    const ornament = document.createElement('i');
    ornament.className = 'tree-bauble';
    ornaments.append(ornament);
  });

  $('tree-progress').textContent =
    `${data.completed.length} из 24 украшений`;

  const calendar = $('quest-calendar');
  calendar.innerHTML = '';

  questItems.forEach((item, index) => {
    const button = document.createElement('div');
    button.className = 'quest-day' +
      (data.completed.includes(index) ? ' done' : '') +
      (index === active && inPeriod ? ' today' : '') +
      (index > day ? ' locked' : '');

    button.innerHTML = `
      <strong>${7 + index}</strong>
      ${data.completed.includes(index) ? '✓' : index > day ? '🔒' : 'День'}
    `;

    calendar.append(button);
  });
}

$('quest-start').addEventListener('click', () => {
  const now = localDay(new Date());
  const day = Math.floor((now - localDay(questStartDate)) / 86400000);

  if (day < 0 || day > 23) return;

  const data = questState();

  if (!data.started.includes(day)) data.started.push(day);

  localStorage.setItem(TREE_KEY, JSON.stringify(data));

  showPage('chat');
  $('message-input').value = questItems[day][1];
  $('message-input').focus();

  renderTreeQuest();
});

$('quest-complete').addEventListener('click', () => {
  const day = Math.floor(
    (localDay(new Date()) - localDay(questStartDate)) / 86400000
  );

  const data = questState();

  if (
    day < 0 ||
    day > 23 ||
    !data.started.includes(day) ||
    data.completed.includes(day)
  ) return;

  data.completed.push(day);
  localStorage.setItem(TREE_KEY, JSON.stringify(data));

  renderTreeQuest();
});

function startSnowfall() {
  const layer = $('snow-layer');

  if (!layer || layer.childElementCount) return;

  const count = window.matchMedia('(max-width: 760px)').matches ? 24 : 38;

  for (let i = 0; i < count; i++) {
    const flake = document.createElement('span');

    flake.className = 'snowflake';
    flake.textContent = '❄';
    flake.style.left = `${Math.random() * 100}%`;
    flake.style.fontSize = `${8 + Math.random() * 12}px`;
    flake.style.opacity = `${0.25 + Math.random() * 0.55}`;
    flake.style.animationDuration = `${9 + Math.random() * 13}s`;
    flake.style.animationDelay = `${-Math.random() * 20}s`;
    flake.style.setProperty('--snow-drift', `${-45 + Math.random() * 90}px`);

    layer.append(flake);
  }
}

// Запуск Galaxy
loadState();

if (!currentChat()) {
  newChat();
} else {
  renderChat();
  renderHistory();
}

applyAppearance();
startSnowfall();
checkServer();
refreshApiStatus();
initAccount();
