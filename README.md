![Thirty CRM — ВК, MAX, Telegram и WhatsApp в одной CRM](thirty/assets/cover.svg)

<p align="center">
  <a href="https://github.com/vitalikdev1/thirty/"><img alt="Звёзды" src="https://img.shields.io/github/stars/vitalikdev1/thirty?style=flat-square&amp;labelColor=103A32&amp;color=BFEA77&amp;logo=github"></a>
  <a href="https://github.com/vitalikdev1/thirty/forks"><img alt="Форки" src="https://img.shields.io/github/forks/vitalikdev1/thirty?style=flat-square&amp;labelColor=103A32&amp;color=BFEA77"></a>
  <a href="https://github.com/vitalikdev1/thirty/pulls"><img alt="Открытые запросы на слияние" src="https://img.shields.io/github/issues-pr/vitalikdev1/thirty?style=flat-square&amp;labelColor=103A32&amp;color=BFEA77"></a>
  <a href="https://github.com/vitalikdev1/thirty/commits/main/"><img alt="Последний коммит" src="https://img.shields.io/github/last-commit/vitalikdev1/thirty?style=flat-square&amp;labelColor=103A32&amp;color=BFEA77"></a>
</p>

<p align="center">
  <a href="thirty/README.md#запуск-и-переход-с-версии-с-ключом"><strong>Установка</strong></a> &nbsp; · &nbsp;
  <a href="thirty/README.md#каналы">Подключение каналов</a> &nbsp; · &nbsp;
  <a href="thirty/inbox/.env.example">Настройки</a> &nbsp; · &nbsp;
  <a href="thirty/README.md#обновление-twenty">Обновление</a>
</p>

# Thirty CRM

**Thirty** — форк [Twenty](https://github.com/twentyhq/twenty) для команд, которые общаются с клиентами в мессенджерах. Менеджер открывает дашборд «Сообщения», видит входящие из четырёх каналов и отвечает из CRM. Клиент получает ответ там, где начал разговор.

![Макет дашборда Thirty с диалогами из четырёх мессенджеров и отправкой сметы в MAX](thirty/assets/inbox.svg)

## От первого сообщения до ответа

1. **Анна пишет в MAX.** В списке диалогов появляется её сообщение с просьбой прислать смету. Рядом с именем виден канал, в заголовке чата — ID собеседника.
2. **Менеджер находит Анну в CRM.** Поиск по имени или фамилии позволяет открыть карточку, проверить данные и привязать диалог. Если Анна позже напишет в Telegram, второй чат можно связать с той же карточкой.
3. **Менеджер отправляет PDF.** Смета уходит Анне в MAX. В переписке остаются файл и текст ответа. Карточку клиента можно снова открыть по имени в заголовке чата.

![Макет привязки диалога к клиенту — поиск по фамилии и ссылка на карточку Анны Орловой](thirty/assets/contact.svg)

## Подключить мессенджер

Можно начать с одного канала. Для каждого подключения нужна учётная запись соответствующей платформы и публичный HTTPS-адрес для входящих событий.

| Канал | Что подключить | Инструкция |
| :--- | :--- | :--- |
| **ВКонтакте** | Сообщения сообщества | [Настроить Callback API →](thirty/README.md#вконтакте) |
| **MAX** | Чат-бот организации | [Подписаться на события →](thirty/README.md#max) |
| **Telegram** | Бот, созданный через BotFather | [Установить вебхук →](thirty/README.md#telegram) |
| **WhatsApp** | Номер WhatsApp Business | [Подключить Cloud API →](thirty/README.md#whatsapp-business) |

**Форматы.** Личные сообщения, JPEG, PNG и PDF до 5 МБ. За один раз можно отправить один файл с подписью до 1024 символов. Групповые чаты, голосовые сообщения, видео и импорт старой переписки пока не поддерживаются.

## Запустить на своём сервере

Для работы нужны развёрнутая CRM из этого форка, Node.js 24 LTS и HTTPS. Сервис переписки запускается отдельно. Виджет открывается по пути `/thirty/` на домене CRM и использует текущую сессию Twenty.

**1. Подготовьте настройки** из корня репозитория.

```sh
cd thirty/inbox
cp .env.example .env
```

**2. Заполните `.env`.** Укажите домен CRM в `CRM_ORIGIN`, идентификатор рабочего пространства в `WORKSPACE_ID` и секреты выбранного канала.

> [!IMPORTANT]
> Перед подключением клиентов задайте `OPERATOR_IDS`. Если оставить список пустым, непривязанные диалоги увидят все участники активного рабочего пространства. Для связанных диалогов сервис дополнительно проверяет доступ к карточке клиента.

**3. Запустите сервис** из каталога `thirty/inbox`.

```sh
node --env-file=.env server.mjs
```

**4. Добавьте виджет.** Настройте прокси так, чтобы он убирал префикс `/thirty/` и передавал запросы на порт `8787`. На дашборде добавьте iFrame с адресом `https://crm.example.com/thirty/`, заменив домен на свой. Зарегистрируйте вебхук мессенджера.

**[Открыть руководство с примером конфигурации Caddy и проверкой подключения →](thirty/README.md)**

## Устройство форка

| Компонент | Назначение |
| :--- | :--- |
| [Виджет](thirty/inbox/app.js) | Список диалогов, поиск клиентов, вложения и ответы |
| [Интеграция с Twenty](thirty/inbox/crm.mjs) | Проверка сессии, рабочего пространства и доступа к записям Person |
| [Каналы](thirty/inbox/channels.mjs) и [файлы](thirty/inbox/media.mjs) | Приём событий и обмен сообщениями через API мессенджеров |
| [Сервис переписки](thirty/inbox/server.mjs) | HTTP API и база SQLite с сообщениями, привязками и файлами |
| [Обновление форка](thirty/update.mjs) | Слияние релизов Twenty с сохранением README, каталога `thirty/` и проверок форка |

История хранится отдельно от карточки клиента. Входящие файлы сохраняются локально при первом скачивании. Включите базу SQLite в резервное копирование вместе с данными CRM.

<details>
<summary><strong>Как проверить изменения перед обновлением</strong></summary>

Из корня репозитория выполните команды для проверки интерфейсного скрипта и HTTP-сценариев с имитацией API провайдеров.

```sh
node --check thirty/inbox/app.js
node --test thirty/inbox/inbox.test.mjs
```

Обновляйте Twenty в отдельной ветке по [инструкции для форка](thirty/README.md#обновление-twenty). На тестовой копии проверьте вход, доступ к карточкам и обмен файлами. Защита файлов действует при использовании скрипта обновления.

</details>

---

Thirty основан на [Twenty CRM](https://github.com/twentyhq/twenty). Спасибо команде и участникам проекта за открытую кодовую базу.

[Лицензии](LICENSE) · [История изменений](https://github.com/vitalikdev1/thirty/commits/main/) · [Проверки Thirty](https://github.com/vitalikdev1/thirty/actions/workflows/thirty.yml)
