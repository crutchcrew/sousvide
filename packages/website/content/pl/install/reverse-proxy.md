---
title: Reverse proxy i HTTPS
sidebarLabel: Reverse proxy
description: Ustaw publiczny URL, terminuj TLS i przekazuj właściwe nagłówki za pomocą Caddy, nginx, Traefik albo wbudowanej obsługi TLS.
---

Zainstaluj sousvide [przez Dockera lub Compose](docker.md) albo [ze źródeł](source.md), a potem utwórz
pierwsze konto administratora, dopóki usługa jest dostępna tylko dla ciebie. Wybierz jeden z przykładów proxy
poniżej albo użyj [wbudowanego TLS](#wbudowany-tls). Zastąp `sousvide.example.com` swoją domeną, skieruj
jej rekordy DNS na serwer i otwórz przychodzące porty TCP 80 i 443.

## Ustawienia aplikacji

Ustaw `SOUSVIDE_PUBLIC_ORIGIN` na dokładny origin widziany przez przeglądarkę, ze schematem i ewentualnym niestandardowym
portem, bez ścieżki i bez końcowego ukośnika:

```dotenv
SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com
```

Za reverse proxy to ustawienie jest wymagane. To z nim porównywane są wysyłane formularze i zapisy przez API;
bez niego rejestracja i logowanie kończą się błędem 403, „Cross-origin request rejected”. Samo przekazywanie
nagłówków nie zastępuje tego ustawienia. Po zmianie środowiska zrestartuj sousvide lub utwórz kontener
od nowa.

Ustaw `SOUSVIDE_TRUST_PROXY` wyłącznie na adresy IP lub CIDR, z których łączy się proxy, rozdzielone przecinkami. Dla proxy,
które łączy się bezpośrednio z instalacją ze źródeł przez loopback IPv4, użyj `SOUSVIDE_TRUST_PROXY=127.0.0.1`.
Gdy proxy na hoście łączy się z opublikowanym portem Dockera, aplikacja może zamiast tego widzieć bramę
mostu Dockera. Sprawdź sieć kontenera i użyj tego adresu, z którego przychodzi połączenie.

Z Compose, w katalogu instalacji:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' "$(docker compose ps -q sousvide)"
```

Z `docker run`:

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' sousvide
```

Poniższy przykład z Traefik nadaje proxy stały adres i ufa tylko jemu. Nigdy nie używaj
`0.0.0.0/0` ani `::/0`. sousvide ufa `X-Forwarded-For` tylko od wymienionego węzła, czyta łańcuch
od prawej i pomija zaufane przeskoki. Pozostawienie pustego `SOUSVIDE_TRUST_PROXY` za proxy sprawia, że wszyscy użytkownicy
dzielą jeden limit dla jednego IP, więc jeden odwiedzający może zablokować logowanie wszystkim.

Proxy musi zachowywać `Host` i wysyłać `X-Forwarded-Proto` oraz `X-Forwarded-For`. Każde proxy powinno
dopisywać adres swojego bezpośredniego sąsiada albo zastępować tym adresem niezaufany przychodzący łańcuch.
Jeśli przed nim stoi kolejne proxy lub CDN, skonfiguruj zaufane adresy również na każdym przeskoku.
Przykłady zakładają, że proxy przyjmuje połączenia z przeglądarek bezpośrednio.

Gdy TLS terminuje proxy, pozostaw `SOUSVIDE_TLS_CERT_PATH`, `SOUSVIDE_TLS_KEY_PATH` i `SOUSVIDE_HTTP_REDIRECT_PORT` nieustawione.
sousvide działa w trybie HTTPS, gdy sam obsługuje TLS albo gdy `SOUSVIDE_PUBLIC_ORIGIN` zaczyna się od `https:`, więc
proxy, które terminuje TLS i rozmawia z sousvide zwykłym HTTP, nadal z tego trybu korzysta. W trybie HTTPS ciasteczka
logowania mają flagę `Secure` i nazywają się `__Host-at` oraz `__Host-rt`, HSTS jest wysyłany, chyba że ustawisz `SOUSVIDE_HSTS=off`, a
do odpowiedzi z nagłówkiem Content Security Policy dodawane jest `upgrade-insecure-requests`. W przeciwnym razie
ciasteczka nazywają się `at` i `rt` i nie mają tych zabezpieczeń.
Jeśli twoje proxy już dodaje HSTS, ustaw w sousvide `SOUSVIDE_HSTS=off`, aby uniknąć zdublowanych nagłówków.
Trzymaj port 7676 w prywatności: dla proxy na hoście publikuj go na loopbacku, a dla proxy w kontenerze użyj wspólnej sieci Dockera
bez publikowania portu.

## Przesyłanie plików i strumienie wideo

Dla importów z Google Takeout zezwól na ciała żądań do **256 MB** (268 435 456 bajtów, czyli 256 MiB) na `/api/imports/`.
Na `/api/account/avatar` zezwól na 3 MiB: plik awatara do 2 MiB plus narzut ramek.
Gdzie indziej zachowaj mniejsze limity. To limity po stronie proxy; sousvide i tak egzekwuje własne,
w tym 200 MiB dla historii, eksportu plików i przesyłanych plików Takeout oraz mniejsze limity dla innych formatów
importu.

Odpowiedzi wideo przez `/player/proxy` mogą pozostawać otwarte przez wiele minut. Ustaw długi timeout odczytu
z upstreamu, na przykład 300 sekund między odczytami, i strumieniuj odpowiedzi bez buforowania całego
wideo. Unikaj krótkiego timeoutu na całkowity czas odpowiedzi; transmisje na żywo mogą trwać znacznie dłużej.

Nie ustawiaj tej samej dyrektywy dwa razy, gdy dołączasz wspólny fragment konfiguracji. Zanim dodasz nagłówki, limity ciała
lub timeouty, sprawdź, co ten fragment już zawiera. W nginx powtórzenie dyrektywy,
takiej jak `proxy_read_timeout`, w tym samym zakresie konfiguracji może uniemożliwić start. Limit ciała w bloku location
może celowo nadpisać limit odziedziczony z bloku server, jak w przykładzie poniżej.

## Kompresja odpowiedzi

sousvide kompresuje gzipem własne odpowiedzi HTML, JSON i tekstowe, gdy przeglądarka akceptuje gzip, i nie rusza
wideo, obrazów ani odpowiedzi już zakodowanych. Za proxy niech kompresuje tylko jedna strona. Jeśli twoje
proxy kompresuje odpowiedzi, usuń nagłówek `Accept-Encoding` przeglądarki z żądania, które przekazuje
do sousvide. sousvide wysyła wtedy nieskompresowane treści, a proxy kompresuje je raz, za pomocą
brotli lub zstd, jeśli je oferuje. Jeśli o tym zapomnisz, strony nie przestaną działać, bo proxy pomijają
odpowiedzi, które już mają `Content-Encoding`, ale praca odbywa się wtedy w jedynej pętli zdarzeń sousvide,
a lepsze kodeki proxy pozostają nieużywane.

Ogranicz kompresję w proxy do typów tekstowych i JSON, aby wideo z `/player/proxy` i miniatury z `/_image`
przechodziły nietknięte.

- nginx: dodaj `proxy_set_header Accept-Encoding "";` obok pozostałych linii `proxy_set_header` w
  serwerze HTTPS i włącz `gzip on;`, `gzip_vary on;` oraz listę `gzip_types` z typami tekstowymi i JSON.
  Domyślne `gzip_types` już wyklucza wideo i obrazy.
- Caddy: dodaj `header_up -Accept-Encoding` wewnątrz `reverse_proxy` i dyrektywę `encode zstd gzip`
  w bloku witryny. `encode` domyślnie kompresuje tylko typy tekstopodobne.
- Traefik: podłącz middleware `compress` z `includedcontenttypes` zawierającym `text/html`,
  `text/css`, `application/javascript` i `application/json` oraz middleware `headers` z
  `customrequestheaders.Accept-Encoding=` (pusta wartość usuwa nagłówek).

Jeśli proxy nie kompresuje, niczego nie zmieniaj: sousvide kompresuje, a proxy przekazuje treść w gzipie
dalej.

## Caddy

Ten przykład z Caddy 2 działa na hoście i łączy się z sousvide pod `127.0.0.1:7676`. Caddy automatycznie uzyskuje i
odnawia certyfikaty oraz przekierowuje HTTP na HTTPS. Zapisz to jako `/etc/caddy/Caddyfile`:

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

Caddy domyślnie zachowuje `Host` i dostarcza nagłówki przekazywania; dodatkowe dyrektywy `header_up`
nie są tu potrzebne. Wspólny fragment jest importowany raz w każdym rozłącznym handlerze. Zobacz w dokumentacji Caddy
[domyślne ustawienia proxy i timeouty](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) oraz
[limity ciała żądania](https://caddyserver.com/docs/caddyfile/directives/request_body).

Zweryfikuj konfigurację i przeładuj:

```sh
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

## nginx

Ta witryna działa na hoście, a TLS terminuje nginx. Najpierw uzyskaj certyfikat, na przykład
przez wyzwanie DNS w Certbot. Przy HTTP-01 włącz na początek tylko poniższy serwer na porcie 80 i użyj
`certbot certonly --webroot -w /var/www/certbot -d sousvide.example.com`; wcześniej utwórz katalog webroot.
Serwer HTTPS włącz, gdy pliki certyfikatu już istnieją. Zapisz witrynę w dołączanym katalogu witryn nginx,
w kontekście `http`:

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

[Timeout odczytu w nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)
dotyczy czasu między odczytami i nie ogranicza strumienia do pięciu minut. W tym przykładzie HSTS dostarcza
sousvide. Skonfiguruj w Certbot hook wdrożeniowy, który po odnowieniu przeładuje nginx, a potem zweryfikuj
konfigurację i przeładuj witrynę:

```sh
sudo nginx -t
sudo systemctl reload nginx
```

## Traefik z etykietami Compose

Ten samodzielny plik Compose zastępuje plik Compose zawierający tylko aplikację; nie jest na niego nakładany.
Utwórz pierwsze konto administratora zgodnie z [przewodnikiem po Dockerze](docker.md#załóż-pierwsze-konto-administratora),
a potem zatrzymaj to wdrożenie, nie usuwając jego wolumenu z danymi. Poniżej użyj nazwy tego istniejącego wolumenu
(`sousvide` w przykładzie z `docker run`; w przypadku Compose zwykle `<project>_sousvide`). Wolumeny wyświetlisz
poleceniem `docker volume ls`. Obok nowego pliku utwórz `.env`:

```dotenv
SOUSVIDE_VERSION=<version>
SOUSVIDE_DATA_VOLUME=sousvide
ACME_EMAIL=you@example.com
```

Zapisz to jako `compose.yaml`. Zmień każde wystąpienie `sousvide.example.com`. Przykład używa
Traefik v3.6 i dedykowanej podsieci; wybierz inną podsieć, jeśli ta nakłada się na twoje istniejące sieci.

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

Traefik domyślnie przekazuje host i ustawia nagłówki przekazywania. Bardziej szczegółowe routery dla przesyłanych plików
mają pierwszeństwo przed routerem dopasowującym tylko host. Podłącz
[middleware buforujący](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/buffering/)
wyłącznie do przesyłania plików: buforuje on także odpowiedzi, co na ogólnym routerze uniemożliwiłoby
strumieniowanie wideo. Pozostałe trasy zachowują własne, mniejsze limity ciała sousvide. Zapewnij Traefikowi miejsce na dysku
na równoczesne buforowane przesyłania. Jego
[timeouty entrypointów](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)
dają pięć minut na odczyt przesyłanego pliku i nie wyznaczają żadnego limitu na całkowity zapis odpowiedzi, więc długie filmy
nadal się strumieniują. Zwiększ `readtimeout` dla wolniejszych połączeń przy przesyłaniu.

```sh
docker compose config
docker compose up -d
docker compose logs traefik sousvide
```

## Wbudowany TLS

sousvide może serwować HTTPS bezpośrednio. Ustaw zarówno `SOUSVIDE_TLS_CERT_PATH`, jak i `SOUSVIDE_TLS_KEY_PATH` na pliki PEM czytelne
dla użytkownika, jako który działa. Ten przykład używa istniejących certyfikatów i wystawia osobny nasłuch
przekierowujący HTTP. Ustaw `SOUSVIDE_VERSION` na wybrane wydanie, a następnie zatrzymaj i usuń działający kontener,
zachowując jego wolumen z danymi. Przykład montuje wolumen `sousvide` z
[przewodnika po `docker run`](docker.md#z-użyciem-docker-run); po instalacji przez Compose wolumen nazywa się zwykle
`<project>_sousvide` (wyświetlisz je poleceniem `docker volume ls`), więc wpisz tę nazwę w obu
opcjach `-v sousvide:/data`. Przy błędnym wolumenie albo takim, którego instancja nigdy nie dostała pierwszego administratora,
administratorem zostałaby następna osoba, która się zarejestruje, dlatego polecenie najpierw sprawdza, tylko do odczytu, czy baza danych
w wolumenie ma konto administratora, i przerywa, jeśli go nie ma. Zaraz po starcie sprawdź, czy możesz zalogować się
na swoje istniejące konto.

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

Nasłuch HTTP wysyła przekierowanie 308 na `SOUSVIDE_PUBLIC_ORIGIN`, który musi używać `https:`. Healthcheck
obrazu obsługuje TLS. Gdy klienty łączą się bezpośrednio, pozostaw `SOUSVIDE_TRUST_PROXY` puste.

Użytkownik obrazu ma zwykle UID 100 i GID 101; sprawdź to dla swojego wydania poleceniem
`docker run --rm --entrypoint id "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"`. Kopiuj odnowione
certyfikaty do dedykowanego katalogu czytelnego dla tego użytkownika, zamiast montować dowiązania symboliczne Certbota
bez plików, na które wskazują:

```sh
sudo install -d -o 100 -g 101 -m 0750 /etc/sousvide-certs
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/fullchain.pem /etc/sousvide-certs/fullchain.pem
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/privkey.pem /etc/sousvide-certs/privkey.pem
docker restart sousvide
```

Uruchamiaj te polecenia w hooku wdrożeniowym Certbota po odnowieniu. Przeładowanie certyfikatów w locie nie jest dostępne;
wymagany jest restart. Brakujące lub nieczytelne pliki certyfikatów zatrzymują start. Przy instalacji ze źródeł
nadaj własność użytkownikowi usługi i zamiast tego zrestartuj jej usługę systemd.

## Udostępnianie w internecie

- Zarejestruj pierwszego administratora, zanim wystawisz instancję, nawet przy zamkniętej rejestracji.
- Pozostaw `SOUSVIDE_ACCESS=private`, chyba że chcesz pozwolić na anonimowe korzystanie. Publiczne odtwarzanie używa
  IP i przepustowości twojego serwera; anonimowe zapytania i strumienie nadal podlegają budżetom aplikacji.
- Wybieraj raczej `SOUSVIDE_REGISTRATION=invite`. Zaproszenia twórz za pomocą
  [CLI administracyjnego](../reference/admin-cli.md): `docker compose exec sousvide sousvide-admin create-invite`
  przy Compose, `docker exec sousvide sousvide-admin create-invite` po `docker run` albo
  `bun run admin -- create-invite` w `packages/app` przy instalacji ze źródeł.
- Ustaw dokładny origin HTTPS w `SOUSVIDE_PUBLIC_ORIGIN` i ufaj tylko proxy, które się łączą.
- Jeśli potrzebujesz metryk, ustaw `SOUSVIDE_METRICS_TOKEN` na co najmniej 32 znaki albo zablokuj `/metrics` na
  proxy. W produkcji `/metrics` bez tokena zwraca 404.
- Trzymaj wolumen danych i kopie zapasowe w prywatności. `auth-secret` w `SOUSVIDE_DATA_DIR` pozwala sfałszować
  sesje; kopie bazy danych go nie zawierają. Uruchamiaj obraz jako jego domyślnego użytkownika innego niż root.

Aby zrotować klucze podpisujące, umieść nowy klucz na początku listy `SOUSVIDE_AUTH_SECRETS` rozdzielonej przecinkami (każdy klucz musi mieć
co najmniej 32 znaki), zrestartuj serwer i zachowaj stary klucz przez co najmniej 6 godzin, aby nie przerywać
odtwarzania (10 minut wystarczy tylko dla sesji logowania), albo przez 72 godziny, jeśli niewykorzystane zaproszenia mają
pozostać ważne (zobacz [dostęp](../configure/access.md#zaproszenia-i-cli-administratora)), zanim go usuniesz i ponownie
zrestartujesz serwer.

Zgłaszanie podatności opisuje [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md).

## Sprawdzenie wdrożenia

Przykłady trzeba zweryfikować na twoim hoście, z jego certyfikatami, siecią i wersją proxy. Uruchom
odpowiednie sprawdzenie konfiguracji z powyższych sekcji, a potem:

```sh
curl --fail -I https://sousvide.example.com/healthz
curl -I http://sousvide.example.com/healthz
```

HTTPS powinno zwrócić 200 z `Strict-Transport-Security`, a HTTP przekierować na HTTPS. Zaloguj się
raz, aby sprawdzić wysyłanie formularzy; błąd 403 cross-origin zwykle oznacza, że `SOUSVIDE_PUBLIC_ORIGIN` różni się od originu
przeglądarki. Zaimportuj plik Takeout i odtwarzaj film przez ponad pięć minut. Błąd 413 wygenerowany przez proxy
wskazuje na jego limit ciała żądania; odrzucenie przez aplikację może wynikać z mniejszego limitu importu w sousvide.
Jeśli odtwarzanie zatrzymuje się w stałych odstępach, sprawdź timeouty odpowiedzi i odczytu z upstreamu w każdym proxy.
