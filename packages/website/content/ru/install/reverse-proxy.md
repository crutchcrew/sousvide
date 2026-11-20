---
title: Обратные прокси и HTTPS
sidebarLabel: Обратный прокси
description: Задайте публичный URL, завершайте TLS и передавайте нужные заголовки с помощью Caddy, nginx, Traefik или встроенного TLS.
---

Установите sousvide через [Docker или Compose](docker.md) или [из исходников](source.md), затем
создайте первый аккаунт администратора, пока сервис доступен только вам. Выберите один из примеров
прокси ниже или используйте [встроенный TLS](#встроенный-tls). Замените `sousvide.example.com` своим
доменом, направьте его DNS-записи на сервер и разрешите входящие соединения на TCP-порты 80 и 443.

## Настройки приложения

Задайте в `SOUSVIDE_PUBLIC_ORIGIN` точный origin, который видит браузер, включая схему и
нестандартный порт, если он есть, без пути и без завершающей косой черты:

```dotenv
SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com
```

За обратным прокси это обязательно. Отправка форм и запросы API на запись проверяются по этому
значению; иначе регистрация и вход завершаются ошибкой 403 «Cross-origin request rejected». Одна
лишь передача заголовков эту настройку не заменяет. После изменения окружения перезапустите или
пересоздайте sousvide.

Задайте в `SOUSVIDE_TRUST_PROXY` только IP-адреса или CIDR, с которых подключается прокси, через
запятую. Для прокси, который подключается к установке из исходников напрямую через loopback IPv4,
используйте `SOUSVIDE_TRUST_PROXY=127.0.0.1`. Если прокси на хосте обращается к опубликованному порту
Docker, приложение может видеть вместо него шлюз моста Docker. Проверьте сеть контейнера и
используйте этот адрес подключения.

С Compose, из каталога установки:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' "$(docker compose ps -q sousvide)"
```

С `docker run`:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' sousvide
```

В примере с Traefik ниже прокси получает фиксированный адрес, и доверие выдаётся только ему. Никогда
не используйте `0.0.0.0/0` или `::/0`. sousvide доверяет `X-Forwarded-For` только от узла из списка,
читает цепочку справа налево и пропускает доверенные звенья. Если оставить `SOUSVIDE_TRUST_PROXY`
пустым за прокси, все пользователи будут делить одно ограничение частоты по IP, и один посетитель
сможет закрыть вход для всех.

Прокси должен сохранять `Host` и передавать `X-Forwarded-Proto` и `X-Forwarded-For`. Каждый прокси
должен дописывать адрес своего непосредственного собеседника или заменять недоверенную входящую
цепочку этим адресом. Если перед ним стоит ещё один прокси или CDN, настройте доверенные адреса на
каждом звене. Примеры предполагают, что прокси принимает подключения браузеров напрямую.

Если TLS завершает прокси, оставьте `SOUSVIDE_TLS_CERT_PATH`, `SOUSVIDE_TLS_KEY_PATH` и
`SOUSVIDE_HTTP_REDIRECT_PORT` незаданными. sousvide работает в режиме HTTPS, когда сам обслуживает
TLS или когда `SOUSVIDE_PUBLIC_ORIGIN` начинается с `https:`, поэтому прокси, который завершает TLS и
общается с sousvide по обычному HTTP, всё равно получает этот режим. В режиме HTTPS cookie входа
помечены `Secure` и называются `__Host-at` и `__Host-rt`, HSTS отправляется, если не задано
`SOUSVIDE_HSTS=off`, а к ответам с Content Security Policy добавляется `upgrade-insecure-requests`.
В остальных случаях cookie называются `at` и `rt` и этих защит не имеют. Если ваш прокси уже
добавляет HSTS, задайте в sousvide `SOUSVIDE_HSTS=off`, чтобы заголовки не дублировались. Держите
порт 7676 закрытым: для прокси на хосте публикуйте его только на loopback, а для прокси в контейнере
используйте общую сеть Docker, не публикуя порт.

## Загрузки и видеопотоки

Разрешите тела запросов размером **256 MB** (268 435 456 байт, или 256 MiB) на `/api/imports/` для
импорта Google Takeout. Разрешите 3 MiB на `/api/account/avatar` для файла аватара размером 2 MiB с
учётом обрамления. В остальных местах оставьте меньшие лимиты. Это потолки на уровне прокси;
sousvide всё равно применяет собственные ограничения, в том числе 200 MiB для истории, экспорта
файлов и загрузок Takeout и меньшие лимиты для других форматов импорта.

Ответы с видео через `/player/proxy` могут оставаться открытыми минутами. Используйте длинный
тайм-аут чтения от upstream, например 300 секунд между чтениями, и передавайте ответы потоком, не
буферизуя видео целиком. Не ставьте короткий тайм-аут на общую длительность ответа: прямые
трансляции могут идти гораздо дольше.

Не задавайте одну и ту же директиву дважды, подключая общий фрагмент конфигурации. Прежде чем
добавлять заголовки, лимиты тела или тайм-ауты, проверьте, что уже есть во фрагменте. В nginx
повтор директивы, например `proxy_read_timeout`, в одной и той же области конфигурации может
помешать запуску. Лимит тела в location может намеренно переопределять унаследованный лимит
server, как в примере ниже.

## Сжатие ответов

sousvide сжимает gzip свои HTML-, JSON- и текстовые ответы, если браузер принимает gzip, и не
трогает видео, изображения и уже закодированные ответы. За прокси пусть сжимает кто-то один. Если
ваш прокси сжимает ответы, удаляйте браузерный заголовок `Accept-Encoding` из запроса, который он
пересылает в sousvide. Тогда sousvide отдаёт несжатые тела, а прокси сжимает их один раз, с помощью
brotli или zstd, если он их поддерживает. Если об этом забыть, страницы не сломаются, поскольку
прокси пропускают ответы, у которых уже есть `Content-Encoding`, но тогда эта работа выполняется в
единственном цикле событий sousvide, а более эффективные кодеки прокси простаивают.

Ограничьте сжатие на прокси текстовыми и JSON-типами, чтобы видео из `/player/proxy` и миниатюры
`/_image` проходили без изменений.

- nginx: добавьте `proxy_set_header Accept-Encoding "";` рядом с остальными строками
  `proxy_set_header` в HTTPS-сервере и включите `gzip on;`, `gzip_vary on;` и список `gzip_types` с
  текстовыми и JSON-типами. Стандартный `gzip_types` уже исключает видео и изображения.
- Caddy: добавьте `header_up -Accept-Encoding` внутри `reverse_proxy` и директиву
  `encode zstd gzip` в блок сайта. По умолчанию `encode` сжимает только текстоподобные типы.
- Traefik: подключите middleware `compress` с `includedcontenttypes`, где перечислены `text/html`,
  `text/css`, `application/javascript` и `application/json`, и middleware `headers` с
  `customrequestheaders.Accept-Encoding=` (пустое значение удаляет заголовок).

Если прокси не сжимает ответы, ничего менять не нужно: sousvide сжимает сам, а прокси пропускает
тело в gzip как есть.

## Caddy

Этот пример для Caddy 2 работает на хосте и обращается к sousvide по адресу `127.0.0.1:7676`. Caddy
сам получает и обновляет сертификаты и перенаправляет HTTP на HTTPS. Сохраните это как
`/etc/caddy/Caddyfile`:

```caddyfile
(sousvide_upstream) {
    reverse_proxy 127.0.0.1:7676 {
        transport http {
            read_timeout 300s
        }
    }
}

sousvide.example.com {
    handle /api/imports/* {
        request_body {
            max_size 268435456
        }
        import sousvide_upstream
    }

    handle /api/account/avatar {
        request_body {
            max_size 3145728
        }
        import sousvide_upstream
    }

    handle {
        request_body {
            max_size 1048576
        }
        import sousvide_upstream
    }
}
```

Caddy по умолчанию сохраняет `Host` и передаёт заголовки пересылки; дополнительные директивы
`header_up` здесь не нужны. Общий фрагмент импортируется по одному разу в каждый взаимоисключающий
обработчик. См. в документации Caddy
[стандартные настройки прокси и тайм-ауты](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) и
[лимиты тела запроса](https://caddyserver.com/docs/caddyfile/directives/request_body).

Проверьте конфигурацию и перезагрузите:

```sh
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

## nginx

Этот сайт работает на хосте, и TLS завершается в nginx. Сначала получите сертификат, например с
помощью DNS-проверки Certbot. Для HTTP-01 сначала включите только сервер на порту 80 из примера ниже
и выполните `certbot certonly --webroot -w /var/www/certbot -d sousvide.example.com`; предварительно
создайте каталог webroot. Включите HTTPS-сервер, когда файлы сертификата появятся. Сохраните сайт в
каталоге сайтов, который подключает nginx, внутри контекста `http`:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name sousvide.example.com;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }
    location / {
        return 308 https://sousvide.example.com$request_uri;
    }
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name sousvide.example.com;

    ssl_certificate /etc/letsencrypt/live/sousvide.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/sousvide.example.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;

    client_max_body_size 1m;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 300s;
    proxy_buffering off;

    location /api/imports/ {
        client_max_body_size 256m;
        proxy_pass http://127.0.0.1:7676;
    }

    location = /api/account/avatar {
        client_max_body_size 3m;
        proxy_pass http://127.0.0.1:7676;
    }

    location / {
        proxy_pass http://127.0.0.1:7676;
    }
}
```

[Тайм-аут чтения nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)
действует между операциями чтения и не ограничивает поток пятью минутами. В этом примере HSTS
отправляет sousvide. Настройте deploy-хук продления Certbot так, чтобы после продления он
перезагружал nginx, затем проверьте конфигурацию и перезагрузите сайт:

```sh
sudo nginx -t
sudo systemctl reload nginx
```

## Traefik с метками Compose

Этот самостоятельный файл Compose заменяет файл Compose только с приложением, а не дополняет его.
Создайте первый аккаунт администратора по [руководству по Docker](docker.md#создание-первой-учётной-записи-администратора),
затем остановите то развёртывание, не удаляя его том с данными. Укажите ниже имя этого
существующего тома (`sousvide` для примера с `docker run`; для Compose обычно `<project>_sousvide`).
Список томов выводит `docker volume ls`. Создайте `.env` рядом с новым файлом:

```dotenv
SOUSVIDE_VERSION=<version>
SOUSVIDE_DATA_VOLUME=sousvide
ACME_EMAIL=you@example.com
```

Сохраните это как `compose.yaml`. Замените все вхождения `sousvide.example.com`. В примере
используются Traefik v3.6 и отдельная подсеть; выберите другую подсеть, если эта пересекается с
вашими существующими сетями.

```yaml
services:
  traefik:
    image: traefik:v3.6
    restart: unless-stopped
    command:
      - --providers.docker=true
      - --providers.docker.exposedbydefault=false
      - --entrypoints.web.address=:80
      - --entrypoints.web.http.redirections.entrypoint.to=websecure
      - --entrypoints.web.http.redirections.entrypoint.scheme=https
      - --entrypoints.websecure.address=:443
      - --entrypoints.websecure.transport.respondingtimeouts.readtimeout=300s
      - --entrypoints.websecure.transport.respondingtimeouts.writetimeout=0s
      - --certificatesresolvers.letsencrypt.acme.email=${ACME_EMAIL:?set ACME_EMAIL}
      - --certificatesresolvers.letsencrypt.acme.storage=/letsencrypt/acme.json
      - --certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=web
    ports:
      - '80:80'
      - '443:443'
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - certificates:/letsencrypt
    networks:
      proxy:
        ipv4_address: 172.30.76.2

  sousvide:
    image: ghcr.io/crutchcrew/sousvide:${SOUSVIDE_VERSION:?set SOUSVIDE_VERSION}
    restart: unless-stopped
    volumes:
      - sousvide:/data
    environment:
      SOUSVIDE_PUBLIC_ORIGIN: https://sousvide.example.com
      SOUSVIDE_TRUST_PROXY: 172.30.76.2
      SOUSVIDE_ACCESS: private
      SOUSVIDE_REGISTRATION: invite
    networks:
      - proxy
    labels:
      - traefik.enable=true
      - traefik.docker.network=sousvide-proxy
      - traefik.http.services.sousvide.loadbalancer.server.port=7676
      - traefik.http.services.sousvide.loadbalancer.passhostheader=true
      - traefik.http.routers.sousvide.rule=Host(`sousvide.example.com`)
      - traefik.http.routers.sousvide.entrypoints=websecure
      - traefik.http.routers.sousvide.tls.certresolver=letsencrypt
      - traefik.http.routers.sousvide.service=sousvide
      - traefik.http.routers.imports.rule=Host(`sousvide.example.com`) && PathPrefix(`/api/imports/`)
      - traefik.http.routers.imports.entrypoints=websecure
      - traefik.http.routers.imports.tls.certresolver=letsencrypt
      - traefik.http.routers.imports.service=sousvide
      - traefik.http.routers.imports.middlewares=takeout-limit
      - traefik.http.middlewares.takeout-limit.buffering.maxrequestbodybytes=268435456
      - traefik.http.middlewares.takeout-limit.buffering.memrequestbodybytes=1048576
      - traefik.http.routers.avatar.rule=Host(`sousvide.example.com`) && Path(`/api/account/avatar`)
      - traefik.http.routers.avatar.entrypoints=websecure
      - traefik.http.routers.avatar.tls.certresolver=letsencrypt
      - traefik.http.routers.avatar.service=sousvide
      - traefik.http.routers.avatar.middlewares=avatar-limit
      - traefik.http.middlewares.avatar-limit.buffering.maxrequestbodybytes=3145728

networks:
  proxy:
    name: sousvide-proxy
    ipam:
      config:
        - subnet: 172.30.76.0/24

volumes:
  sousvide:
    external: true
    name: ${SOUSVIDE_DATA_VOLUME:?set the existing data volume name}
  certificates:
```

Traefik по умолчанию передаёт хост и выставляет заголовки пересылки. Более специфичные маршрутизаторы
для загрузок имеют приоритет над маршрутизатором только по хосту. Подключайте
[middleware buffering](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/buffering/)
только к загрузкам: оно буферизует и ответы, что сломало бы потоковую передачу видео на общем
маршрутизаторе. На остальных маршрутах действуют собственные, меньшие лимиты тела sousvide.
Предусмотрите в Traefik место на диске для одновременных буферизуемых загрузок. Его
[тайм-ауты точек входа](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)
дают пять минут на чтение загрузки и не ограничивают общее время записи ответа, поэтому длинные
видео продолжают передаваться. Для медленных соединений при загрузке увеличьте `readtimeout`.

```sh
docker compose config
docker compose up -d
docker compose logs traefik sousvide
```

## Встроенный TLS

sousvide может обслуживать HTTPS напрямую. Задайте и `SOUSVIDE_TLS_CERT_PATH`, и
`SOUSVIDE_TLS_KEY_PATH` — пути к PEM-файлам, доступным для чтения пользователю, от имени которого он
работает. В этом примере используются существующие сертификаты и открывается отдельный слушатель
для перенаправления с HTTP. Задайте в `SOUSVIDE_VERSION` выбранный релиз, остановите и удалите
работающий контейнер, сохранив его том с данными. Пример монтирует том `sousvide` из
[руководства по `docker run`](docker.md#через-docker-run); после установки через Compose том обычно
называется `<project>_sousvide` (список выводит `docker volume ls`), поэтому укажите это имя в обоих
параметрах `-v sousvide:/data`. При неверном томе или томе, экземпляр которого так и не получил первого
администратора, администратором стал бы следующий зарегистрировавшийся, поэтому команда сначала в режиме
только для чтения проверяет, что в базе данных тома есть аккаунт администратора, и останавливается, если
его нет. Сразу после запуска проверьте, что ваш существующий аккаунт
входит.

```sh
docker run --rm --entrypoint bun -v sousvide:/data "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION" -e \
  'import { Database } from "bun:sqlite"; const db = new Database("/data/sousvide.db", { readonly: true }); if (!db.query("SELECT 1 FROM users WHERE role = ?").get("admin")) { console.error("No admin account on this volume: not starting."); process.exit(1) }' \
  && docker run -d \
  --name sousvide \
  --restart unless-stopped \
  -p 443:7676 -p 80:8080 \
  -v sousvide:/data \
  -v /etc/sousvide-certs:/certs:ro \
  -e SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com \
  -e SOUSVIDE_TLS_CERT_PATH=/certs/fullchain.pem \
  -e SOUSVIDE_TLS_KEY_PATH=/certs/privkey.pem \
  -e SOUSVIDE_HTTP_REDIRECT_PORT=8080 \
  -e SOUSVIDE_ACCESS=private \
  -e SOUSVIDE_REGISTRATION=invite \
  "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
```

HTTP-слушатель отвечает перенаправлением 308 на `SOUSVIDE_PUBLIC_ORIGIN`, который должен
использовать `https:`. Проверка работоспособности в образе поддерживает TLS. Если клиенты
подключаются напрямую, оставьте `SOUSVIDE_TRUST_PROXY` пустым.

Пользователь образа обычно имеет UID 100 и GID 101; проверьте это для своего релиза командой
`docker run --rm --entrypoint id "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"`. Копируйте
обновлённые сертификаты в отдельный каталог, доступный этому пользователю для чтения, а не
монтируйте символические ссылки Certbot без файлов, на которые они указывают:

```sh
sudo install -d -o 100 -g 101 -m 0750 /etc/sousvide-certs
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/fullchain.pem /etc/sousvide-certs/fullchain.pem
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/privkey.pem /etc/sousvide-certs/privkey.pem
docker restart sousvide
```

Выполняйте эти команды в deploy-хуке Certbot после продления. Горячей перезагрузки сертификатов нет;
нужен перезапуск. Если файлы сертификатов отсутствуют или недоступны для чтения, запуск
останавливается. При установке из исходников вместо этого назначьте владельцем пользователя сервиса
и перезапустите его службу systemd.

## Работа в интернете

- Зарегистрируйте первого администратора до того, как открывать доступ к экземпляру, даже если
  регистрация закрыта.
- Оставьте `SOUSVIDE_ACCESS=private`, если не собираетесь разрешать анонимное использование.
  Публичное воспроизведение расходует IP-адрес и канал вашего сервера; у анонимных запросов и
  потоков всё равно есть бюджеты на уровне приложения.
- Предпочитайте `SOUSVIDE_REGISTRATION=invite`. Создавайте приглашения через
  [административный CLI](../reference/admin-cli.md): `docker compose exec sousvide sousvide-admin create-invite`
  с Compose, `docker exec sousvide sousvide-admin create-invite` после `docker run` или
  `bun run admin -- create-invite` из `packages/app` при установке из исходников.
- Задайте точный HTTPS-адрес в `SOUSVIDE_PUBLIC_ORIGIN` и доверяйте только подключающимся прокси.
- Если вам нужны метрики, задайте `SOUSVIDE_METRICS_TOKEN` длиной не менее 32 символов или
  заблокируйте `/metrics` на прокси. В продакшене без токена `/metrics` возвращает 404.
- Держите том с данными и резервные копии в тайне. С помощью `auth-secret` из `SOUSVIDE_DATA_DIR`
  можно подделать сессии; резервные копии базы данных его не содержат. Запускайте образ от его
  пользователя по умолчанию без прав root.

Чтобы сменить ключи подписи, поставьте новый ключ первым в списке `SOUSVIDE_AUTH_SECRETS` через
запятую (каждый ключ должен быть не короче 32 символов), перезапустите сервер и сохраняйте старый
ключ не менее 6 часов, чтобы не прерывать воспроизведение (10 минут достаточно только для сессий
входа) или 72 часа, если неиспользованные приглашения должны оставаться действительными (см.
[доступ](../configure/access.md#приглашения-и-cli-администратора)), после чего удалите его и снова
перезапустите сервер.

О том, как сообщить об уязвимости, см. [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md).

## Проверка развёртывания

Примеры нужно проверить на вашем хосте с его сертификатами, сетью и версией прокси. Выполните
соответствующую проверку конфигурации из разделов выше, затем:

```sh
curl --fail -I https://sousvide.example.com/healthz
curl -I http://sousvide.example.com/healthz
```

Ожидается, что HTTPS вернёт 200 с `Strict-Transport-Security`, а HTTP перенаправит на HTTPS. Войдите
один раз, чтобы проверить отправку форм; ошибка 403 cross-origin обычно означает, что
`SOUSVIDE_PUBLIC_ORIGIN` отличается от origin в браузере. Импортируйте файл Takeout и воспроизведите
видео дольше пяти минут. Ошибка 413 от прокси указывает на его лимит тела; отказ со стороны
приложения может объясняться меньшим лимитом импорта в sousvide. Если воспроизведение
останавливается через фиксированный интервал, проверьте тайм-ауты ответа и чтения от upstream на
каждом прокси.
