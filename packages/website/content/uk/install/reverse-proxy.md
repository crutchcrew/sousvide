---
title: Зворотні проксі та HTTPS
sidebarLabel: Зворотний проксі
description: Задайте публічний URL, термінуйте TLS і передавайте правильні заголовки за допомогою Caddy, nginx, Traefik або вбудованого TLS.
---

Встановіть sousvide за допомогою [Docker або Compose](docker.md) чи [з вихідного коду](source.md),
а потім створіть перший обліковий запис адміністратора, поки сервіс доступний лише вам. Виберіть
один із прикладів проксі нижче або скористайтеся [вбудованим TLS](#вбудований-tls). Замініть
`sousvide.example.com` своїм доменом, спрямуйте його DNS-записи на сервер і дозвольте вхідні
з’єднання на TCP-порти 80 і 443.

## Налаштування застосунку

Задайте в `SOUSVIDE_PUBLIC_ORIGIN` точне походження, яке бачить браузер, зі схемою та
нестандартним портом, якщо він є, без шляху й кінцевої скісної риски:

```dotenv
SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com
```

За зворотним проксі це обов’язково. З цим значенням звіряються надсилання форм і запити API на
запис; інакше реєстрація та вхід завершуються помилкою 403, «Cross-origin request rejected». Самі
лише заголовки переадресації не замінюють цього налаштування. Після зміни середовища sousvide
перезапустіть sousvide або створіть його заново.

Задайте в `SOUSVIDE_TRUST_PROXY` лише IP-адреси або CIDR, з яких підключається проксі, через кому.
Для проксі, що підключається безпосередньо до встановлення з вихідного коду через IPv4 loopback,
використовуйте `SOUSVIDE_TRUST_PROXY=127.0.0.1`. Якщо проксі на хості звертається до опублікованого
порту Docker, застосунок може бачити натомість шлюз мосту Docker. Перегляньте мережу контейнера й
використайте цю адресу підключення.

З Compose, у каталозі встановлення:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' "$(docker compose ps -q sousvide)"
```

З `docker run`:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' sousvide
```

У прикладі з Traefik нижче проксі отримує фіксовану адресу, і довіра надається лише їй. Ніколи не
використовуйте `0.0.0.0/0` або `::/0`. sousvide довіряє `X-Forwarded-For` лише від перелічених
вузлів, читає ланцюжок справа й пропускає довірені проміжні вузли. Якщо за проксі залишити
`SOUSVIDE_TRUST_PROXY` порожнім, усі користувачі матимуть спільний ліміт частоти на одну IP-адресу,
тож один відвідувач зможе заблокувати вхід для всіх.

Проксі має зберігати `Host` і надсилати `X-Forwarded-Proto` та `X-Forwarded-For`. Кожен проксі має
додавати адресу свого безпосереднього вузла або замінювати недовірений вхідний ланцюжок цією
адресою. Якщо перед ним стоїть ще один проксі або CDN, налаштуйте довірені адреси на кожному
проміжному вузлі. Приклади передбачають, що проксі приймає з’єднання браузерів напряму.

Залиште `SOUSVIDE_TLS_CERT_PATH`, `SOUSVIDE_TLS_KEY_PATH` і `SOUSVIDE_HTTP_REDIRECT_PORT`
незаданими, коли TLS термінує проксі. sousvide працює в режимі HTTPS, коли сам обслуговує TLS або
коли `SOUSVIDE_PUBLIC_ORIGIN` починається з `https:`, тож проксі, який термінує TLS і спілкується з
sousvide звичайним HTTP, теж отримує цей режим. У режимі HTTPS cookie входу мають атрибут `Secure`
і назви `__Host-at` та `__Host-rt`, HSTS надсилається, якщо не задано `SOUSVIDE_HSTS=off`, а до
відповідей із Content Security Policy додається `upgrade-insecure-requests`. Інакше cookie
називаються `at` і `rt` і цих захистів не мають. Якщо ваш проксі вже додає HSTS, задайте в sousvide
`SOUSVIDE_HSTS=off`, щоб уникнути дублювання заголовків. Тримайте порт 7676 закритим: для проксі на
хості публікуйте його на loopback, а для проксі в контейнері використовуйте спільну мережу Docker
без публікації порту.

## Завантаження й відеопотоки

Дозвольте тіла запитів до **256 MB** (268 435 456 байтів, тобто 256 MiB) на `/api/imports/` для
імпорту з Google Takeout. Дозвольте 3 MiB на `/api/account/avatar` для файлу аватара розміром 2 MiB
разом зі службовими даними. В інших місцях залиште менші ліміти. Це верхні межі на рівні проксі;
sousvide однаково застосовує власні ліміти, зокрема 200 MiB для завантажень історії, файлових
експортів і Takeout та менші ліміти для інших форматів імпорту.

Відповіді з відео через `/player/proxy` можуть залишатися відкритими кілька хвилин. Використовуйте
довгий тайм-аут читання від upstream, наприклад 300 секунд між операціями читання, і передавайте
відповіді потоково, не буферизуючи все відео. Уникайте короткого тайм-ауту на загальну тривалість
відповіді; прямі трансляції можуть тривати значно довше.

Не задавайте ту саму директиву двічі, коли підключаєте спільний фрагмент конфігурації. Перш ніж
додавати заголовки, ліміти тіла чи тайм-аути, перевірте, що вже містить фрагмент. У nginx повторення
директиви, як-от `proxy_read_timeout`, в одній області конфігурації може завадити запуску. Ліміт
тіла в location може навмисно перевизначати успадкований ліміт server, як у прикладі нижче.

## Стиснення відповідей

sousvide стискає за допомогою gzip власні відповіді з HTML, JSON і текстом, коли браузер приймає gzip, і
не чіпає відео, зображень і вже закодованих відповідей. За проксі нехай стискає лише одна сторона.
Якщо ваш проксі стискає відповіді, вилучіть браузерний заголовок `Accept-Encoding` із запиту, який
він пересилає до sousvide. Тоді sousvide надсилає нестиснені тіла, а проксі стискає їх один раз,
за допомогою brotli або zstd, якщо підтримує їх. Якщо про це забути, сторінки не зламаються, бо
проксі пропускають відповіді, які вже мають `Content-Encoding`, але тоді ця робота виконується в
єдиному циклі подій sousvide, а кращі кодеки проксі залишаються невикористаними.

Обмежте стиснення в проксі текстовими типами та JSON, щоб відео з `/player/proxy` і мініатюри з
`/_image` проходили без змін.

- nginx: додайте `proxy_set_header Accept-Encoding "";` поруч з іншими рядками `proxy_set_header` у
  сервері HTTPS і ввімкніть `gzip on;`, `gzip_vary on;` та список `gzip_types` із текстовими типами
  й JSON. Типовий `gzip_types` уже не включає відео й зображення.
- Caddy: додайте `header_up -Accept-Encoding` усередині `reverse_proxy` і директиву
  `encode zstd gzip` у блоці сайту. За умовчанням `encode` стискає лише текстоподібні типи.
- Traefik: підключіть middleware `compress` з `includedcontenttypes`, де перелічено `text/html`,
  `text/css`, `application/javascript` і `application/json`, та middleware `headers` з
  `customrequestheaders.Accept-Encoding=` (порожнє значення вилучає заголовок).

Якщо проксі не стискає відповіді, нічого не змінюйте: sousvide стискає їх сам, а проксі передає
gzip-тіло далі.

## Caddy

Цей приклад для Caddy 2 працює на хості й звертається до sousvide за адресою `127.0.0.1:7676`.
Caddy автоматично отримує й оновлює сертифікати та перенаправляє HTTP на HTTPS. Збережіть це як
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

Caddy за умовчанням зберігає `Host` і надсилає заголовки переадресації; додаткові директиви
`header_up` тут не потрібні. Спільний фрагмент імпортується один раз у кожен взаємовиключний
обробник. Див. у документації Caddy
[типові параметри проксі й тайм-аути](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)
та [ліміти тіла запиту](https://caddyserver.com/docs/caddyfile/directives/request_body).

Перевірте конфігурацію й перезавантажте:

```sh
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

## nginx

Цей сайт працює на хості, а TLS термінує nginx. Спершу отримайте сертифікат, наприклад за допомогою
DNS-перевірки Certbot. Для HTTP-01 спочатку ввімкніть лише сервер для порту 80, наведений нижче, і
використайте `certbot certonly --webroot -w /var/www/certbot -d sousvide.example.com`; заздалегідь
створіть каталог webroot. Сервер HTTPS вмикайте, коли файли сертифіката вже існуватимуть. Збережіть
сайт у каталозі сайтів, який підключає nginx, у контексті `http`:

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

[Тайм-аут читання nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)
діє між операціями читання, а не обмежує потік п’ятьма хвилинами. У цьому прикладі HSTS надсилає
sousvide. Налаштуйте deploy hook Certbot для оновлення так, щоб він перезавантажував nginx після
оновлення сертифіката, а потім перевірте конфігурацію й перезавантажте сайт:

```sh
sudo nginx -t
sudo systemctl reload nginx
```

## Traefik із мітками Compose

Цей самостійний файл Compose замінює файл Compose лише із застосунком, а не накладається на нього.
Створіть перший обліковий запис адміністратора за [посібником із Docker](docker.md#створення-першого-облікового-запису-адміністратора),
а потім зупиніть це розгортання, не видаляючи його том даних. Використайте нижче назву наявного тому
(`sousvide` для прикладу з `docker run`; для Compose зазвичай `<project>_sousvide`). Переглянути
томи можна командою `docker volume ls`. Створіть `.env` поруч із новим файлом:

```dotenv
SOUSVIDE_VERSION=<version>
SOUSVIDE_DATA_VOLUME=sousvide
ACME_EMAIL=you@example.com
```

Збережіть це як `compose.yaml`. Замініть усі входження `sousvide.example.com`. Приклад використовує
Traefik v3.6 і виділену підмережу; виберіть іншу підмережу, якщо вона перетинається з вашими
наявними мережами.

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

Traefik за умовчанням передає хост і задає заголовки переадресації. Конкретніші маршрутизатори для
завантажень мають пріоритет над маршрутизатором, що зважає лише на хост. Підключайте
[middleware буферизації](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/buffering/)
лише до завантажень: воно буферизує й відповіді, а це завадило б потоковому передаванню відео на
загальному маршрутизаторі. Інші маршрути зберігають власні менші ліміти тіла sousvide. Передбачте в
Traefik місце на диску для одночасних буферизованих завантажень. Його
[тайм-аути точок входу](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)
дають п’ять хвилин на читання завантаження й не мають загального крайнього строку на запис
відповіді, тож довгі відео й далі передаються потоком. Для повільніших з’єднань під час
завантаження збільште `readtimeout`.

```sh
docker compose config
docker compose up -d
docker compose logs traefik sousvide
```

## Вбудований TLS

sousvide може обслуговувати HTTPS напряму. Задайте `SOUSVIDE_TLS_CERT_PATH` і
`SOUSVIDE_TLS_KEY_PATH` — шляхи до файлів PEM, доступних для читання користувачеві, від імені якого
він працює. Цей приклад використовує наявні сертифікати й відкриває окремий HTTP-слухач для
перенаправлень. Задайте в `SOUSVIDE_VERSION` вибраний реліз, а також зупиніть і видаліть запущений
контейнер, зберігши його том даних. Приклад монтує том `sousvide` із
[посібника з `docker run`](docker.md#через-docker-run); після встановлення через Compose том
зазвичай називається `<project>_sousvide` (переглянути томи можна командою `docker volume ls`), тож
вкажіть цю назву в обох параметрах `-v sousvide:/data`. З неправильним томом або томом, екземпляр
якого так і не отримав першого адміністратора, адміністратором став би наступний, хто зареєструється,
тому команда спершу в режимі лише для читання перевіряє, що в базі даних тому є обліковий запис
адміністратора, і зупиняється, якщо його немає. Одразу після запуску перевірте, що
ваш наявний обліковий запис входить.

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

HTTP-слухач надсилає перенаправлення 308 на `SOUSVIDE_PUBLIC_ORIGIN`, яке має використовувати
`https:`. Перевірка стану в образі підтримує TLS. Залиште `SOUSVIDE_TRUST_PROXY` порожнім, коли
клієнти підключаються напряму.

Користувач образу зазвичай має UID 100 і GID 101; перевірте це для свого релізу командою
`docker run --rm --entrypoint id "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"`. Копіюйте
оновлені сертифікати в окремий каталог, доступний для читання цьому користувачеві, замість того щоб
монтувати символьні посилання Certbot без файлів, на які вони вказують:

```sh
sudo install -d -o 100 -g 101 -m 0750 /etc/sousvide-certs
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/fullchain.pem /etc/sousvide-certs/fullchain.pem
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/privkey.pem /etc/sousvide-certs/privkey.pem
docker restart sousvide
```

Запускайте ці команди в deploy hook Certbot після оновлення. Гаряче перезавантаження сертифікатів
недоступне; потрібен перезапуск. Відсутні або недоступні для читання файли сертифіката зупиняють
запуск. Для встановлення з вихідного коду натомість призначте власником користувача сервісу й
перезапустіть його сервіс systemd.

## Робота в інтернеті

- Зареєструйте першого адміністратора до того, як відкривати екземпляр назовні, навіть якщо
  реєстрацію закрито.
- Залишайте `SOUSVIDE_ACCESS=private`, якщо не плануєте дозволяти анонімне використання. Публічне
  відтворення використовує IP-адресу й пропускну здатність вашого сервера; для анонімних запитів і
  потоків усе одно діють бюджети застосунку.
- Віддавайте перевагу `SOUSVIDE_REGISTRATION=invite`. Створюйте запрошення через
  [CLI адміністратора](../reference/admin-cli.md): `docker compose exec sousvide sousvide-admin create-invite`
  з Compose, `docker exec sousvide sousvide-admin create-invite` після `docker run` або
  `bun run admin -- create-invite` у `packages/app` для встановлення з вихідного коду.
- Задайте точне походження HTTPS у `SOUSVIDE_PUBLIC_ORIGIN` і довіряйте лише проксі, які
  підключаються до sousvide.
- Задайте `SOUSVIDE_METRICS_TOKEN` довжиною щонайменше 32 символи, якщо вам потрібні метрики, або
  заблокуйте `/metrics` на проксі. У production без токена `/metrics` повертає 404.
- Тримайте том даних і резервні копії закритими. За допомогою `auth-secret` у `SOUSVIDE_DATA_DIR`
  можна підробити сеанси; резервні копії бази даних його не містять. Запускайте образ від його
  типового користувача без прав root.

Щоб змінити ключі підпису, поставте новий ключ першим у списку `SOUSVIDE_AUTH_SECRETS` через кому
(кожен ключ має містити щонайменше 32 символи), перезапустіть сервер і зберігайте старий ключ
щонайменше 6 годин, щоб не переривати відтворення (10 хвилин достатньо лише для сеансів входу), або
72 години, якщо невикористані запрошення мають залишатися дійсними (дивіться
[доступ](../configure/access.md#запрошення-та-cli-адміністратора)), а потім видаліть його й знову
перезапустіть.

Як повідомити про вразливість, див. у [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md).

## Перевірка розгортання

Приклади потрібно перевірити на вашому хості з його сертифікатами, мережею та версією проксі.
Виконайте відповідну перевірку конфігурації вище, а потім:

```sh
curl --fail -I https://sousvide.example.com/healthz
curl -I http://sousvide.example.com/healthz
```

Очікуйте, що HTTPS поверне 200 зі `Strict-Transport-Security`, а HTTP перенаправить на HTTPS.
Увійдіть один раз, щоб перевірити надсилання форм; помилка 403 через cross-origin зазвичай означає,
що `SOUSVIDE_PUBLIC_ORIGIN` відрізняється від походження в браузері. Імпортуйте файл Takeout і
відтворюйте відео довше ніж п’ять хвилин. Помилка 413, згенерована проксі, вказує на його ліміт
тіла; відмова від застосунку може означати менший ліміт імпорту sousvide. Якщо відтворення
зупиняється через однаковий проміжок часу, перевірте тайм-аути відповіді й читання від upstream на
кожному проксі.
