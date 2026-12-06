const $ = id => document.getElementById(id);
const API_BASE = (window.GALAXY_API_BASE_URL || '').replace(/\/$/, '');
const state = { attachments: [], chats: [], draftChat: null, currentChatId: null, recognition: null, voiceReplyPending: false, voiceModeActive: false, voiceModeRecognizer: null, voiceModeSpeaking: false, token: localStorage.getItem('galaxy.authToken') || '', user: null };

function loadState() { state.chats = []; state.currentChatId = null; }
let saveTimer;
function saveState() {
  if (!state.token || !state.currentChatId || state.draftChat?.id === state.currentChatId) return;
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
const isAndroidApp = () => Boolean(window.Capacitor?.isNativePlatform?.() && window.Capacitor?.getPlatform?.() === 'android');
const nativePlugins = () => window.Capacitor?.Plugins || {};
let mobileAuthListenerReady = false;
let nativeVoicesCache = [];
let mobileAuthLastUrl = '';

function getAndroidAppPlugin() { return nativePlugins().App || null; }
function getAndroidBrowserPlugin() { return nativePlugins().Browser || null; }

async function startAndroidGoogleLogin() {
  const status = $('account-status');
  try {
    const App = getAndroidAppPlugin();
    const Browser = getAndroidBrowserPlugin();
    if (!App?.addListener || !Browser?.open) {
      throw new Error('Не удалось подключить Android-плагины App/Browser. Нужна новая APK-сборка.');
    }
    if (!mobileAuthListenerReady) initAndroidDeepLinks();
    const stateValue = (window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`);
    localStorage.setItem('galaxy.mobileAuthState', stateValue);
    const loginUrl = new URL('/', 'https://galaxy-ai-q09e.onrender.com');
    loginUrl.searchParams.set('galaxy_mobile', '1');
    loginUrl.searchParams.set('state', stateValue);
    status.textContent = 'Открываю безопасный вход Google…';
    await Browser.open({ url: loginUrl.toString() });
    status.textContent = 'Войди в Google. Если Galaxy не откроется автоматически, нажми «Вернуться в Galaxy» на странице после входа.';
  } catch (error) { status.textContent = error?.message || 'Не удалось открыть Google-вход.'; }
}

async function finishAndroidGoogleLogin(urlString) {
  if (!urlString || urlString === mobileAuthLastUrl) return;
  let url;
  try { url = new URL(urlString); } catch { return; }
  if (url.protocol !== 'galaxy:' || url.hostname !== 'auth') return;
  mobileAuthLastUrl = urlString;
  try {
    const code = url.searchParams.get('code') || '';
    const returnedState = url.searchParams.get('state') || '';
    const expectedState = localStorage.getItem('galaxy.mobileAuthState') || '';
    if (!code || !expectedState || returnedState !== expectedState) throw new Error('Возврат из Google не прошёл проверку. Попробуй войти ещё раз.');
    const response = await fetch(`${API_BASE}/api/auth/mobile-code/exchange`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, state: returnedState })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось завершить вход в Galaxy.');
    localStorage.removeItem('galaxy.mobileAuthState');
    state.token = data.token; state.user = data.user;
    localStorage.setItem('galaxy.authToken', state.token);
    await loadAccountChats(); updateAccountUI(); $('account-modal').classList.add('hidden');
    $('account-status').textContent = 'Вход выполнен.';
    try { await getAndroidBrowserPlugin()?.close?.(); } catch {}
  } catch (error) {
    mobileAuthLastUrl = '';
    $('account-status').textContent = error?.message || 'Не удалось завершить вход.';
  }
}

function initAndroidDeepLinks() {
  if (!isAndroidApp() || mobileAuthListenerReady) return;
  const App = getAndroidAppPlugin();
  if (!App?.addListener) return;
  mobileAuthListenerReady = true;
  App.addListener('appUrlOpen', event => { if (event?.url) finishAndroidGoogleLogin(event.url); });
  if (typeof App.getLaunchUrl === 'function') {
    App.getLaunchUrl().then(result => { if (result?.url) finishAndroidGoogleLogin(result.url); })
      .catch(error => console.warn('Galaxy: getLaunchUrl failed:', error));
  }
  App.addListener('appStateChange', async ({ isActive }) => {
    if (!isActive || typeof App.getLaunchUrl !== 'function') return;
    try { const result = await App.getLaunchUrl(); if (result?.url) finishAndroidGoogleLogin(result.url); }
    catch (error) { console.warn('Galaxy: could not check Android launch URL:', error); }
  });
}

window.handleGoogleCredential = async function(response) {
  const status = $('account-status'); status.textContent = 'Проверяю аккаунт Google…';
  try {
    const result = await fetch(`${API_BASE}/api/auth/google`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({credential:response.credential})});
    const data = await result.json(); if (!result.ok) throw new Error(data.error || 'Ошибка входа.');
    const params = new URLSearchParams(window.location.search);
    if (params.get('galaxy_mobile') === '1') {
      const mobileState = params.get('state') || '';
      const handoff = await fetch(`${API_BASE}/api/auth/mobile-code`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${data.token}` },
        body: JSON.stringify({ state: mobileState })
      });
      const handoffData = await handoff.json();
      if (!handoff.ok) throw new Error(handoffData.error || 'Не удалось вернуть вход в приложение.');
      const returnUrl = `galaxy://auth?code=${encodeURIComponent(handoffData.code)}&state=${encodeURIComponent(mobileState)}`;
      // Android browsers may block an automatic custom-scheme redirect; keep a visible tap target.
      document.body.innerHTML = `
        <main style="min-height:100vh;display:grid;place-items:center;padding:24px;background:#111018;color:#fff;font-family:system-ui;text-align:center">
          <section style="max-width:420px">
            <h2>Google-вход выполнен</h2>
            <p>Вернись в приложение Galaxy, чтобы завершить вход.</p>
            <a id="galaxy-return-link" href="${returnUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" style="display:inline-block;padding:14px 22px;border-radius:14px;background:#8b5cf6;color:white;text-decoration:none;font-weight:700">Вернуться в Galaxy</a>
            <p style="opacity:.7;font-size:13px;margin-top:18px">Если приложение не открылось автоматически, нажми кнопку выше.</p>
          </section>
        </main>`;
      setTimeout(() => { window.location.href = returnUrl; }, 350);
      return;
    }
    state.token=data.token; state.user=data.user; localStorage.setItem('galaxy.authToken',state.token);
    await loadAccountChats(); updateAccountUI(); $('account-modal').classList.add('hidden');
  } catch(error) { status.textContent=error.message; }
};
async function refreshChatTitlesFromServer() {
  if (!state.token) return;
  try {
    const response = await apiFetch(`${API_BASE}/api/chats`);
    if (!response.ok) return;
    const data = await response.json();
    const remoteChats = Array.isArray(data.chats) ? data.chats : [];
    let changed = false;
    for (const remote of remoteChats) {
      const local = state.chats.find(chat => chat.id === remote.id);
      if (local && remote.title && local.title !== remote.title) {
        local.title = remote.title;
        changed = true;
      }
    }
    if (changed) {
      renderHistory();
      if (currentChat()) $('page-title').textContent = currentChat().title || 'Новый чат';
    }
  } catch (error) {
    console.warn('Galaxy: chat title refresh failed', error);
  }
}

async function loadAccountChats() {
  const response=await apiFetch(`${API_BASE}/api/chats`); if(!response.ok) throw new Error('Не удалось загрузить историю аккаунта.');
  const data=await response.json(); state.chats=Array.isArray(data.chats)?data.chats:[]; state.draftChat=null; state.currentChatId=state.chats[0]?.id||null;
  if(!currentChat()) newChat(); renderChat(); renderHistory();
}
function updateAccountUI() { $('account-button').textContent=state.user?(state.user.name||state.user.email):'Войти'; $('sign-out').classList.toggle('hidden',!state.user); }
let googleButtonInitialized = false;
let googleButtonRetryTimer = null;
let googleClientIdPromise = null;

function getGoogleClientId() {
  const configured = String(window.GALAXY_GOOGLE_CLIENT_ID || '').trim();
  if (configured && !configured.includes('PASTE_')) return Promise.resolve(configured);

  if (!googleClientIdPromise) {
    const configUrl = API_BASE ? `${API_BASE}/api/config` : '/api/config';
    googleClientIdPromise = fetch(configUrl, { cache: 'no-store' })
      .then(response => {
        if (!response.ok) throw new Error(`Config endpoint returned ${response.status}`);
        return response.json();
      })
      .then(config => {
        const clientId = String(config.googleClientId || '').trim();
        if (clientId) window.GALAXY_GOOGLE_CLIENT_ID = clientId;
        return clientId;
      })
      .catch(error => {
        console.warn('Galaxy: could not load Google Client ID from server:', error);
        return '';
      });
  }
  return googleClientIdPromise;
}

function setupGoogleButton(attempt = 0) {
  const target = $('google-signin');
  if (!target || googleButtonInitialized) return;

  if (isAndroidApp()) {
    target.innerHTML = '<button type="button" class="primary-btn" id="android-google-signin">Продолжить с Google</button>';
    $('android-google-signin').addEventListener('click', startAndroidGoogleLogin);
    googleButtonInitialized = true;
    return;
  }

  getGoogleClientId().then(clientId => {
    if (googleButtonInitialized) return;
    if (!clientId) {
      $('account-status').textContent = 'Google-вход не настроен. Проверь переменную GOOGLE_CLIENT_ID в Render Environment.';
      return;
    }

    if (window.google?.accounts?.id) {
      try {
        window.google.accounts.id.initialize({ client_id: clientId, callback: window.handleGoogleCredential });
        target.innerHTML = '';
        window.google.accounts.id.renderButton(target, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', width: 280 });
        googleButtonInitialized = true;
        $('account-status').textContent = '';
        if (googleButtonRetryTimer) clearTimeout(googleButtonRetryTimer);
        googleButtonRetryTimer = null;
        return;
      } catch (error) {
        $('account-status').textContent = 'Не удалось загрузить Google-вход. Проверь Client ID и разрешённый адрес сайта в Google Cloud.';
        console.error('Google button initialization failed:', error);
        return;
      }
    }

    if (attempt < 40 && !googleButtonRetryTimer) {
      googleButtonRetryTimer = setTimeout(() => {
        googleButtonRetryTimer = null;
        setupGoogleButton(attempt + 1);
      }, 250);
    } else if (attempt >= 40) {
      $('account-status').textContent = 'Google Sign-In не загрузился. Проверь подключение к accounts.google.com и обнови страницу.';
    }
  });
}
async function initAccount() {
  initAndroidDeepLinks();
  $('account-button').addEventListener('click',()=>{$('account-modal').classList.remove('hidden');setupGoogleButton();});
  $('account-close').addEventListener('click',()=>$('account-modal').classList.add('hidden'));
  $('sign-out').addEventListener('click',()=>{state.token='';state.user=null;state.chats=[];state.draftChat=null;state.currentChatId=null;localStorage.removeItem('galaxy.authToken');newChat();updateAccountUI();$('account-modal').classList.add('hidden');});
  if(state.token) {
    try { const response=await apiFetch(`${API_BASE}/api/auth/me`); if(!response.ok)throw new Error(); state.user=(await response.json()).user; await loadAccountChats(); }
    catch { state.token='';state.user=null;state.chats=[];state.draftChat=null;state.currentChatId=null;localStorage.removeItem('galaxy.authToken');newChat(); }
  }
  updateAccountUI(); setupGoogleButton();
}
function currentChat() { return state.chats.find(c => c.id === state.currentChatId) || (state.draftChat?.id === state.currentChatId ? state.draftChat : null); }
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
  const content = document.createElement('div'); content.className = 'bubble-content'; content.dataset.rawText = String(text || ''); content.innerHTML = markdownToHtml(text || '');
  bubble.append(who, content);
  for (const image of images) { const img = document.createElement('img'); img.className = 'bubble-image'; img.alt = 'Изображение Galaxy'; img.src = image; bubble.append(img); }
  const actions = document.createElement('div'); actions.className = 'bubble-actions';
  const copy = document.createElement('button'); copy.type = 'button'; copy.className = 'icon-action'; copy.title = 'Копировать ответ'; copy.setAttribute('aria-label', 'Копировать ответ'); copy.innerHTML = iconSvg('copy');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text || ''); copy.innerHTML = iconSvg('check'); copy.title = 'Скопировано'; setTimeout(() => { copy.innerHTML = iconSvg('copy'); copy.title = 'Копировать ответ'; }, 1200); }
    catch { const area = document.createElement('textarea'); area.value = text || ''; document.body.append(area); area.select(); document.execCommand('copy'); area.remove(); }
  });
  actions.append(copy);
  if (role === 'assistant' && text) { const speak = document.createElement('button'); speak.type = 'button'; speak.className = 'icon-action'; speak.title = 'Озвучить ответ'; speak.setAttribute('aria-label', 'Озвучить ответ'); speak.innerHTML = iconSvg('speaker'); speak.disabled = text === 'Galaxy думает…'; speak.addEventListener('click', async () => { const messageText = String(content.dataset.rawText || content.innerText || '').trim(); if (!messageText || messageText === 'Galaxy думает…') return; try { await speakText(messageText); } catch (error) { console.warn('Galaxy: message speech failed:', error); } }); actions.append(speak); }
  bubble.append(actions); messages.append(bubble); messages.scrollTop = messages.scrollHeight; return bubble;
}
function addToChat(role, text, images = []) {
  const chat = currentChat(); if (!chat) return;
  if (state.draftChat?.id === chat.id && role === 'user') {
    state.chats.push(chat); state.draftChat = null;
  }
  chat.messages.push({ role, text, images });
  saveState(); renderHistory(); return renderMessage(role, text, images);
}
async function generateConversationTitle(chat, userMessage, assistantReply) {
  if (!chat || !userMessage) return;
  try {
    const response = await apiFetch(`${API_BASE}/api/chats/title`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userMessage, assistantReply })
    });
    if (!response.ok) return;
    const data = await response.json();
    const title = String(data.title || '').trim().replace(/[\r\n]+/g, ' ').slice(0, 48);
    if (!title) return;
    chat.title = title; saveState(); renderHistory();
    if (currentChat()?.id === chat.id) $('page-title').textContent = title;
  } catch (error) { console.warn('Galaxy: title generation failed:', error); }
}
const WELCOME_PHRASES = [
  'С чего начнём?',
  'Что сегодня исследуем?',
  'Есть идея? Давай разберёмся.',
  'О чём поговорим?',
  'Готов помочь с новым проектом.',
  'Какую задачу решим сегодня?',
  'Что у тебя на уме?',
  'Давай создадим что-нибудь интересное.',
  'Слушаю тебя. Что будем делать?',
  'Любопытно, что придумаем сегодня?'
];
function getWelcomePhrase(chat) {
  if (!chat) return WELCOME_PHRASES[0];
  if (!chat.welcomePhrase) {
    const previous = state.lastWelcomePhrase || '';
    const choices = WELCOME_PHRASES.filter(phrase => phrase !== previous);
    chat.welcomePhrase = choices[Math.floor(Math.random() * choices.length)] || WELCOME_PHRASES[0];
    state.lastWelcomePhrase = chat.welcomePhrase;
  }
  return chat.welcomePhrase;
}
function renderChat() {
  const messages = $('messages'); messages.innerHTML = '';
  const chat = currentChat();
  if (!chat || !chat.messages.length) {
    const welcome = document.createElement('div');
    welcome.className = 'welcome';
    welcome.innerHTML = '<img class="welcome-orb" src="assets/galaxy-icon.png" alt="Galaxy"><h2 class="welcome-title"></h2><p>Я Galaxy. Могу помочь с вопросами, идеями, текстами и кодом.</p><div class="suggestions"><button data-prompt="Объясни мне сложную тему простыми словами">Объяснить тему</button><button data-prompt="Помоги написать или исправить код">Помочь с кодом</button><button data-prompt="Помоги придумать идею для проекта">Придумать проект</button></div>';
    welcome.querySelector('.welcome-title').textContent = getWelcomePhrase(chat);
    messages.append(welcome);
  } else chat.messages.forEach(m => renderMessage(m.role, m.text, m.images || []));
  $('page-title').textContent = chat?.title || 'Новый чат';
}
function renderHistory() {
  const list = $('chat-history'); list.innerHTML = '';
  const clearButton = $('delete-all-chats');
  if (clearButton) clearButton.disabled = state.chats.length === 0;
  if (!state.chats.length) { list.innerHTML = '<div class="history-empty">Здесь появятся разговоры</div>'; return; }
  [...state.chats].reverse().forEach(chat => {
    const row = document.createElement('div'); row.className = 'history-row';
    const selectButton = document.createElement('button');
    selectButton.type = 'button';
    selectButton.className = `history-item ${chat.id === state.currentChatId ? 'active' : ''}`;
    selectButton.title = chat.title || 'Новый чат';
    const icon = document.createElement('b'); icon.textContent = '◌';
    const title = document.createElement('span'); title.textContent = chat.title || 'Новый чат';
    selectButton.append(icon, title);
    selectButton.addEventListener('click', () => {
      state.currentChatId = chat.id; saveState(); renderChat(); renderHistory(); showPage('chat'); closeSidebar();
    });

    const moreButton = document.createElement('button');
    moreButton.type = 'button'; moreButton.className = 'history-more';
    moreButton.textContent = '⋯'; moreButton.title = 'Действия с чатом';
    moreButton.setAttribute('aria-label', `Действия: ${chat.title || 'Новый чат'}`);
    const menu = document.createElement('div'); menu.className = 'history-menu hidden';
    const renameButton = document.createElement('button'); renameButton.type = 'button'; renameButton.textContent = 'Переименовать';
    const deleteButton = document.createElement('button'); deleteButton.type = 'button'; deleteButton.textContent = 'Удалить'; deleteButton.className = 'danger';
    moreButton.addEventListener('click', event => {
      event.stopPropagation();
      document.querySelectorAll('.history-menu').forEach(other => { if (other !== menu) other.classList.add('hidden'); });
      const opening = menu.classList.contains('hidden');
      if (opening) {
        const rect = moreButton.getBoundingClientRect();
        menu.style.position = 'fixed';
        menu.style.left = `${Math.max(8, Math.min(rect.right - 150, window.innerWidth - 158))}px`;
        menu.style.right = 'auto';
        menu.style.top = `${Math.min(rect.bottom + 4, window.innerHeight - 96)}px`;
      }
      menu.classList.toggle('hidden');
    });
    renameButton.addEventListener('click', event => { event.stopPropagation(); menu.classList.add('hidden'); renameChat(chat.id); });
    deleteButton.addEventListener('click', event => { event.stopPropagation(); menu.classList.add('hidden'); deleteChat(chat.id); });
    menu.append(renameButton, deleteButton);
    row.append(selectButton, moreButton, menu); list.append(row);
  });
}

async function renameChat(chatId) {
  const chat = state.chats.find(item => item.id === chatId);
  if (!chat) return;
  const nextTitle = window.prompt('Новое название чата:', chat.title || 'Новый чат');
  if (nextTitle === null) return;
  const title = nextTitle.trim().replace(/[\r\n]+/g, ' ').slice(0, 60);
  if (!title) { window.alert('Название не может быть пустым.'); return; }
  chat.title = title;
  renderHistory();
  if (state.currentChatId === chatId) renderChat();
  if (state.token) {
    try {
      const response = await apiFetch(`${API_BASE}/api/chats/${encodeURIComponent(chat.id)}`, {
        method: 'PUT', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({title: chat.title, messages: chat.messages})
      });
      if (!response.ok) throw new Error('Не удалось сохранить название на сервере.');
    } catch (error) {
      console.warn('Galaxy: rename chat failed', error);
      window.alert('Название изменено здесь, но не удалось синхронизировать его с сервером.');
    }
  }
}

async function deleteChat(chatId) {
  const chat = state.chats.find(item => item.id === chatId);
  if (!chat) return;
  if (!window.confirm(`Удалить чат «${chat.title || 'Новый чат'}»? Это действие нельзя отменить.`)) return;
  clearTimeout(saveTimer);
  if (state.token) {
    try {
      const response = await apiFetch(`${API_BASE}/api/chats/${encodeURIComponent(chatId)}`, {method: 'DELETE'});
      if (!response.ok) throw new Error('Не удалось удалить чат на сервере.');
    } catch (error) {
      console.warn('Galaxy: delete chat failed', error);
      window.alert('Не удалось удалить чат с сервера. Попробуй ещё раз.');
      return;
    }
  }
  state.chats = state.chats.filter(item => item.id !== chatId);
  if (state.currentChatId === chatId) {
    state.currentChatId = state.chats[0]?.id || null;
    if (!state.currentChatId) { newChat(); return; }
    renderChat();
  }
  renderHistory();
}

async function deleteAllChats() {
  if (!state.chats.length) return;
  if (!window.confirm(`Удалить все чаты (${state.chats.length})? Это действие нельзя отменить.`)) return;
  clearTimeout(saveTimer);
  if (state.token) {
    try {
      const results = await Promise.all(state.chats.map(chat => apiFetch(`${API_BASE}/api/chats/${encodeURIComponent(chat.id)}`, {method: 'DELETE'})));
      if (results.some(response => !response.ok)) throw new Error('Не все чаты удалось удалить.');
    } catch (error) {
      console.warn('Galaxy: delete all chats failed', error);
      window.alert('Не удалось удалить все чаты с сервера. Попробуй ещё раз.');
      return;
    }
  }
  state.chats = []; state.draftChat = null; state.currentChatId = null;
  newChat();
}

document.addEventListener('click', () => document.querySelectorAll('.history-menu').forEach(menu => menu.classList.add('hidden')));
function newChat() { const chat = { id: makeId(), title: 'Новый чат', messages: [], createdAt: Date.now() }; getWelcomePhrase(chat); state.draftChat = chat; state.currentChatId = chat.id; renderChat(); renderHistory(); showPage('chat'); $('message-input').focus(); }
function showPage(page) {
  ['chat','memory','settings'].forEach(name => { $(`${name}-page`).classList.toggle('hidden', name !== page); document.querySelector(`.nav[data-page="${name}"]`)?.classList.toggle('active', name === page); });
  $('page-title').textContent = page === 'chat' ? (currentChat()?.title || 'Новый чат') : page === 'memory' ? 'Память' : 'Настройки';
  if (page === 'memory') loadMemories(); if (page === 'settings') loadSettings();
}
function closeSidebar() { $('sidebar').classList.remove('open'); $('sidebar-scrim').classList.remove('show'); }
function openSidebar() { $('sidebar').classList.add('open'); $('sidebar-scrim').classList.add('show'); }

$('new-chat').addEventListener('click', newChat);
$('delete-all-chats').addEventListener('click', deleteAllChats);
document.querySelectorAll('.nav').forEach(button => button.addEventListener('click', () => { showPage(button.dataset.page); closeSidebar(); }));
$('menu-toggle').addEventListener('click', openSidebar); $('sidebar-close').addEventListener('click', closeSidebar); $('sidebar-scrim').addEventListener('click', closeSidebar);
$('messages').addEventListener('click', event => { const account = event.target.closest('[data-open-account]'); if (account) { $('account-modal').classList.remove('hidden'); setupGoogleButton(); return; } const button = event.target.closest('[data-prompt]'); if (button) { $('message-input').value = button.dataset.prompt; $('message-input').focus(); } });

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

function detectTaskKind(message, attachments = []) {
  const value = String(message || '').toLowerCase();
  if (/(создай|сгенерируй|нарисуй|изобрази|generate|create|draw)/.test(value) && /(изображ|картин|рисунок|фото|image|picture|illustration)/.test(value)) return 'image';
  if (/найди|поищи|поиск|в интернете|актуальн|последн(ие|яя|юю) новости|источник|ссылк/.test(value)) return 'search';
  if (attachments.length) return 'analysis';
  return 'normal';
}
function startProcessingStatus(bubble, kind) {
  const content = bubble.querySelector('.bubble-content');
  const labels = {
    normal: ['Формирую ответ…', 'Galaxy обрабатывает запрос…', 'Секунду, разбираюсь…', 'Подбираю ответ…', 'Изучаю твой запрос…', 'Сейчас всё подготовлю…'],
    search: ['Ищу информацию в интернете…'],
    analysis: ['Анализирую…'],
    image: ['Создаю изображение…']
  };
  const details = {
    search: 'Ищу подходящие материалы и проверяю найденные источники',
    analysis: 'Изучаю вложения и извлекаю полезную информацию',
    image: 'Подготавливаю изображение по твоему описанию'
  };
  const status = document.createElement('div'); status.className = 'processing-status';
  const dot = document.createElement('span'); dot.className = 'processing-status-dot';
  const title = document.createElement('span'); title.className = 'processing-status-text';
  const sub = document.createElement('span'); sub.className = 'processing-status-sub';
  status.append(dot, title, sub); content.replaceChildren(status);
  let index = 0;
  const update = () => {
    title.textContent = labels[kind][index % labels[kind].length];
    sub.textContent = details[kind] || 'Готовлю ответ на твой запрос';
    index++;
  };
  update();
  const timer = kind === 'normal' ? setInterval(update, 1650) : null;
  return {
    finish(reply) {
      if (timer) clearInterval(timer);
      content.dataset.rawText = String(reply || '');
      content.innerHTML = markdownToHtml(reply || 'Неизвестная ошибка.');
    },
    fail(message) {
      if (timer) clearInterval(timer);
      content.dataset.rawText = String(message || '');
      content.textContent = message || 'Не удалось получить ответ.';
    }
  };
}

$('chat-form').addEventListener('submit', async event => {
  event.preventDefault(); const input = $('message-input'); const message = input.value.trim();
  if (!message && !state.attachments.length) return;
  const speakThisReply = state.voiceReplyPending || localStorage.getItem('galaxy.speak') === 'true';
  state.voiceReplyPending = false;
  if (!currentChat()) newChat();
  const attachments = state.attachments.splice(0); updateAttachmentPreview(); input.value = '';
  const attachmentNames = attachments.map(a => a.name).join(', ');
  addToChat('user', `${message}${attachmentNames ? `\n\nФайлы: ${attachmentNames}` : ''}`);
  const pending = renderMessage('assistant','Galaxy думает…');
  const taskKind = detectTaskKind(message, attachments);
  const processing = startProcessingStatus(pending, taskKind);
  const button = $('send-button'); button.disabled = true;
  try {
    const response = await apiFetch(`${API_BASE}/api/chat`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ message: message || 'Проанализируй прикреплённые файлы.', mode:$('mode').value, attachments, useMemory: localStorage.getItem('galaxy.useMemory') !== 'false' }) });
    const data = await response.json();
    const finalReply = data.reply || data.error || 'Неизвестная ошибка.';
    processing.finish(finalReply);
    const images = (data.images || []).map(item => item.url || (item.b64 ? `data:image/png;base64,${item.b64}` : '')).filter(Boolean);
    images.forEach(src => { const img = document.createElement('img'); img.className='bubble-image'; img.src=src; img.alt='Изображение из ответа'; pending.append(img); });
    const chat = currentChat(); if (chat) { chat.messages.push({ role:'assistant', text:finalReply, images }); saveState(); }
    if (chat && chat.messages.filter(item => item.role === 'user').length === 1 && data.reply) {
      const firstUserMessage = chat.messages.find(item => item.role === 'user')?.text || message;
      await generateConversationTitle(chat, firstUserMessage, data.reply);
    } else { refreshChatTitlesFromServer(); }
    const pendingSpeak = pending.querySelector('.bubble-actions .icon-action[aria-label="Озвучить ответ"]');
    if (pendingSpeak) pendingSpeak.disabled = false;
    if (speakThisReply && data.reply) {
      if (state.voiceModeActive) {
        state.voiceModeSpeaking = true;
        setVoiceModeStatus('speaking');
      }
      try { await speakText(data.reply); }
      catch (speechError) {
        console.warn('Galaxy: reply speech failed:', speechError);
        if (state.voiceModeActive) setVoiceModeStatus('error', 'Не удалось озвучить ответ. Проверь настройки голоса.');
      }
      if (state.voiceModeActive) {
        state.voiceModeSpeaking = false;
        await startVoiceModeListening();
      }
    }
  } catch {
    processing.fail('Не удалось связаться с сервером Galaxy.');
    const pendingSpeak = pending.querySelector('.bubble-actions .icon-action[aria-label="Озвучить ответ"]');
    if (pendingSpeak) pendingSpeak.disabled = true;
    if (state.voiceModeActive) setVoiceModeStatus('error', 'Не удалось получить ответ. Нажми на круг, чтобы повторить.');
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
  $('theme-setting').value=localStorage.getItem('galaxy.theme')||'dark';
  $('accent-setting').value=localStorage.getItem('galaxy.accent')||'purple';
  $('speak-setting').checked=localStorage.getItem('galaxy.speak')==='true';
  $('memory-setting').checked=localStorage.getItem('galaxy.useMemory')!=='false';
  $('default-mode').value=localStorage.getItem('galaxy.mode')||'online';
  $('mode').value=$('default-mode').value;
  $('recognition-language').value=localStorage.getItem('galaxy.recognitionLanguage')||'ru-RU';
  $('voice-rate').value=localStorage.getItem('galaxy.voiceRate')||'1';
  refreshVoiceOptions();
}

if ('speechSynthesis' in window) window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoiceOptions);

function refreshVoiceOptions() {
  const select = $('voice-setting');
  if (!select) return;
  if (isAndroidApp()) {
    loadNativeVoiceOptions();
    return;
  }
  const voices = ('speechSynthesis' in window) ? window.speechSynthesis.getVoices() : [];
  const saved = localStorage.getItem('galaxy.voice') || '';
  select.innerHTML = '<option value="">Системный голос</option>';
  voices.forEach(voice => {
    const option = document.createElement('option');
    // voiceURI distinguishes voices that share the same display name.
    option.value = voice.voiceURI || `${voice.name}::${voice.lang}`;
    option.textContent = `${voice.name || 'Голос'} (${voice.lang || 'язык неизвестен'})`;
    select.append(option);
  });
  select.value = saved;
  if (saved && select.value !== saved) {
    const legacyVoice = voices.find(voice => voice.name === saved);
    if (legacyVoice) {
      select.value = legacyVoice.voiceURI || `${legacyVoice.name}::${legacyVoice.lang}`;
      localStorage.setItem('galaxy.voice', select.value);
    } else localStorage.removeItem('galaxy.voice');
  }
}

async function loadNativeVoiceOptions() {
  if (!isAndroidApp()) return;
  const tts = nativePlugins().TextToSpeech;
  if (!tts?.getSupportedVoices) return;
  try {
    const result = await tts.getSupportedVoices();
    const voices = Array.isArray(result?.voices) ? result.voices : [];
    nativeVoicesCache = voices;
    const select = $('voice-setting');
    let saved = localStorage.getItem('galaxy.nativeVoice') || '';
    select.innerHTML = '<option value="">Системный голос</option>';
    voices.forEach((voice, index) => {
      const option = document.createElement('option');
      // Android's plugin exposes the unique engine voice name as voiceURI;
      // its `name` field is only the language/country and is often duplicated.
      option.value = voice.voiceURI || String(index);
      const uniqueName = voice.voiceURI || voice.name || `Голос ${index + 1}`;
      option.textContent = `${uniqueName} (${voice.lang || 'система'})`;
      select.append(option);
    });
    // Migrate the old index-based setting to a stable unique voice identifier.
    if (saved && /^\d+$/.test(saved) && voices[Number(saved)]) {
      saved = voices[Number(saved)].voiceURI || saved;
      localStorage.setItem('galaxy.nativeVoice', saved);
    }
    select.value = saved;
    if (saved && select.value !== saved) localStorage.removeItem('galaxy.nativeVoice');
  } catch (error) {
    console.warn('Galaxy: native voice list unavailable:', error);
  }
}

async function ensureNativeVoices() {
  if (nativeVoicesCache.length) return nativeVoicesCache;
  const tts = nativePlugins().TextToSpeech;
  if (!tts?.getSupportedVoices) return nativeVoicesCache;
  try {
    const result = await tts.getSupportedVoices();
    nativeVoicesCache = Array.isArray(result?.voices) ? result.voices : [];
  } catch (error) {
    console.warn('Galaxy: cannot load voices before speech:', error);
  }
  return nativeVoicesCache;
}

function applyAppearance(){ document.body.classList.toggle('light',localStorage.getItem('galaxy.theme')==='light'); document.body.classList.remove('accent-blue','accent-pink','accent-green'); const accent=localStorage.getItem('galaxy.accent'); if(accent&&accent!=='purple')document.body.classList.add(`accent-${accent}`); }
$('theme-setting').addEventListener('change',e=>{localStorage.setItem('galaxy.theme',e.target.value);applyAppearance();}); $('accent-setting').addEventListener('change',e=>{localStorage.setItem('galaxy.accent',e.target.value);applyAppearance();}); $('speak-setting').addEventListener('change',e=>localStorage.setItem('galaxy.speak',String(e.target.checked))); $('memory-setting').addEventListener('change',e=>localStorage.setItem('galaxy.useMemory',String(e.target.checked))); $('default-mode').addEventListener('change',e=>{localStorage.setItem('galaxy.mode',e.target.value);$('mode').value=e.target.value;}); $('mode').value=localStorage.getItem('galaxy.mode')||'online'; $('mode').addEventListener('change',e=>{localStorage.setItem('galaxy.mode',e.target.value);$('default-mode').value=e.target.value;}); $('voice-setting').addEventListener('change',e=>{if(isAndroidApp())localStorage.setItem('galaxy.nativeVoice',e.target.value);else localStorage.setItem('galaxy.voice',e.target.value);}); $('recognition-language').addEventListener('change',e=>localStorage.setItem('galaxy.recognitionLanguage',e.target.value)); $('voice-rate').addEventListener('input',e=>localStorage.setItem('galaxy.voiceRate',e.target.value));

function speechPlainText(text) {
  let value = String(text || '')
    .replace(/```[\s\S]*?```/g, ' Блок кода. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' Изображение. ')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ссылка ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, ' и ')
    .replace(/&lt;/gi, ' меньше ')
    .replace(/&gt;/gi, ' больше ')
    .replace(/\r/g, '')
    .split('\n')
    .map(line => line
      .replace(/^\s{0,3}#{1,6}\s*/, '')
      .replace(/^\s*(?:(?:\d{1,2}[.)])|[-*•])\s+/, '')
      .replace(/^\s*>+\s*/, '')
      .replace(/^\s*[-_*]{3,}\s*$/, ''))
    .join(' ')
    .replace(/(?<=\d)\s*\/\s*(?=\d)/g, ', ')
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, ' ')
    .replace(/[#>*_~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return value;
}

function detectSpeechLanguage(text, preferred = 'ru-RU') {
  const sample = String(text || '');
  if (/[ґєії]/i.test(sample)) return 'uk-UA';
  if (/[а-яё]/i.test(sample)) return 'ru-RU';
  if (/[a-z]/i.test(sample)) return 'en-US';
  return preferred || 'ru-RU';
}

// Split mixed-language messages into natural language runs. Android TTS voices are
// language-specific: an English voice cannot reliably pronounce Russian/Ukrainian.
function splitSpeechByLanguage(text, preferred = 'ru-RU') {
  const tokens = String(text || '').match(/[А-Яа-яЁёҐґЄєІіЇї]+|[A-Za-z]+|\d+(?:[.,]\d+)*|[^\p{L}\p{N}]+/gu) || [];
  const chunks = [];
  let current = null;
  const initialLanguage = detectSpeechLanguage(text, preferred);
  for (const token of tokens) {
    let lang = null;
    if (/[А-Яа-яЁёҐґЄєІіЇї]/.test(token)) lang = /[ҐґЄєІіЇї]/.test(token) ? 'uk-UA' : 'ru-RU';
    else if (/[A-Za-z]/.test(token)) lang = 'en-US';
    if (!lang) lang = current?.lang || initialLanguage;
    if (!current || current.lang !== lang) {
      current = { lang, text: token };
      chunks.push(current);
    } else current.text += token;
  }
  return chunks.filter(chunk => chunk.text.trim());
}

async function stopSpeech() {
  const tts = nativePlugins().TextToSpeech;
  if (isAndroidApp() && tts?.stop) {
    try { await tts.stop(); } catch (error) { console.warn('Galaxy: native TTS stop failed:', error); }
  }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  state.voiceModeSpeaking = false;
}

async function speakText(text) {
  const clean = speechPlainText(text);
  if (!clean) return;
  const preferredLang = localStorage.getItem('galaxy.recognitionLanguage') || 'ru-RU';
  const rate = Math.max(0.7, Math.min(1.3, Number(localStorage.getItem('galaxy.voiceRate') || 1)));
  const nativeTts = isAndroidApp() ? nativePlugins().TextToSpeech : null;

  if (nativeTts?.speak) {
    try {
      await nativeTts.stop?.();
      await ensureNativeVoices();
      const selectedValue = localStorage.getItem('galaxy.nativeVoice') || '';
      const selectedIndex = selectedValue
        ? nativeVoicesCache.findIndex(voice => voice.voiceURI === selectedValue)
        : -1;
      // Keep compatibility with a previously saved numeric index.
      const legacyIndex = selectedIndex < 0 && /^\d+$/.test(selectedValue) ? Number(selectedValue) : -1;
      const resolvedIndex = selectedIndex >= 0 ? selectedIndex : legacyIndex;
      const selectedVoice = resolvedIndex >= 0 ? nativeVoicesCache[resolvedIndex] : null;
      const chunks = splitSpeechByLanguage(clean, preferredLang);
      for (const chunk of chunks) {
        const lang = chunk.lang || preferredLang;
        if (nativeTts.isLanguageSupported) {
          const support = await nativeTts.isLanguageSupported({ lang });
          if (support?.supported === false) throw new Error(`На устройстве нет голосовых данных для ${lang}.`);
        }
        const languageMatches = voice => voice?.lang && voice.lang.toLowerCase().split('-')[0] === lang.toLowerCase().split('-')[0];
        const matchingIndex = nativeVoicesCache.findIndex(languageMatches);
        const selectedMatches = selectedVoice && languageMatches(selectedVoice);
        const voiceIndex = selectedMatches ? resolvedIndex : matchingIndex;
        const options = { text: chunk.text, lang, rate, pitch: 1, volume: 1, queueStrategy: 1 };
        if (voiceIndex >= 0) options.voice = voiceIndex;
        await nativeTts.speak(options);
      }
      return;
    } catch (error) {
      console.warn('Galaxy: native TTS failed, trying browser speech:', error);
    }
  }

  if ('speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined') {
    const browserVoices = window.speechSynthesis.getVoices();
    const selectedId = localStorage.getItem('galaxy.voice') || '';
    const selectedVoice = browserVoices.find(item =>
      (item.voiceURI || `${item.name}::${item.lang}`) === selectedId || item.name === selectedId
    );
    const chunks = splitSpeechByLanguage(clean, preferredLang);
    for (const chunk of chunks) {
      await new Promise((resolve, reject) => {
        const utterance = new SpeechSynthesisUtterance(chunk.text);
        const matches = voice => voice?.lang && voice.lang.toLowerCase().split('-')[0] === chunk.lang.toLowerCase().split('-')[0];
        const voice = selectedVoice && matches(selectedVoice) ? selectedVoice : browserVoices.find(matches);
        if (voice) utterance.voice = voice;
        utterance.lang = voice?.lang || chunk.lang;
        utterance.rate = rate;
        utterance.onend = () => resolve();
        utterance.onerror = event => {
          if (event.error === 'canceled' || event.error === 'interrupted') resolve();
          else reject(new Error(event.error || 'speech synthesis failed'));
        };
        window.speechSynthesis.speak(utterance);
      });
    }
    return;
  }
  throw new Error('На устройстве нет доступного движка озвучивания.');
}

function setMicRecording(active) {
  const button = $('voice-input');
  if (!button) return;
  button.classList.toggle('recording', active);
  button.title = active ? 'Идёт запись' : 'Голосовой режим';
  button.setAttribute('aria-label', button.title);
}

function setVoiceModeStatus(status, message) {
  const modal = $('voice-mode');
  const orb = $('voice-mode-orb');
  const label = $('voice-mode-status');
  const detail = $('voice-mode-detail');
  if (!modal || !orb || !label || !detail) return;
  modal.dataset.state = status;
  orb.classList.toggle('is-listening', status === 'listening');
  orb.classList.toggle('is-thinking', status === 'thinking');
  orb.classList.toggle('is-speaking', status === 'speaking');
  label.textContent = status === 'listening' ? 'Слушаю тебя' :
    status === 'thinking' ? 'Galaxy думает' :
    status === 'speaking' ? 'Galaxy говорит' :
    status === 'error' ? 'Не получилось' : 'Голосовой режим';
  detail.textContent = message || (status === 'listening' ? 'Говори — после паузы я отправлю сообщение' :
    status === 'thinking' ? 'Готовлю ответ…' :
    status === 'speaking' ? 'Можешь нажать на круг, чтобы перебить меня' :
    status === 'error' ? 'Нажми на круг, чтобы попробовать снова' : 'Нажми на круг, чтобы начать говорить');
}

function stopVoiceRecognition() {
  const active = state.voiceModeRecognizer;
  state.voiceModeRecognizer = null;
  if (!active) return;
  try {
    if (active.kind === 'native') active.plugin.stop?.();
    else active.stop?.();
  } catch (error) { console.warn('Galaxy: stop voice recognition failed:', error); }
}

function closeVoiceMode() {
  state.voiceModeActive = false;
  stopVoiceRecognition();
  stopSpeech();
  $('voice-mode')?.classList.add('hidden');
  setMicRecording(false);
}

function openVoiceMode() {
  state.voiceModeActive = true;
  $('voice-mode').classList.remove('hidden');
  setVoiceModeStatus('idle');
  startVoiceModeListening();
}

function submitVoiceTranscript(transcript) {
  const clean = String(transcript || '').trim();
  if (!clean) {
    setVoiceModeStatus('error', 'Не расслышал. Нажми на круг и повтори.');
    return;
  }
  $('message-input').value = clean;
  state.voiceReplyPending = true;
  setVoiceModeStatus('thinking');
  $('chat-form').requestSubmit();
}

async function startVoiceModeListening() {
  if (!state.voiceModeActive || state.voiceModeRecognizer || state.voiceModeSpeaking) return;
  const language = localStorage.getItem('galaxy.recognitionLanguage') || 'ru-RU';
  setVoiceModeStatus('listening');
  setMicRecording(true);

  if (isAndroidApp()) {
    const plugin = nativePlugins().SpeechRecognition;
    if (!plugin?.start) {
      setMicRecording(false);
      setVoiceModeStatus('error', 'Голосовой модуль не найден в APK. Нужна новая Android-сборка.');
      return;
    }
    const session = { kind: 'native', plugin };
    state.voiceModeRecognizer = session;
    try {
      const available = await plugin.available?.();
      if (available && available.available === false) throw new Error('speech recognition unavailable');
      if (plugin.checkPermissions && plugin.requestPermissions) {
        let permissions = await plugin.checkPermissions();
        if (permissions?.speechRecognition !== 'granted') permissions = await plugin.requestPermissions();
        if (permissions?.speechRecognition && permissions.speechRecognition !== 'granted') throw new Error('microphone permission denied');
      }
      const result = await plugin.start({
        language, maxResults: 1, prompt: 'Говори с Galaxy',
        partialResults: false, popup: false
      });
      if (state.voiceModeRecognizer !== session || !state.voiceModeActive) return;
      state.voiceModeRecognizer = null;
      setMicRecording(false);
      submitVoiceTranscript(Array.isArray(result?.matches) ? result.matches[0] : '');
    } catch (error) {
      if (state.voiceModeRecognizer === session) state.voiceModeRecognizer = null;
      setMicRecording(false);
      console.warn('Galaxy: voice mode recognition failed:', error);
      setVoiceModeStatus('error', voiceErrorMessage(error));
    }
    return;
  }

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    setMicRecording(false);
    setVoiceModeStatus('error', 'Этот браузер не поддерживает распознавание речи. Попробуй Chrome.');
    return;
  }
  const recognition = new SpeechRecognition();
  state.voiceModeRecognizer = recognition;
  let transcript = '';
  recognition.lang = language;
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.onresult = event => { transcript = event.results?.[0]?.[0]?.transcript || ''; };
  recognition.onerror = event => {
    if (event.error !== 'aborted') {
      state.voiceModeRecognizer = null;
      setMicRecording(false);
      setVoiceModeStatus('error', voiceErrorMessage(event));
    }
  };
  recognition.onend = () => {
    if (state.voiceModeRecognizer !== recognition || !state.voiceModeActive) return;
    state.voiceModeRecognizer = null;
    setMicRecording(false);
    if (transcript) submitVoiceTranscript(transcript);
    else setVoiceModeStatus('error', 'Не расслышал. Нажми на круг и повтори.');
  };
  try { recognition.start(); }
  catch (error) {
    state.voiceModeRecognizer = null;
    setMicRecording(false);
    setVoiceModeStatus('error', voiceErrorMessage(error));
  }
}

async function toggleVoiceModeOrb() {
  if (state.voiceModeSpeaking) {
    await stopSpeech();
    setVoiceModeStatus('listening', 'Перебивай — я остановил ответ и слушаю тебя');
    await startVoiceModeListening();
    return;
  }
  if (state.voiceModeRecognizer) {
    stopVoiceRecognition();
    setMicRecording(false);
    setVoiceModeStatus('idle', 'Пауза. Нажми на круг, чтобы продолжить');
    return;
  }
  await startVoiceModeListening();
}

function voiceErrorMessage(error) {
  const code = String(error?.error || error?.code || error?.message || '').toLowerCase();
  if (code.includes('permission') || code.includes('denied') || code.includes('not-allowed')) return 'Galaxy не получил доступ к микрофону. Разреши доступ к микрофону в настройках устройства.';
  if (code.includes('no-match') || code.includes('no-speech') || code.includes('empty')) return 'Речь не распознана. Попробуй ещё раз.';
  if (code.includes('network')) return 'Служба распознавания речи недоступна. Проверь интернет.';
  if (code.includes('language') || code.includes('locale')) return 'Для выбранного языка нет распознавания. Выбери другой язык в настройках.';
  return 'Не удалось запустить распознавание. Проверь разрешение микрофона.';
}

$('test-voice').addEventListener('click',()=>speakText('Привет! Я Galaxy. Проверка голосовых настроек.'));
$('stop-voice').addEventListener('click',stopSpeech);
$('open-memory').addEventListener('click',()=>showPage('memory'));
if ('speechSynthesis' in window) window.speechSynthesis.onvoiceschanged=()=>{if(!$('settings-page').classList.contains('hidden'))refreshVoiceOptions();};
$('voice-input').innerHTML = iconSvg('mic'); $('voice-input').title = 'Голосовой режим'; $('voice-input').setAttribute('aria-label', 'Голосовой режим'); $('voice-input').addEventListener('click', openVoiceMode);
$('voice-mode-orb').addEventListener('click', toggleVoiceModeOrb);
$('voice-mode-close').addEventListener('click', closeVoiceMode);
$('voice-mode').addEventListener('click', event => { if (event.target === $('voice-mode')) closeVoiceMode(); });

$('image-tool').addEventListener('click',()=>{$('image-modal').classList.remove('hidden');$('image-prompt').focus();}); $('close-image-modal').addEventListener('click',()=>$('image-modal').classList.add('hidden')); $('image-modal').addEventListener('click',e=>{if(e.target===$('image-modal'))$('image-modal').classList.add('hidden');});
$('generate-image').addEventListener('click',async()=>{ const prompt=$('image-prompt').value.trim(); if(!prompt){$('image-status').textContent='Сначала опиши изображение.';return;} const button=$('generate-image');button.disabled=true;$('image-status').textContent='Создаю изображение…';$('image-status').classList.add('processing-status-text'); try{const response=await apiFetch(`${API_BASE}/api/images/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Ошибка генерации.');const src=data.url||(data.b64?`data:${data.mimeType||'image/png'};base64,${data.b64}`:'');if(!src)throw new Error('Модель не вернула изображение.');if(!currentChat())newChat();addToChat('user',`Создать изображение: ${prompt}`);const bubble=renderMessage('assistant','Готово. Вот созданное изображение:',[src]);const chat=currentChat();chat.messages.push({role:'assistant',text:'Готово. Вот созданное изображение:',images:[src]});saveState();if(chat.messages.filter(item=>item.role==='user').length===1)await generateConversationTitle(chat,`Создать изображение: ${prompt}`,'Создано изображение.');$('image-modal').classList.add('hidden');$('image-status').textContent='';$('image-status').classList.remove('processing-status-text');}catch(error){$('image-status').textContent=error.message;$('image-status').classList.remove('processing-status-text');}finally{button.disabled=false;} });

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
    addToChat('assistant',`Файл **${data.filename||filename}** создан. Загрузка началась. Проверь содержимое перед запуском или использованием.`);const chat=currentChat();if(chat?.messages.filter(item=>item.role==='user').length===1)await generateConversationTitle(chat,`Создать файл ${filename}: ${prompt}`,`Файл ${data.filename||filename} создан.`);
  }catch(error){$('file-status').textContent=error.message;}
  finally{button.disabled=false;}
});

async function checkServer(){try{const response=await fetch(`${API_BASE}/api/health`);const data=await response.json();$('connection-label').textContent=data.status==='running'?'Сервер подключён':'Сервер недоступен';$('server-info').textContent=data.status==='running'?'Подключён':'Недоступен';$('server-info').style.color=data.status==='running'?'#a8e0bd':'#e6a0a0';}catch{$('connection-label').textContent='Нет подключения';$('server-info').textContent='Недоступен';$('server-info').style.color='#e6a0a0';}}
loadState(); if(!currentChat())newChat(); else {renderChat();renderHistory();} applyAppearance(); checkServer(); initAccount();
