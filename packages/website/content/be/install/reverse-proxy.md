---
title: Зваротныя проксі і HTTPS
sidebarLabel: Зваротны проксі
description: Задайце публічны URL, завяршайце TLS і перадавайце правільныя загалоўкі з Caddy, nginx, Traefik або ўбудаваным TLS.
---

Усталюйце sousvide з дапамогай [Docker або Compose](docker.md) ці [з зыходнага кода](source.md), а потым
стварыце першы ўліковы запіс адміністратара, пакуль сэрвіс даступны толькі вам. Выберыце адзін з
прыкладаў проксі ніжэй або выкарыстайце [убудаваны TLS](#убудаваны-tls). Заменіце `sousvide.example.com` на
свой дамен, накіруйце яго DNS-запісы на сервер і дазвольце ўваходныя злучэнні на TCP-парты 80 і 443.

## Налады праграмы

Задайце ў `SOUSVIDE_PUBLIC_ORIGIN` дакладны origin, які бачыць браўзер, уключаючы схему і нестандартны
порт, калі ён ёсць, без шляху і без канцавой касой рысы:

```dotenv
SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com
```

За зваротным проксі гэта абавязкова. З ім звяраюцца адпраўкі форм і запыты API на запіс; інакш
рэгістрацыя і ўваход завяршаюцца памылкай 403 «Cross-origin request rejected». Адных толькі перададзеных
загалоўкаў недастаткова, каб замяніць гэтую наладу. Пасля змены асяроддзя перазапусціце sousvide або
стварыце яго нанова.

Укажыце ў `SOUSVIDE_TRUST_PROXY` толькі IP-адрасы або CIDR, з якіх падключаецца проксі, праз коску. Для
проксі, які падключаецца напрамую да ўсталёўкі з зыходнага кода праз IPv4 loopback, выкарыстоўвайце
`SOUSVIDE_TRUST_PROXY=127.0.0.1`. Калі проксі на хосце звяртаецца да апублікаванага порта Docker,
праграма можа бачыць замест яго шлюз моста Docker. Праверце сетку кантэйнера і выкарыстайце гэты адрас
падключэння.

З Compose, з каталога ўсталёўкі:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' "$(docker compose ps -q sousvide)"
```

З `docker run`:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' sousvide
```

Прыклад з Traefik ніжэй дае проксі фіксаваны адрас і давярае толькі яму. Ніколі не выкарыстоўвайце
`0.0.0.0/0` або `::/0`. sousvide давярае `X-Forwarded-For` толькі ад пералічаных вузлоў, чытае ланцужок
справа і прапускае даверныя пераходы. Калі за проксі пакінуць `SOUSVIDE_TRUST_PROXY` пустым, усе
карыстальнікі будуць мець адно агульнае абмежаванне частаты па IP, і адзін наведвальнік зможа заблакаваць
уваход для ўсіх.

Проксі павінен захоўваць `Host` і адпраўляць `X-Forwarded-Proto` і `X-Forwarded-For`. Кожны проксі
павінен дадаваць адрас вузла, які падключыўся да яго непасрэдна, або замяняць гэтым адрасам ненадзейны
ўваходны ланцужок. Калі перад ім стаіць яшчэ адзін проксі або CDN, наладзьце даверныя адрасы таксама на
кожным пераходзе. Прыклады мяркуюць, што проксі прымае злучэнні ад браўзераў напрамую.

Калі TLS завяршае проксі, не задавайце `SOUSVIDE_TLS_CERT_PATH`, `SOUSVIDE_TLS_KEY_PATH` і
`SOUSVIDE_HTTP_REDIRECT_PORT`. sousvide працуе ў рэжыме HTTPS, калі сам абслугоўвае TLS або калі
`SOUSVIDE_PUBLIC_ORIGIN` пачынаецца з `https:`, таму і за проксі, які завяршае TLS і звяртаецца да
sousvide па простым HTTP, гэты рэжым застаецца ўключаным. У рэжыме HTTPS cookie ўваходу маюць атрыбут
`Secure` і называюцца `__Host-at` і `__Host-rt`, HSTS адпраўляецца, калі не зададзена `SOUSVIDE_HSTS=off`,
а да адказаў з Content Security Policy дадаецца `upgrade-insecure-requests`. Інакш cookie называюцца `at`
і `rt` і гэтых мер абароны не маюць. Калі ваш проксі ўжо дадае HSTS, задайце ў sousvide
`SOUSVIDE_HSTS=off`, каб пазбегнуць дубляваных загалоўкаў. Не адкрывайце порт 7676 вонкі: для проксі на
хосце публікуйце яго на loopback, а для проксі ў кантэйнеры выкарыстоўвайце агульную сетку Docker без
публікацыі порта.

## Загрузкі і відэапатокі

Для імпарту з Google Takeout дазвольце на `/api/imports/` целы запытаў памерам да **256 MB**
(268 435 456 байт, або 256 MiB). На `/api/account/avatar` дазвольце 3 MiB — для файла аватара памерам
2 MiB плюс службовыя даныя. У астатніх месцах пакіньце меншыя ліміты. Гэта верхнія межы на баку проксі;
sousvide усё роўна прымяняе ўласныя абмежаванні, у тым ліку 200 MiB для загрузак гісторыі, файлавага
экспарту і Takeout і меншыя ліміты для іншых фарматаў імпарту.

Адказы з відэа праз `/player/proxy` могуць заставацца адкрытымі хвілінамі. Выкарыстоўвайце доўгі
тайм-аўт чытання ад upstream, напрыклад 300 секунд паміж чытаннямі, і перадавайце адказы патокам, не
буферызуючы ўсё відэа. Не задавайце кароткі тайм-аўт на агульную працягласць адказу; прамыя трансляцыі
могуць доўжыцца значна даўжэй.

Калі падключаеце агульны фрагмент канфігурацыі, не задавайце адну і тую ж дырэктыву двойчы. Перш чым
дадаваць загалоўкі, ліміты цела запыту або тайм-аўты, праверце, што фрагмент ужо змяшчае. У nginx паўтор
дырэктывы, напрыклад `proxy_read_timeout`, у адной і той жа вобласці канфігурацыі можа перашкодзіць
запуску. Ліміт цела ў location можа наўмысна перавызначаць ліміт, успадкаваны ад server, як у прыкладзе
ніжэй.

## Сцісканне адказаў

sousvide сціскае свае HTML-, JSON- і тэкставыя адказы з дапамогай gzip, калі браўзер прымае gzip, і не
чапае відэа, відарысы і ўжо закадаваныя адказы. За проксі няхай сціскае толькі адзін бок. Калі ваш проксі
сціскае адказы, выдаляйце браўзерны загаловак `Accept-Encoding` з запыту, які ён перадае ў sousvide. Тады
sousvide адпраўляе несціснутыя целы, а проксі сціскае іх адзін раз — з brotli або zstd, калі ён іх
падтрымлівае. Калі пра гэта забыцца, старонкі не зламаюцца, бо проксі прапускаюць адказы, якія ўжо маюць
`Content-Encoding`, але тады гэтая праца выконваецца ў адзіным цыкле падзей sousvide, а лепшыя кодэкі
проксі застаюцца невыкарыстанымі.

Абмяжуйце сцісканне на проксі тэкставымі і JSON-тыпамі, каб відэа з `/player/proxy` і мініяцюры з
`/_image` праходзілі без змен.

- nginx: дадайце `proxy_set_header Accept-Encoding "";` побач з іншымі радкамі `proxy_set_header` у
  HTTPS-серверы і ўключыце `gzip on;`, `gzip_vary on;` і спіс `gzip_types` з тэкставымі і JSON-тыпамі.
  Стандартны `gzip_types` ужо не ўключае відэа і відарысы.
- Caddy: дадайце `header_up -Accept-Encoding` унутры `reverse_proxy` і дырэктыву `encode zstd gzip` у
  блок сайта. Па змаўчанні `encode` сціскае толькі тэкставыя тыпы.
- Traefik: падключыце middleware `compress` з `includedcontenttypes`, у якім пералічаны `text/html`,
  `text/css`, `application/javascript` і `application/json`, і middleware `headers` з
  `customrequestheaders.Accept-Encoding=` (пустое значэнне выдаляе загаловак).

Калі проксі не сціскае адказы, нічога не мяняйце: sousvide сціскае сам, а проксі перадае gzip-цела далей
без змен.

## Caddy

Гэты прыклад для Caddy 2 працуе на хосце і звяртаецца да sousvide па `127.0.0.1:7676`. Caddy аўтаматычна
атрымлівае і абнаўляе сертыфікаты і перанакіроўвае HTTP на HTTPS. Захавайце гэта як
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

Caddy па змаўчанні захоўвае `Host` і дадае загалоўкі перасылкі; дадатковыя дырэктывы `header_up` тут не
патрэбныя. Агульны фрагмент імпартуецца па адным разе ў кожны ўзаемавыключальны апрацоўшчык. Гл. у
дакументацыі Caddy [стандартныя налады проксі і тайм-аўты](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) і
[ліміты цела запыту](https://caddyserver.com/docs/caddyfile/directives/request_body).

Праверце канфігурацыю і перазагрузіце:

```sh
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

## nginx

Гэты сайт працуе на хосце, і TLS завяршаецца на nginx. Спачатку атрымайце сертыфікат, напрыклад праз
DNS-праверку Certbot. Для HTTP-01 спачатку ўключыце толькі сервер на порце 80 ніжэй і выкарыстайце
`certbot certonly --webroot -w /var/www/certbot -d sousvide.example.com`; папярэдне стварыце каталог
webroot. Уключайце HTTPS-сервер, калі файлы сертыфіката ўжо існуюць. Захавайце сайт у каталогу сайтаў,
які падключае nginx, унутры кантэксту `http`:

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

[Тайм-аўт чытання nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)
дзейнічае паміж чытаннямі, а не абмяжоўвае паток пяццю хвілінамі. У гэтым прыкладзе HSTS дадае sousvide.
Наладзьце deploy hook абнаўлення ў Certbot, каб пасля абнаўлення сертыфіката nginx перазагружаўся, а потым
праверце канфігурацыю і перазагрузіце сайт:

```sh
sudo nginx -t
sudo systemctl reload nginx
```

## Traefik з меткамі Compose

Гэты самастойны файл Compose замяняе файл Compose толькі з праграмай, а не накладваецца на яго. Стварыце
першы ўліковы запіс адміністратара паводле [кіраўніцтва па Docker](docker.md#стварэнне-першага-ўліковага-запісу-адміністратара),
потым спыніце гэтае разгортванне, не выдаляючы яго том з данымі. Ніжэй выкарыстайце імя наяўнага тома
(`sousvide` для прыкладу з `docker run`; для Compose звычайна `<project>_sousvide`). Спіс тамоў можна
паглядзець праз `docker volume ls`. Стварыце `.env` побач з новым файлам:

```dotenv
SOUSVIDE_VERSION=<version>
SOUSVIDE_DATA_VOLUME=sousvide
ACME_EMAIL=you@example.com
```

Захавайце гэта як `compose.yaml`. Заменіце ўсе ўваходжанні `sousvide.example.com`. У прыкладзе
выкарыстоўваюцца Traefik v3.6 і асобная падсетка; выберыце іншую падсетку, калі гэтая перасякаецца з
вашымі наяўнымі сеткамі.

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

Traefik па змаўчанні перадае хост і задае загалоўкі перасылкі. Больш канкрэтныя маршрутызатары для
загрузак маюць перавагу над маршрутызатарам, які правярае толькі хост. Падключайце
[middleware буферызацыі](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/buffering/)
толькі да загрузак: яно буферызуе і адказы, што на агульным маршрутызатары перашкодзіла б струменевай
перадачы відэа. Для іншых маршрутаў застаюцца ўласныя, меншыя ліміты цела ў sousvide. Прадугледзьце для
Traefik месца на дыску пад адначасовыя буферызаваныя загрузкі. Яго
[тайм-аўты entrypoint](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)
даюць пяць хвілін на чытанне загрузкі і не абмяжоўваюць агульны час запісу адказу, таму доўгія відэа
працягваюць перадавацца. Для больш павольных злучэнняў пры загрузцы павялічце `readtimeout`.

```sh
docker compose config
docker compose up -d
docker compose logs traefik sousvide
```

## Убудаваны TLS

sousvide можа абслугоўваць HTTPS напрамую. Укажыце ў `SOUSVIDE_TLS_CERT_PATH` і `SOUSVIDE_TLS_KEY_PATH`
файлы PEM, даступныя для чытання карыстальніку, ад імя якога працуе праграма. Гэты прыклад выкарыстоўвае
наяўныя сертыфікаты і адкрывае асобны HTTP-слухач для перанакіравання. Задайце ў `SOUSVIDE_VERSION`
выбраны рэліз, спыніце і выдаліце запушчаны кантэйнер, захаваўшы яго том з данымі. Прыклад мантуе том
`sousvide` з [кіраўніцтва па `docker run`](docker.md#праз-docker-run); пасля ўсталёўкі праз Compose том
звычайна называецца `<project>_sousvide` (спіс тамоў — `docker volume ls`), таму ўкажыце гэтае імя ў абедзвюх
опцыях `-v sousvide:/data`. З няправільным томам або томам, экзэмпляр якога так і не атрымаў першага
адміністратара, адміністратарам стаў бы наступны, хто зарэгіструецца, таму каманда спачатку ў рэжыме
толькі для чытання правярае, што ў базе даных тома ёсць уліковы запіс адміністратара, і спыняецца, калі
яго няма.
Праверце, што ваш наяўны ўліковы запіс уваходзіць, адразу пасля запуску.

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

HTTP-слухач адпраўляе перанакіраванне 308 на `SOUSVIDE_PUBLIC_ORIGIN`, які павінен выкарыстоўваць
`https:`. Праверка стану (healthcheck) вобраза падтрымлівае TLS. Калі кліенты падключаюцца напрамую,
пакіньце `SOUSVIDE_TRUST_PROXY` пустым.

Карыстальнік вобраза звычайна мае UID 100 і GID 101; праверце гэта для свайго рэлізу камандай
`docker run --rm --entrypoint id "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"`. Капіюйце абноўленыя
сертыфікаты ў асобны каталог, даступны гэтаму карыстальніку для чытання, а не мантуйце сімвальныя
спасылкі Certbot без файлаў, на якія яны паказваюць:

```sh
sudo install -d -o 100 -g 101 -m 0750 /etc/sousvide-certs
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/fullchain.pem /etc/sousvide-certs/fullchain.pem
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/privkey.pem /etc/sousvide-certs/privkey.pem
docker restart sousvide
```

Выконвайце гэтыя каманды ў deploy hook Certbot пасля абнаўлення. Гарачая перазагрузка сертыфікатаў не
падтрымліваецца; патрэбны перазапуск. Калі файлаў сертыфіката няма або іх немагчыма прачытаць, запуск
спыняецца. Пры ўсталёўцы з зыходнага кода замест гэтага зрабіце ўладальнікам файлаў карыстальніка сэрвісу
і перазапусціце яго сэрвіс systemd.

## Праца ў інтэрнэце

- Зарэгіструйце першага адміністратара, перш чым адкрываць доступ да экзэмпляра, нават калі рэгістрацыя
  закрытая.
- Пакідайце `SOUSVIDE_ACCESS=private`, калі не збіраецеся дазваляць ананімнае выкарыстанне. Публічнае
  прайграванне выкарыстоўвае IP і прапускную здольнасць вашага сервера; для ананімных запытаў і патокаў
  усё роўна дзейнічаюць ліміты праграмы.
- Аддавайце перавагу `SOUSVIDE_REGISTRATION=invite`. Стварайце запрашэнні праз
  [CLI адміністратара](../reference/admin-cli.md): `docker compose exec sousvide sousvide-admin create-invite`
  з Compose, `docker exec sousvide sousvide-admin create-invite` пасля `docker run` або
  `bun run admin -- create-invite` з `packages/app` пры ўсталёўцы з зыходнага кода.
- Задайце дакладны HTTPS-адрас у `SOUSVIDE_PUBLIC_ORIGIN` і давярайце толькі тым проксі, якія
  падключаюцца да сервера.
- Калі вам патрэбныя метрыкі, задайце `SOUSVIDE_METRICS_TOKEN` даўжынёй не менш за 32 сімвалы або
  заблакуйце `/metrics` на проксі. У production без токена `/metrics` вяртае 404.
- Не давайце старонним доступу да тома з данымі і рэзервовых копій. З дапамогай `auth-secret` у
  `SOUSVIDE_DATA_DIR` можна падрабіць сеансы; рэзервовыя копіі базы даных яго не ўключаюць. Запускайце
  вобраз ад яго стандартнага карыстальніка без правоў root.

Каб змяніць ключы подпісу, пастаўце новы ключ першым у спісе `SOUSVIDE_AUTH_SECRETS` праз коску (кожны
ключ павінен мець не менш за 32 сімвалы), перазапусціце сервер і захоўвайце стары ключ не менш за 6
гадзін, каб не перарываць прайграванне (10 хвілін дастаткова толькі для сеансаў уваходу), або 72
гадзіны, калі нявыкарыстаныя запрашэнні павінны заставацца дзейнымі (глядзіце
[доступ](../configure/access.md#запрашэнні-і-cli-адміністратара)), перш чым выдаліць яго і зноў перазапусціць
сервер.

Як паведаміць пра ўразлівасць, гл. у [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md).

## Праверка разгортвання

Прыклады трэба праверыць на вашым хосце з яго сертыфікатамі, сеткай і версіяй проксі. Выканайце
адпаведную праверку канфігурацыі вышэй, а потым:

```sh
curl --fail -I https://sousvide.example.com/healthz
curl -I http://sousvide.example.com/healthz
```

HTTPS павінен вяртаць 200 з `Strict-Transport-Security`, а HTTP — перанакіроўваць на HTTPS. Увайдзіце
адзін раз, каб праверыць адпраўку форм; памылка 403 cross-origin звычайна азначае, што
`SOUSVIDE_PUBLIC_ORIGIN` адрозніваецца ад origin у браўзеры. Імпартуйце файл Takeout і прайграйце відэа
даўжэй за пяць хвілін. Памылка 413, згенераваная проксі, указвае на яго ліміт цела запыту; адмова ад
самой праграмы можа быць звязана з меншым лімітам імпарту ў sousvide. Калі прайграванне спыняецца праз
аднолькавы прамежак часу, праверце тайм-аўты адказу і чытання ад upstream ва ўсіх проксі.
