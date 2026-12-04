const $ = id => document.getElementById(id);
const API_BASE = (window.GALAXY_API_BASE_URL || '').replace(/\/$/, '');
const state = { attachments: [], chats: [], currentChatId: null, recognition: null };
const STORAGE_KEY = 'galaxy.v03';

function loadState() {
  try { const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); state.chats = Array.isArray(saved.chats) ? saved.chats : []; state.currentChatId = saved.currentChatId || null; } catch {}
}
function saveState() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ chats: state.chats, currentChatId: state.currentChatId })); } catch (error) { console.warn('Galaxy: не удалось сохранить всю историю локально', error); } }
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
function renderMessage(role, text, images = []) {
  const messages = $('messages'); const welcome = messages.querySelector('.welcome'); if (welcome) welcome.remove();
  const bubble = document.createElement('article'); bubble.className = `bubble ${role}`;
  const who = document.createElement('div'); who.className = 'who'; who.textContent = role === 'user' ? 'ВЫ' : 'GALAXY';
  const content = document.createElement('div'); content.className = 'bubble-content'; content.innerHTML = markdownToHtml(text || '');
  bubble.append(who, content);
  for (const image of images) { const img = document.createElement('img'); img.className = 'bubble-image'; img.alt = 'Изображение Galaxy'; img.src = image; bubble.append(img); }
  const actions = document.createElement('div'); actions.className = 'bubble-actions';
  const copy = document.createElement('button'); copy.textContent = 'Копировать'; copy.addEventListener('click', () => navigator.clipboard?.writeText(text || ''));
  actions.append(copy);
  if (role === 'assistant') { const speak = document.createElement('button'); speak.textContent = 'Озвучить'; speak.addEventListener('click', () => speakText(text)); actions.append(speak); }
  bubble.append(actions); messages.append(bubble); messages.scrollTop = messages.scrollHeight; return bubble;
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
  ['chat','memory','settings'].forEach(name => { $(`${name}-page`).classList.toggle('hidden', name !== page); document.querySelector(`.nav[data-page="${name}"]`)?.classList.toggle('active', name === page); });
  $('page-title').textContent = page === 'chat' ? (currentChat()?.title || 'Новый чат') : page === 'memory' ? 'Память' : 'Настройки';
  if (page === 'memory') loadMemories(); if (page === 'settings') loadSettings();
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
  return new Promise((resolve,reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; if (file.type.startsWith('image/')) reader.readAsDataURL(file); else reader.readAsText(file); });
}
$('file-input').addEventListener('change', async event => {
  const files = [...event.target.files]; event.target.value = '';
  for (const file of files) {
    if (state.attachments.reduce((sum, item) => sum + item.size, 0) + file.size > 9 * 1024 * 1024) { alert('Общий размер вложений в одном сообщении не должен превышать 9 МБ.'); break; }
    if (file.size > 5 * 1024 * 1024) { alert(`${file.name}: максимальный размер файла — 5 МБ.`); continue; }
    const textLike = /^(text\/|application\/(json|xml))/.test(file.type) || /\.(txt|md|csv|json|js|ts|html|css|py|cpp|h|c|java|xml|ya?ml|log)$/i.test(file.name);
    const documentLike = file.type === 'application/pdf' || /\.pdf$/i.test(file.name) || /\.docx$/i.test(file.name);
    if (!file.type.startsWith('image/') && !textLike && !documentLike) { alert(`${file.name}: формат пока не поддерживается. Можно добавить изображение, PDF, DOCX или текстовый файл.`); continue; }
    try { state.attachments.push({ name: file.name, type: file.type || (textLike ? 'text/plain' : 'application/octet-stream'), size: file.size, data: (documentLike ? await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file);}) : await readFile(file)) }); }
    catch { alert(`Не удалось прочитать ${file.name}.`); }
  }
  updateAttachmentPreview();
});

$('chat-form').addEventListener('submit', async event => {
  event.preventDefault(); const input = $('message-input'); const message = input.value.trim();
  if (!message && !state.attachments.length) return;
  if (!currentChat()) newChat();
  const attachments = state.attachments.splice(0); updateAttachmentPreview(); input.value = '';
  const attachmentNames = attachments.map(a => a.name).join(', ');
  addToChat('user', `${message}${attachmentNames ? `\n\nФайлы: ${attachmentNames}` : ''}`);
  const pending = renderMessage('assistant','Galaxy думает…'); const button = $('send-button'); button.disabled = true;
  try {
    const response = await fetch(`${API_BASE}/api/chat`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ message: message || 'Проанализируй прикреплённые файлы.', mode:$('mode').value, attachments, useMemory: localStorage.getItem('galaxy.useMemory') !== 'false' }) });
    const data = await response.json();
    pending.querySelector('.bubble-content').innerHTML = markdownToHtml(data.reply || data.error || 'Неизвестная ошибка.');
    const images = (data.images || []).map(item => item.url || (item.b64 ? `data:image/png;base64,${item.b64}` : '')).filter(Boolean);
    images.forEach(src => { const img = document.createElement('img'); img.className='bubble-image'; img.src=src; img.alt='Изображение из ответа'; pending.append(img); });
    const chat = currentChat(); if (chat) { chat.messages.push({ role:'assistant', text:data.reply || data.error || '', images }); saveState(); }
    if (localStorage.getItem('galaxy.speak') === 'true' && data.reply) speakText(data.reply);
  } catch { pending.querySelector('.bubble-content').textContent = 'Не удалось связаться с сервером Galaxy.'; }
  finally { button.disabled = false; $('messages').scrollTop = $('messages').scrollHeight; }
});
$('message-input').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); $('chat-form').requestSubmit(); } });

async function loadMemories() {
  const list = $('memory-list'); list.innerHTML = '<div class="empty">Загрузка…</div>';
  try { const response = await fetch(`${API_BASE}/api/memory`); const data = await response.json(); list.innerHTML = '';
    if (!data.memories?.length) { list.innerHTML = '<div class="empty">Память пока пуста.</div>'; return; }
    data.memories.forEach(memory => { const item = document.createElement('div'); item.className='memory-item'; const body=document.createElement('div'); const text=document.createElement('p'); text.textContent=memory.content; const category=document.createElement('small'); category.textContent=memory.category; body.append(text,category); const remove=document.createElement('button'); remove.className='delete'; remove.textContent='Удалить'; remove.addEventListener('click', async()=>{ if(!confirm('Удалить эту запись из памяти?')) return; await fetch(`${API_BASE}/api/memory/${encodeURIComponent(memory.id)}`,{method:'DELETE'}); loadMemories(); }); item.append(body,remove); list.append(item); });
  } catch { list.innerHTML='<div class="empty">Не удалось загрузить память. Проверь подключение.</div>'; }
}
$('memory-form').addEventListener('submit', async event => { event.preventDefault(); const content=$('memory-content').value.trim(); if(!content)return; try { const response=await fetch(`${API_BASE}/api/memory`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content,category:$('memory-category').value})}); if(!response.ok)throw new Error(); $('memory-content').value=''; loadMemories(); } catch { alert('Не удалось сохранить запись.'); } });

function loadSettings() {
  $('theme-setting').value=localStorage.getItem('galaxy.theme')||'dark'; $('accent-setting').value=localStorage.getItem('galaxy.accent')||'purple'; $('speak-setting').checked=localStorage.getItem('galaxy.speak')==='true'; $('memory-setting').checked=localStorage.getItem('galaxy.useMemory')!=='false'; $('default-mode').value=localStorage.getItem('galaxy.mode')||'online'; $('mode').value=$('default-mode').value;
  if ('speechSynthesis' in window) { const voices=speechSynthesis.getVoices(); const select=$('voice-setting'); const saved=localStorage.getItem('galaxy.voice')||''; select.innerHTML='<option value="">Системный голос</option>'; voices.forEach(v=>{const option=document.createElement('option');option.value=v.name;option.textContent=`${v.name} (${v.lang})`;select.append(option);}); select.value=saved; }
}
function applyAppearance(){ document.body.classList.toggle('light',localStorage.getItem('galaxy.theme')==='light'); document.body.classList.remove('accent-blue','accent-pink','accent-green'); const accent=localStorage.getItem('galaxy.accent'); if(accent&&accent!=='purple')document.body.classList.add(`accent-${accent}`); }
$('theme-setting').addEventListener('change',e=>{localStorage.setItem('galaxy.theme',e.target.value);applyAppearance();}); $('accent-setting').addEventListener('change',e=>{localStorage.setItem('galaxy.accent',e.target.value);applyAppearance();}); $('speak-setting').addEventListener('change',e=>localStorage.setItem('galaxy.speak',String(e.target.checked))); $('memory-setting').addEventListener('change',e=>localStorage.setItem('galaxy.useMemory',String(e.target.checked))); $('default-mode').addEventListener('change',e=>{localStorage.setItem('galaxy.mode',e.target.value);$('mode').value=e.target.value;}); $('mode').value=localStorage.getItem('galaxy.mode')||'online'; $('mode').addEventListener('change',e=>{localStorage.setItem('galaxy.mode',e.target.value);$('default-mode').value=e.target.value;}); $('voice-setting').addEventListener('change',e=>localStorage.setItem('galaxy.voice',e.target.value));
function speakText(text){ if(!('speechSynthesis' in window)){alert('Озвучивание не поддерживается в этом приложении.');return;} speechSynthesis.cancel(); const utterance=new SpeechSynthesisUtterance(text); const selected=localStorage.getItem('galaxy.voice'); const voice=speechSynthesis.getVoices().find(v=>v.name===selected); if(voice)utterance.voice=voice; utterance.lang=voice?.lang||'ru-RU'; speechSynthesis.speak(utterance); }
$('test-voice').addEventListener('click',()=>speakText('Привет! Я Galaxy. Проверка голосовых настроек.')); $('open-memory').addEventListener('click',()=>showPage('memory'));
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged=()=>{if(!$('settings-page').classList.contains('hidden'))loadSettings();};
$('voice-input').addEventListener('click',()=>{ const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition; if(!SpeechRecognition){alert('Голосовой ввод не поддерживается этим браузером.');return;} if(state.recognition){state.recognition.stop();state.recognition=null;return;} const recognition=new SpeechRecognition();state.recognition=recognition;recognition.lang='ru-RU';recognition.interimResults=false;recognition.onresult=e=>{$('message-input').value+=($('message-input').value?' ':'')+e.results[0][0].transcript;};recognition.onerror=()=>alert('Не удалось распознать речь.');recognition.onend=()=>state.recognition=null;recognition.start(); });

$('image-tool').addEventListener('click',()=>{$('image-modal').classList.remove('hidden');$('image-prompt').focus();}); $('close-image-modal').addEventListener('click',()=>$('image-modal').classList.add('hidden')); $('image-modal').addEventListener('click',e=>{if(e.target===$('image-modal'))$('image-modal').classList.add('hidden');});
$('generate-image').addEventListener('click',async()=>{ const prompt=$('image-prompt').value.trim(); if(!prompt){$('image-status').textContent='Сначала опиши изображение.';return;} const button=$('generate-image');button.disabled=true;$('image-status').textContent='Создаю изображение…'; try{const response=await fetch(`${API_BASE}/api/images/generate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Ошибка генерации.');const src=data.url||(data.b64?`data:${data.mimeType||'image/png'};base64,${data.b64}`:'');if(!src)throw new Error('Модель не вернула изображение.');if(!currentChat())newChat();addToChat('user',`Создать изображение: ${prompt}`);const bubble=renderMessage('assistant','Готово. Вот созданное изображение:',[src]);const chat=currentChat();chat.messages.push({role:'assistant',text:'Готово. Вот созданное изображение:',images:[src]});saveState();$('image-modal').classList.add('hidden');$('image-status').textContent='';}catch(error){$('image-status').textContent=error.message;}finally{button.disabled=false;} });
async function checkServer(){try{const response=await fetch(`${API_BASE}/api/health`);const data=await response.json();$('connection-label').textContent=data.status==='running'?'Сервер подключён':'Сервер недоступен';$('server-info').textContent=data.status==='running'?'Подключён':'Недоступен';$('server-info').style.color=data.status==='running'?'#a8e0bd':'#e6a0a0';}catch{$('connection-label').textContent='Нет подключения';$('server-info').textContent='Недоступен';$('server-info').style.color='#e6a0a0';}}
loadState(); if(!currentChat())newChat(); else {renderChat();renderHistory();} applyAppearance(); checkServer();
