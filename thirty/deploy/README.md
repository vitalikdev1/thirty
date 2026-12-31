# Thirty CRM на своём сервере

Инструкция для **новой установки** на Ubuntu 24.04 LTS x86-64 с отдельным доменом. В примерах домен — `crm.example.com`. Если уже есть Twenty, не направляйте этот Compose на рабочие тома. Сначала восстановите копию на отдельном сервере и проверьте поддерживаемый путь миграций, старые ключи шифрования и хранилище файлов.

## 1. Сервер и домен

- Для сборки на сервере рекомендую начать с 4 vCPU, 16 ГБ RAM и 60 ГБ свободного SSD. Это ориентир, сборка монорепозитория ресурсоёмкая. При нехватке памяти собирайте образ на другой машине той же архитектуры.
- Создайте DNS-запись A на публичный IPv4 сервера. AAAA добавляйте только при работающем IPv6. TCP 80 и 443 должны вести к Caddy. Остальные сервисы Compose не публикуют порты. SSH оставьте доступным для администрирования.
- До создания первого администратора ограничьте вход на 443 своим IP через сетевой экран провайдера. Оставьте 80 доступным для проверки домена. Если сертификат не выдаётся, проверьте DNS и журналы прокси. Никому не передавайте ссылку на незавершённую регистрацию.
- На сервере с действующим Nginx, Traefik или Caddy не запускайте второй прокси на тех же портах. Дальнейшие команды рассчитаны на свободные 80 и 443.

## 2. Docker и Git

Подключитесь по SSH. Если Docker Engine и плагин Compose уже установлены, проверьте версии и пропустите установку Docker. Для чистой Ubuntu используйте [официальный репозиторий Docker](https://docs.docker.com/engine/install/ubuntu/).

```bash
sudo apt update
sudo apt install -y ca-certificates curl git openssl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "$VERSION_CODENAME")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker version
sudo docker compose version
```

## 3. Скачать форк и создать настройки

Замените домен в первой строке. Выполняйте блоки в Bash. Секреты генерируются на сервере. Сохраните их в защищённом хранилище. Не отправляйте .env и inbox.env в Git, чат или логи.

```bash
DOMAIN=crm.example.com
git clone --branch main --single-branch https://github.com/vitalikdev1/thirty.git "$HOME/thirty"
cd "$HOME/thirty/thirty/deploy"
bash init.sh "$DOMAIN"
sudo docker compose config --quiet
```

Не генерируйте ключи заново при перезапуске или обновлении. Пароль PostgreSQL применяется при создании пустого тома. Ключ ENCRYPTION_KEY нужен для расшифровки данных и проверки сессий.

## 4. Собрать и запустить CRM

Рабочий каталог для всех следующих команд — `$HOME/thirty/thirty/deploy`. При сборке используется цель `twenty` из Dockerfile форка. Сервер и фоновый обработчик используют один локальный образ. Обычный Compose из packages/twenty-docker загружает оригинальный образ Twenty.

```bash
sudo docker compose build server
sudo docker compose up -d --wait --wait-timeout 600
sudo docker compose ps
sudo docker compose logs --tail=80 server worker proxy
sudo docker compose exec -T server curl -fsS http://localhost:3000/healthz
```

На первом старте сервер создаёт структуру БД и запускает миграции. Не переходите к рабочим данным при сообщении `Upgrade completed with errors`. При готовности работают db, redis, server, worker и proxy. [Caddy получает сертификат автоматически](https://caddyserver.com/docs/automatic-https). Проверьте с разрешённого IP адрес `https://crm.example.com/healthz`.

Откройте `https://crm.example.com`, создайте первый аккаунт по электронной почте, задайте пароль и создайте рабочее пространство. Сохраните доступ владельца. Проверьте ограничения регистрации и приглашений, затем откройте 443 для пользователей и провайдеров. Для отправки писем и восстановления паролей потребуется отдельно настроить SMTP. В базовой конфигурации почтового сервера нет.

## 5. Включить переписку

1. В браузере откройте инструменты разработчика → Network, обновите страницу CRM и найдите запрос GetCurrentUser к /metadata. В Response скопируйте только значения `data.currentUser.currentWorkspace.id` и `data.currentUser.id`. Не копируйте cookie и заголовки авторизации.
2. Выполните `nano inbox.env`. Впишите первый UUID в WORKSPACE_ID, второй в OPERATOR_IDS. Для нескольких операторов перечислите их ID через запятую. Пустой OPERATOR_IDS открывает непривязанные чаты всем участникам пространства. CRM_ORIGIN и DATABASE задаёт Compose. Не меняйте рабочее пространство у уже созданной базы.
3. Укажите секреты нужных каналов по [инструкции для MAX, Telegram, ВК и WhatsApp](../README.md#каналы). Настраивайте вебхуки после запуска контейнера. Для работы сессии виджет и CRM должны открываться на одном HTTPS-домене.

```bash
sudo install -d -o 1000 -g 1000 -m 700 data
grep -q '^COMPOSE_PROFILES=' .env || echo 'COMPOSE_PROFILES=messengers' >> .env
sudo docker compose config --quiet
sudo docker compose up -d inbox
sudo docker compose logs --tail=40 inbox
```

Проверка с внешнего компьютера, замените домен. Первый адрес должен вернуть 200, второй без сессии — 401.

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://crm.example.com/thirty/
curl -sS -o /dev/null -w '%{http_code}\n' https://crm.example.com/thirty/threads
```

Добавьте на дашборд «Сообщения» виджет iFrame с адресом `https://crm.example.com/thirty/` и сохраните. Caddy снимает префикс /thirty/ перед передачей запроса сервису. Подключите вебхуки по адресам `/thirty/hooks/max`, `/thirty/hooks/telegram`, `/thirty/hooks/vk` и `/thirty/hooks/whatsapp` на том же домене. Проверьте сообщение, ответ, PDF и переход к клиенту на тестовом аккаунте.

После редактирования inbox.env выполните `sudo docker compose up -d --force-recreate inbox`. Если переписка не нужна, пропустите раздел 5. До включения профиля адрес /thirty/ недоступен.

## 6. Обслуживание

- Состояние и ошибки — `sudo docker compose ps` и `sudo docker compose logs --tail=100 server worker proxy`. При ошибке 502 на /thirty/ проверьте профиль messengers, WORKSPACE_ID и права на data. Если контейнер сообщает об ошибке доступа к SQLite, проверьте владельца каталога (UID 1000 в стандартном Docker).
- При потере доступа к файлам проверьте том `thirty_files`. Redis хранит очередь в `thirty_redis`, PostgreSQL — в `thirty_postgres`. Не выполняйте `docker compose down -v` для рабочей установки.
- Перед обновлением сделайте согласованную резервную копию. Ниже пример с остановкой на время копирования для стандартного Docker без rootless. Команда `stop inbox` нужна только при включённом профиле.

```bash
set -e
umask 077
backup="$HOME/thirty-backup-$(date +%Y%m%d-%H%M%S)"
mkdir "$backup"
git rev-parse HEAD > "$backup/commit"
sudo docker compose stop proxy worker server
if grep -qx 'COMPOSE_PROFILES=messengers' .env; then sudo docker compose stop inbox; fi
sudo docker compose exec -T db pg_dump -U postgres -Fc default > "$backup/crm.dump"
sudo docker compose exec -T db pg_restore -l < "$backup/crm.dump" >/dev/null
sudo docker compose stop redis
for volume in thirty_files thirty_redis; do
  mountpoint=$(sudo docker volume inspect -f '{{.Mountpoint}}' "$volume")
  sudo tar -C "$mountpoint" -czf - . > "$backup/$volume.tgz"
done
cp .env inbox.env "$backup/"
if [ -d data ]; then sudo tar -czf - data > "$backup/inbox.tgz"; fi
sudo docker compose up -d
```

Если блок завершился ошибкой после остановки, вернитесь в рабочий каталог, проверьте причину и запустите `sudo docker compose up -d`. Зашифруйте копию, перенесите её с сервера и проверьте восстановление на отдельной машине.

## 7. Обновить рабочий сервер из main своего форка

Сначала проверьте релиз на тестовой копии. Для обновления работающего сервера используйте main форка после слияния и проверок. Ветка разработки Twenty может содержать незавершённые миграции.

```bash
cd "$HOME/thirty/thirty/deploy"
git pull --ff-only origin main
VERSION=$(sed -n "s/^export const TWENTY_CURRENT_VERSION = '\([^']*\)'.*/\1/p" ../../packages/twenty-server/src/engine/core-modules/upgrade/constants/twenty-current-version.constant.ts)
test -n "$VERSION" || exit 1
sed -i "s/^APP_VERSION=.*/APP_VERSION=$VERSION/;s/^THIRTY_TAG=.*/THIRTY_TAG=$(git rev-parse --short HEAD)/" .env
sudo docker compose config --quiet
sudo docker compose build server
sudo docker compose stop worker
sudo docker compose up -d --wait --wait-timeout 600
sudo docker compose restart proxy
if grep -qx 'COMPOSE_PROFILES=messengers' .env; then sudo docker compose up -d --force-recreate inbox; fi
sudo docker compose logs --tail=100 server worker
```

После миграций возврата к старому образу может быть недостаточно. Для отката восстановите совместимые версии кода, базы, томов и секретов из одной копии.
