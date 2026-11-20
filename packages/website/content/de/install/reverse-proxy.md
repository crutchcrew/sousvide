---
title: Reverse Proxies und HTTPS
sidebarLabel: Reverse Proxy
description: Lege die öffentliche URL fest, terminiere TLS und leite die richtigen Header weiter, mit Caddy, nginx, Traefik oder der eingebauten TLS-Option.
---

Installiere sousvide mit [Docker oder Compose](docker.md) oder [aus dem Quellcode](source.md) und lege
dann das erste Admin-Konto an, solange der Dienst nur für dich erreichbar ist. Wähle eines der
Proxy-Beispiele unten oder nutze [eingebautes TLS](#eingebautes-tls). Ersetze `sousvide.example.com` durch
deine Domain, lass ihre DNS-Einträge auf den Server zeigen und erlaube eingehende Verbindungen auf den
TCP-Ports 80 und 443.

## Einstellungen der Anwendung

Setze `SOUSVIDE_PUBLIC_ORIGIN` auf genau den Origin, den der Browser sieht, einschließlich Schema und
eines eventuellen Nicht-Standard-Ports, ohne Pfad und ohne abschließenden Schrägstrich:

```dotenv
SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com
```

Hinter einem Reverse Proxy ist das Pflicht. Formular-Posts und schreibende API-Anfragen werden dagegen
geprüft; Registrierung und Anmeldung schlagen sonst mit 403 fehl, „Cross-origin request rejected“.
Weitergeleitete Header allein ersetzen diese Einstellung nicht. Starte sousvide neu oder erstelle es neu,
nachdem du seine Umgebung geändert hast.

Setze `SOUSVIDE_TRUST_PROXY` ausschließlich auf die IPs oder CIDRs, von denen sich der Proxy verbindet,
durch Kommas getrennt. Für einen Proxy, der sich über IPv4-Loopback direkt mit einer Installation aus dem
Quellcode verbindet, nimm `SOUSVIDE_TRUST_PROXY=127.0.0.1`. Bei einem Proxy auf dem Host, der den
veröffentlichten Port von Docker anspricht, sieht die App möglicherweise stattdessen das Gateway der
Docker-Bridge. Sieh dir das Netzwerk des Containers an und verwende diese verbindende Adresse.

Mit Compose, aus dem Installationsverzeichnis:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' "$(docker compose ps -q sousvide)"
```

Mit `docker run`:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' sousvide
```

Das Traefik-Beispiel unten gibt dem Proxy eine feste Adresse und vertraut nur dieser Adresse. Verwende
niemals `0.0.0.0/0` oder `::/0`. sousvide vertraut `X-Forwarded-For` nur von einem gelisteten Peer, liest
die Kette von rechts und überspringt vertrauenswürdige Hops. Lässt du `SOUSVIDE_TRUST_PROXY` hinter einem
Proxy leer, teilen sich alle Nutzer ein IP-Rate-Limit, sodass ein einzelner Besucher alle von der
Anmeldung aussperren kann.

Der Proxy muss `Host` beibehalten und `X-Forwarded-Proto` und `X-Forwarded-For` senden. Jeder Proxy
sollte die Adresse seines unmittelbaren Peers anhängen oder eine nicht vertrauenswürdige eingehende Kette
durch diese Adresse ersetzen. Sitzt ein weiterer Proxy oder ein CDN davor, konfiguriere auch an jedem Hop
dessen vertrauenswürdige Adressen. Die Beispiele gehen davon aus, dass der Proxy Browserverbindungen direkt
annimmt.

Lass `SOUSVIDE_TLS_CERT_PATH`, `SOUSVIDE_TLS_KEY_PATH` und `SOUSVIDE_HTTP_REDIRECT_PORT` ungesetzt, wenn
der Proxy TLS terminiert. sousvide läuft im HTTPS-Modus, wenn es TLS selbst ausliefert oder
`SOUSVIDE_PUBLIC_ORIGIN` mit `https:` beginnt, sodass auch ein Proxy, der TLS terminiert und mit sousvide
über einfaches HTTP spricht, ihn bekommt. Im HTTPS-Modus sind die Anmelde-Cookies `Secure` und heißen
`__Host-at` und `__Host-rt`, HSTS wird gesendet, sofern nicht `SOUSVIDE_HSTS=off` gesetzt ist, und
`upgrade-insecure-requests` wird Antworten hinzugefügt, die eine Content Security Policy enthalten. Sonst
heißen die Cookies `at` und `rt`, ohne diese Schutzmechanismen. Wenn dein Proxy bereits HSTS hinzufügt,
setze in sousvide `SOUSVIDE_HSTS=off`, um doppelte Header zu vermeiden. Halte Port 7676 privat:
Veröffentliche ihn für einen Proxy auf dem Host nur auf Loopback, oder nutze für einen Proxy im Container
ein gemeinsames Docker-Netzwerk, ohne ihn zu veröffentlichen.

## Uploads und Videostreams

Erlaube für Google-Takeout-Importe Request-Bodys von **256 MB** (268.435.456 Bytes, also 256 MiB) auf
`/api/imports/`. Erlaube 3 MiB auf `/api/account/avatar` für die 2 MiB große Avatar-Datei plus Framing.
Behalte anderswo kleinere Limits bei. Das sind Obergrenzen des Proxys; sousvide setzt weiterhin seine
eigenen Limits durch, darunter 200 MiB für Uploads von Verlauf, Dateiexport und Takeout und kleinere
Limits für andere Importformate.

Videoantworten über `/player/proxy` können minutenlang offen bleiben. Verwende einen langen Read-Timeout zum
Upstream, etwa 300 Sekunden zwischen zwei Lesevorgängen, und streame Antworten, ohne das ganze Video zu
puffern. Vermeide einen kurzen Timeout für die Gesamtdauer der Antwort; Livestreams können viel länger
laufen.

Setze dieselbe Direktive nicht zweimal, wenn du ein gemeinsames Snippet einbindest. Prüfe, was das
Snippet bereits enthält, bevor du Header, Body-Limits oder Timeouts hinzufügst. In nginx kann eine
wiederholte Direktive wie `proxy_read_timeout` im selben Konfigurationskontext den Start verhindern. Das
Body-Limit einer Location kann ein geerbtes Server-Limit absichtlich überschreiben, wie im Beispiel unten.

## Komprimierung von Antworten

sousvide komprimiert seine eigenen HTML-, JSON- und Textantworten mit gzip, wenn der Browser gzip
akzeptiert, und lässt Videos, Bilder und bereits kodierte Antworten in Ruhe. Hinter einem Proxy sollte
nur eine Seite komprimieren. Wenn dein Proxy Antworten komprimiert, entferne den `Accept-Encoding`-Header
des Browsers aus der Anfrage, die er an sousvide weiterleitet. sousvide sendet dann unkomprimierte Bodys,
und der Proxy komprimiert sie einmal, mit Brotli oder zstd, wo er das anbietet. Vergisst du das, gehen
keine Seiten kaputt, denn Proxys überspringen Antworten, die bereits `Content-Encoding` tragen, aber die
Arbeit läuft dann in der einzigen Event-Loop von sousvide, und die besseren Codecs des Proxys bleiben
ungenutzt.

Beschränke die Komprimierung des Proxys auf Text- und JSON-Typen, damit Videos von `/player/proxy` und
Thumbnails von `/_image` unverändert durchgehen.

- nginx: Füge `proxy_set_header Accept-Encoding "";` neben den anderen `proxy_set_header`-Zeilen im
  HTTPS-Server hinzu und aktiviere `gzip on;`, `gzip_vary on;` und eine `gzip_types`-Liste mit Text- und
  JSON-Typen. Die Standardliste `gzip_types` schließt Videos und Bilder bereits aus.
- Caddy: Füge `header_up -Accept-Encoding` innerhalb von `reverse_proxy` und eine Direktive
  `encode zstd gzip` im Site-Block hinzu. `encode` komprimiert standardmäßig nur textartige Typen.
- Traefik: Hänge eine `compress`-Middleware mit `includedcontenttypes` an, die `text/html`, `text/css`,
  `application/javascript` und `application/json` auflistet, und eine `headers`-Middleware mit
  `customrequestheaders.Accept-Encoding=` (ein leerer Wert entfernt den Header).

Wenn der Proxy nicht komprimiert, ändere nichts: sousvide komprimiert, und der Proxy reicht den
gzip-Body durch.

## Caddy

Dieses Beispiel für Caddy 2 läuft auf dem Host und erreicht sousvide unter `127.0.0.1:7676`. Caddy
beschafft und erneuert Zertifikate und leitet HTTP automatisch auf HTTPS um. Speichere das als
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

Caddy behält `Host` standardmäßig bei und liefert die Forwarded-Header mit; zusätzliche
`header_up`-Direktiven sind hier unnötig. Das gemeinsame Snippet wird einmal pro exklusivem Handler
importiert. Siehe Caddys Dokumentation zu
[Proxy-Standardwerten und Timeouts](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) und
[Limits für Request-Bodys](https://caddyserver.com/docs/caddyfile/directives/request_body).

Prüfen und neu laden:

```sh
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

## nginx

Diese Site läuft auf dem Host und terminiert TLS bei nginx. Beschaffe zuerst ein Zertifikat, zum
Beispiel mit der DNS-Challenge von Certbot. Für HTTP-01 aktivierst du anfangs nur den Server für Port 80
unten und verwendest `certbot certonly --webroot -w /var/www/certbot -d sousvide.example.com`; lege das
Webroot vorher an. Aktiviere den HTTPS-Server, sobald die Zertifikatsdateien existieren. Speichere die
Site im eingebundenen Site-Verzeichnis von nginx, innerhalb des `http`-Kontexts:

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

Der [Read-Timeout von nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)
gilt zwischen zwei Lesevorgängen und begrenzt den Stream nicht auf fünf Minuten. In diesem Beispiel
liefert sousvide HSTS. Konfiguriere den Deploy-Hook für die Erneuerung in Certbot so, dass er nginx nach
der Erneuerung neu lädt, und prüfe und lade dann die Site neu:

```sh
sudo nginx -t
sudo systemctl reload nginx
```

## Traefik mit Compose-Labels

Diese eigenständige Compose-Datei ersetzt die Compose-Datei, die nur die Anwendung enthält; sie
überlagert sie nicht. Lege das erste Admin-Konto mit der [Docker-Anleitung](docker.md#das-erste-admin-konto-anlegen)
an und stoppe dann dieses Deployment, ohne sein Daten-Volume zu löschen. Verwende unten den Namen seines
bestehenden Volumes (`sousvide` beim Beispiel mit `docker run`; bei Compose meist `<project>_sousvide`).
Volumes listest du mit `docker volume ls` auf. Lege neben der neuen Datei eine `.env` an:

```dotenv
SOUSVIDE_VERSION=<version>
SOUSVIDE_DATA_VOLUME=sousvide
ACME_EMAIL=you@example.com
```

Speichere das als `compose.yaml`. Ändere jedes Vorkommen von `sousvide.example.com`. Das Beispiel nutzt
Traefik v3.6 und ein eigenes Subnetz; wähle ein anderes Subnetz, falls es sich mit deinen bestehenden
Netzwerken überschneidet.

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

Traefik leitet den Host standardmäßig weiter und setzt die Forwarded-Header. Die spezifischeren Router
für Uploads haben Vorrang vor dem Router, der nur auf den Host prüft. Hänge die
[Buffering-Middleware](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/buffering/)
nur an Uploads an: Sie puffert auch Antworten, was das Video-Streaming auf dem allgemeinen Router
verhindern würde. Andere Routen behalten die eigenen, kleineren Body-Limits von sousvide. Plane in
Traefik Speicherplatz für gleichzeitig gepufferte Uploads ein. Seine
[Entrypoint-Timeouts](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)
erlauben fünf Minuten zum Lesen eines Uploads und keine Frist für das Schreiben der gesamten Antwort,
sodass lange Videos weiter streamen. Erhöhe `readtimeout` für langsamere Upload-Verbindungen.

```sh
docker compose config
docker compose up -d
docker compose logs traefik sousvide
```

## Eingebautes TLS

sousvide kann HTTPS direkt ausliefern. Setze sowohl `SOUSVIDE_TLS_CERT_PATH` als auch
`SOUSVIDE_TLS_KEY_PATH` auf PEM-Dateien, die sein Laufzeitnutzer lesen kann. Dieses Beispiel nutzt
vorhandene Zertifikate und stellt einen separaten Listener für HTTP-Weiterleitungen bereit. Setze
`SOUSVIDE_VERSION` auf das gewünschte Release und stoppe und entferne den laufenden Container, wobei du
sein Daten-Volume behältst. Das Beispiel bindet das Volume `sousvide` aus der
[Anleitung zu `docker run`](docker.md#mit-docker-run) ein; nach einer Installation mit Compose heißt das
Volume meist `<project>_sousvide` (auflisten mit `docker volume ls`), trage diesen Namen also in beide
`-v sousvide:/data`-Optionen ein. Bei einem falschen Volume oder einem, dessen Instanz nie ihren ersten Admin
bekommen hat, würde die nächste Person, die sich registriert, zum Admin, deshalb prüft der Befehl zuerst
schreibgeschützt, ob die Datenbank des Volumes ein Admin-Konto enthält, und bricht ab, wenn nicht. Prüfe direkt nach dem Start, ob sich dein bestehendes Konto anmelden kann.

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

Der HTTP-Listener sendet eine 308-Weiterleitung auf `SOUSVIDE_PUBLIC_ORIGIN`, das `https:` verwenden
muss. Der Healthcheck des Images kommt mit TLS zurecht. Lass `SOUSVIDE_TRUST_PROXY` leer, wenn sich
Clients direkt verbinden.

Der Nutzer des Images hat normalerweise UID 100 und GID 101; prüfe das für dein Release mit
`docker run --rm --entrypoint id "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"`. Kopiere erneuerte
Zertifikate in ein eigenes Verzeichnis, das dieser Nutzer lesen kann, statt die Symlinks von Certbot ohne
ihre Ziele einzubinden:

```sh
sudo install -d -o 100 -g 101 -m 0750 /etc/sousvide-certs
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/fullchain.pem /etc/sousvide-certs/fullchain.pem
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/privkey.pem /etc/sousvide-certs/privkey.pem
docker restart sousvide
```

Führe diese Befehle nach der Erneuerung im Deploy-Hook von Certbot aus. Einen Hot Reload der Zertifikate
gibt es nicht; ein Neustart ist nötig. Fehlende oder nicht lesbare Zertifikatsdateien verhindern den
Start. Bei einer Installation aus dem Quellcode verwendest du stattdessen die Besitzrechte des
Service-Nutzers und startest dessen systemd-Dienst neu.

## Betrieb im Internet

- Registriere den ersten Admin, bevor du die Instanz erreichbar machst, auch bei geschlossener
  Registrierung.
- Behalte `SOUSVIDE_ACCESS=private` bei, sofern du keine anonyme Nutzung zulassen willst. Öffentliche
  Wiedergabe nutzt die IP und Bandbreite deines Servers; anonyme Anfragen und Streams haben trotzdem
  Budgets in der Anwendung.
- Nimm bevorzugt `SOUSVIDE_REGISTRATION=invite`. Erstelle Einladungen mit der
  [Admin-CLI](../reference/admin-cli.md): `docker compose exec sousvide sousvide-admin create-invite`
  mit Compose, `docker exec sousvide sousvide-admin create-invite` nach `docker run` oder
  `bun run admin -- create-invite` aus `packages/app` bei einer Installation aus dem Quellcode.
- Setze den exakten HTTPS-Wert für `SOUSVIDE_PUBLIC_ORIGIN` und vertraue nur den Proxys, die sich verbinden.
- Setze `SOUSVIDE_METRICS_TOKEN` auf mindestens 32 Zeichen, wenn du Metriken brauchst, oder blockiere
  `/metrics` am Proxy. In Produktion antwortet `/metrics` ohne Token mit 404.
- Halte das Daten-Volume und die Backups privat. Mit dem `auth-secret` in `SOUSVIDE_DATA_DIR` lassen sich
  Sitzungen fälschen; Datenbank-Backups enthalten es nicht. Führe das Image als seinen standardmäßigen
  Nicht-Root-Nutzer aus.

Um Signaturschlüssel zu rotieren, setze den neuen Schlüssel an die erste Stelle der kommagetrennten
`SOUSVIDE_AUTH_SECRETS` (jeder Schlüssel muss mindestens 32 Zeichen lang sein), starte neu und behalte den
alten Schlüssel mindestens 6 Stunden, damit die Wiedergabe nicht unterbrochen wird (10 Minuten reichen nur
für Anmeldesitzungen) oder 72 Stunden, wenn unbenutzte Einladungen gültig bleiben müssen (siehe
[Zugriff](../configure/access.md#einladungen-und-die-admin-cli)), bevor du ihn entfernst und erneut neu startest.

Wie du Sicherheitslücken meldest, steht in [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md).

## Deployment überprüfen

Die Beispiele müssen auf deinem Host mit dessen Zertifikaten, Netzwerk und Proxy-Version überprüft
werden. Führe die passende Konfigurationsprüfung von oben aus und dann:

```sh
curl --fail -I https://sousvide.example.com/healthz
curl -I http://sousvide.example.com/healthz
```

Erwartet wird, dass HTTPS 200 mit `Strict-Transport-Security` zurückgibt und HTTP auf HTTPS umleitet.
Melde dich einmal an, um Formular-Posts zu prüfen; ein Cross-Origin-403 bedeutet meist, dass
`SOUSVIDE_PUBLIC_ORIGIN` vom Origin des Browsers abweicht. Importiere eine Takeout-Datei und spiele ein
Video länger als fünf Minuten ab. Ein vom Proxy erzeugtes 413 deutet auf dessen Body-Limit hin; eine
Ablehnung durch die Anwendung kann am kleineren Importlimit von sousvide liegen. Wenn die Wiedergabe in
einem festen Intervall abbricht, prüfe bei jedem Proxy die Timeouts für Antworten und für das Lesen vom
Upstream.
