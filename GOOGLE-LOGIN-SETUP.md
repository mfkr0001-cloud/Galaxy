# Настройка Google-входа для Galaxy 0.5

## 1. Google Cloud Console
1. Открой https://console.cloud.google.com/ и выбери/создай проект Galaxy.
2. Настрой OAuth consent screen (Google Auth Platform): название приложения, email поддержки и аудиторию согласно требованиям Google.
3. Создай OAuth Client ID типа **Web application**.
4. В Authorized JavaScript origins добавь точный origin сайта Galaxy, например `https://ВАШ-САЙТ.onrender.com`. Для локальной разработки добавь `http://localhost:10000`.
5. Скопируй Client ID. Client Secret в Galaxy не нужен и не должен попадать в клиентский код.

## 2. Вставить Client ID
Открой `public/config.js` и замени:
`PASTE_GOOGLE_WEB_CLIENT_ID_HERE`
на свой Web Client ID.

Client ID не является секретом. Никогда не вставляй сюда Client Secret.

## 3. Render Environment
Добавь следующие переменные в Render → Galaxy Web Service → Environment:
- `GOOGLE_CLIENT_ID` — тот же Web Client ID.
- `SESSION_SECRET` — случайная длинная строка минимум 32 символа. Храни только в Render, не коммить в GitHub.
- `DATABASE_URL` — PostgreSQL Internal Database URL.

Существующие `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` оставь без изменений.

## 4. Обновление
1. Замени файлы из ZIP в корне репозитория.
2. Commit и push в GitHub.
3. Дождись Render deploy.
4. Проверь `/api/health`, затем открой Galaxy и нажми «Войти».

## Поведение
- Гостевые чаты хранятся только в оперативной памяти открытого приложения и не записываются в localStorage или БД. После перезагрузки/закрытия приложения они исчезнут.
- Для Google-аккаунта история и память сохраняются в PostgreSQL с привязкой к Google `sub`.
- Старые глобальные записи памяти не показываются аккаунтам.
- Для аккаунтов необходим PostgreSQL. Если `DATABASE_URL` не задан, сервер не позволит завершить вход.

## Ограничения текущей версии
- Выход удаляет токен из этого клиента; серверный отзыв уже выданных токенов и полноценное удаление аккаунта/всех данных пока не реализованы.
- Google GIS popup работает в обычном браузере. Встроенные WebView/некоторые Android WebView могут ограничивать Google popup; если так произойдёт, понадобится отдельный Android OAuth flow с redirect/deep link.
- Вход и синхронизация требуют интернета.


## Android APK login (system browser)
The Android APK must use the system browser for Google login; Google Identity Services popup inside an embedded WebView can fail with `origin_mismatch`. The APK build now registers the `galaxy://auth` deep link and uses a short-lived, one-time server handoff code to return the session to the app. The hosted web login continues to use the normal Google button.

After applying the patch, push the files to `main`, wait for the Render deploy (because `server.js` adds the one-time handoff endpoints), then wait for the Android workflow and install the newly built APK. Do not install an older APK.
