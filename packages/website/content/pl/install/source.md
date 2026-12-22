---
title: Ze źródeł
description: Zbuduj sousvide z Bun, uruchom go w trybie produkcyjnym i skonfiguruj jako usługę systemd w Linuksie.
---

Używaj **Bun 1.4.5**, wersji przypiętej w [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json). Zanim zaczniesz, zainstaluj Git
i Bun. Na potrzeby planowania przewidź co najmniej 2 GB RAM na build. Uruchamiaj polecenia
aplikacji jako zwykły użytkownik.

## Sklonuj i zbuduj

```sh
git clone https://github.com/crutchcrew/sousvide.git
cd sousvide
git checkout "v<version>"
bun --version
bun install --frozen-lockfile
bun run build:app
```

Wybierz wydanie na [stronie GitHub Releases](https://github.com/crutchcrew/sousvide/releases)
i zastąp `<version>` wersją z tagu wydania bez początkowego `v`. Instaluj z katalogu głównego
repozytorium: jeden lockfile obejmuje wszystkie pakiety workspace’u. Główne polecenie build buduje
aplikację webową w `packages/app`.

## Skonfiguruj i uruchom

Przejdź do katalogu aplikacji i utwórz jej plik środowiskowy:

```sh
cd packages/app
cp .env.example .env
mkdir -p .data
chmod 700 .data
chmod 600 .env
```

Wpisz do `.env` te początkowe ustawienia, zachowując wszystkie inne ustawienia, których potrzebujesz:

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=.data/sousvide.db
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Bun wczytuje `.env` z katalogu roboczego. Względne ścieżki bazy danych i migracji są rozwiązywane
względem tego katalogu. Przy tym układzie zostaw `SOUSVIDE_MIGRATIONS_PATH=src/db/migrations`. Katalog
danych to domyślnie katalog bazy danych, więc `.data` zawiera bazę danych i wygenerowany klucz
podpisujący; kopie zapasowe bazy danych trafiają domyślnie do `.data/backups`. Zadanie kopii
zapasowych uruchamia się po raz pierwszy minutę po starcie serwera, jeśli nie ma jeszcze żadnej
kopii albo najnowsza ma 24 godziny, a potem mniej więcej co 24 godziny z losowym odchyleniem ±10%,
dopóki serwer działa. Te kopie zapasowe bazy danych nie zawierają klucza podpisującego; przechowuj
kopie bazy danych, a dodatkowo zrób pełną kopię `.data`, która zawiera klucz.

Serwer tworzy bazę danych i kopie zapasowe jako prywatne, niezależnie od umask procesu: brakujący
katalog danych lub kopii zapasowych tworzy z trybem `0700`, a bazę danych, jej pliki `-wal` i `-shm`
oraz każdą kopię zapasową z trybem `0600`. Nie zmienia trybu katalogu ani pliku, który już istnieje,
więc ścieżki, którymi zarządzasz sam, na przykład `SOUSVIDE_BACKUP_DIR` na innym dysku, przekaż
użytkownikowi usługi z trybem `0700`. Jeśli inni użytkownicy mogą czytać istniejący katalog kopii
zapasowych, serwer raz zapisze ostrzeżenie w logu. Baza danych przywrócona ręcznie zachowuje tryb
skopiowanego pliku i przekazuje go swoim nowym plikom `-wal` i `-shm`, więc zostaw przywrócone pliki
z trybem `0600`.

```sh
bun run start
```

Przy starcie tworzona jest baza danych i uruchamiane są migracje. W innym terminalu sprawdź
`curl --fail http://localhost:7676/healthz`, a potem otwórz `http://localhost:7676` i zarejestruj się.
Pierwsze konto zostaje kontem administratora bez zaproszenia, nawet jeśli rejestracja jest
zamknięta. Na zdalnym hoście użyj [przykładu z tunelem SSH](docker.md#załóż-pierwsze-konto-administratora),
żeby zarejestrować się, zanim wystawisz usługę.

Po rejestracji ustaw `SOUSVIDE_PUBLIC_ORIGIN` na URL widoczny dla przeglądarki i zrestartuj serwer.
Zostaw powiązanie z loopbackiem, jeśli reverse proxy działa na tym samym hoście.
[Przewodnik po reverse proxy](reverse-proxy.md) opisuje HTTPS i przekazywane nagłówki. Do
administracji uruchamiaj `bun run admin -- promote <username>` z `packages/app`, z tym samym `.env`
i tą samą bazą danych.

## Usługa systemd w Linuksie

Ten przykład używa dedykowanego użytkownika `sousvide`, zbudowanego checkoutu w `/opt/sousvide`, Bun
w `/usr/local/bin/bun` i danych w `/var/lib/sousvide`. Sprawdź `command -v bun` i ustaw w `ExecStart`
bezwzględną ścieżkę do pliku wykonywalnego, który użytkownik usługi może odczytać. Instalacja Bun
w twoim katalogu domowym może być dla tego użytkownika niedostępna.

Przed włączeniem usługi zbuduj checkout tak jak powyżej. Checkout i jego zależności muszą być
czytelne dla użytkownika usługi. Utwórz użytkownika i katalog danych:

```sh
sudo useradd --system --home-dir /var/lib/sousvide --shell /usr/sbin/nologin sousvide
sudo install -d -o sousvide -g sousvide -m 0700 /var/lib/sousvide
```

Utwórz `/etc/sousvide.env`, należący do roota, z uprawnieniami `0600`:

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=/var/lib/sousvide/sousvide.db
SOUSVIDE_MIGRATIONS_PATH=/opt/sousvide/packages/app/src/db/migrations
SOUSVIDE_DATA_DIR=/var/lib/sousvide
SOUSVIDE_BACKUP_DIR=/var/lib/sousvide/backups
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Utwórz `/etc/systemd/system/sousvide.service`:

```ini
[Unit]
Description=sousvide
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=sousvide
Group=sousvide
WorkingDirectory=/opt/sousvide/packages/app
EnvironmentFile=/etc/sousvide.env
ExecStart=/usr/local/bin/bun run start
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Uruchom usługę i przejrzyj jej logi:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now sousvide
sudo systemctl status sousvide
sudo journalctl -u sousvide -n 100 --no-pager
curl --fail http://localhost:7676/healthz
```

Zarejestruj pierwszego administratora, dopóki dostęp jest lokalny, jak opisano wyżej. Jeśli już
zarejestrowałeś się przy ręcznej konfiguracji, zatrzymaj ten proces i przenieś zawartość jego
katalogu `.data` (bazę danych z plikami `-wal` i `-shm` oraz klucz podpisujący `auth-secret`)
bezpośrednio do `/var/lib/sousvide`, a nie sam katalog `.data`, zanim uruchomisz systemd. Zmień
właściciela na `sousvide`.
Nie uruchamiaj dwóch serwerów na tej samej bazie danych. Przy konfigurowaniu dostępu z zewnątrz
ustaw docelowe `SOUSVIDE_PUBLIC_ORIGIN` w `/etc/sousvide.env`, a potem uruchom
`sudo systemctl restart sousvide`.
