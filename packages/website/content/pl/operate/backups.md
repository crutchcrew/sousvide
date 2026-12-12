---
title: Kopie zapasowe i przywracanie
description: Jak działa automatyczne zadanie kopii zapasowych, jak ręcznie zrobić spójną kopię i jak ją przywrócić.
---

## Kopie zapasowe

SQLite działa w trybie WAL. Nie kopiuj samego działającego pliku `sousvide.db`: niedawno zatwierdzone
dane mogą nadal znajdować się w `sousvide.db-wal`. Użyj mechanizmu kopii zapasowych SQLite albo
zatrzymaj wszystkie procesy zapisujące do bazy danych, zanim skopiujesz katalog danych. Nie uruchamiaj
CLI administratora podczas kopiowania offline.

Zadanie kopii zapasowych uruchamia się po raz pierwszy minutę po starcie serwera, jeśli nie ma
jeszcze żadnej kopii albo najnowsza ma 24 godziny (co najmniej minutę po starcie). Potem działa
mniej więcej co 24 godziny z losowym odchyleniem ±10%. Tworzy spójne kopie bazy danych za pomocą
`VACUUM INTO`, sprawdza ich integralność i przechowuje siedem najnowszych kopii dziennych oraz cztery
kopie niedzielne (te zbiory mogą się pokrywać). Są zapisywane w `SOUSVIDE_BACKUP_DIR`, domyślnie
w katalogu `backups` obok bazy danych. Sprawdzaj w logach błędy kopii zapasowych i trzymaj kopie na
innym dysku lub hoście; kopia na tym samym wolumenie nie chroni przed utratą tego wolumenu. Te kopie
bazy danych nie zawierają klucza podpisującego ani konfiguracji. Rób kopię zapasową zarówno bazy
danych, jak i całego katalogu danych, który zawiera `SOUSVIDE_DATA_DIR/auth-secret`, jeśli klucz
jest tam generowany.

Dla działającej instancji uruchomionej ze źródeł zainstaluj na hoście polecenie `sqlite3` i użyj
`.backup`. Uruchom z `packages/app`, ustawiając `db` na swój
`SOUSVIDE_DATABASE_PATH` (`.data/sousvide.db` zgodnie z
[przewodnikiem po instalacji ze źródeł](../install/source.md)), i zastąp ścieżkę kopii, jeśli chcesz
inną. Z `mode=rw` `sqlite3` kończy się błędem, gdy tego pliku nie ma, zamiast tworzyć pustą bazę
danych:

```sh
db=.data/sousvide.db
mkdir -p /srv/backups/sousvide
sqlite3 "file:$db?mode=rw" ".backup '/srv/backups/sousvide/sousvide.db'"
sqlite3 'file:/srv/backups/sousvide/sousvide.db?mode=rw' 'PRAGMA integrity_check; SELECT count(*) FROM users;'
```

Sprawdzenie powinno wypisać `ok`, a potem liczbę kont. Błąd w rodzaju `no such table: users`
oznacza, że kopia jest pusta albo powstała z niewłaściwego pliku: sprawdź `db` i zrób kopię
ponownie. Skopiuj też `SOUSVIDE_DATA_DIR/auth-secret`, jeśli
został wygenerowany, i bezpiecznie zachowaj plik środowiskowy, skonfigurowane `SOUSVIDE_AUTH_SECRETS`,
konfigurację Compose oraz wszystkie pliki TLS. Obraz Dockera nie zawiera CLI `sqlite3`. Kopia offline
z kontenera nie wymaga dodatkowych narzędzi:

```sh
backup_dir="./sousvide-backup-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup_dir"
docker compose stop sousvide
docker cp "$(docker compose ps --all --quiet sousvide):/data" "$backup_dir/data"
docker compose start sousvide
```

Dla kontenera o nazwie `sousvide` bez Compose użyj `docker stop sousvide`,
`docker cp sousvide:/data "$backup_dir/data"` i `docker start sousvide`. Zachowaj cały skopiowany
katalog, łącznie z plikami WAL i SHM. Jeśli twój `SOUSVIDE_DATA_DIR` lub `SOUSVIDE_BACKUP_DIR` jest
poza `/data`, zrób jego kopię osobno.

## Przywracanie

1. Zatrzymaj serwer i wszystkie procesy CLI. Zanim cokolwiek zastąpisz, zachowaj kopię bieżących
   danych.
2. Użyj tej wersji aplikacji, która utworzyła kopię zapasową. W przypadku kopii SQLite `.backup` lub
   automatycznej kopii bazy danych zastąp plik `SOUSVIDE_DATABASE_PATH` i przed uruchomieniem usuń
   stare pliki `-wal` i `-shm` w miejscu docelowym. Te nieaktualne pliki należą do zastępowanej bazy
   danych. W przypadku kopii katalogu offline zastąp cały katalog, zachowując razem pasujące do
   siebie pliki bazy danych, WAL i SHM.
3. Przywróć wygenerowany `auth-secret` lub skonfigurowane `SOUSVIDE_AUTH_SECRETS` oraz ustawienia
   środowiska. Umieść pliki z powrotem w skonfigurowanych ścieżkach. Upewnij się, że użytkownik usługi
   może czytać i zapisywać katalog danych; Docker działa jako użytkownik `sousvide` bez uprawnień
   roota, więc zachowaj jego własność plików i prywatne uprawnienia klucza.
4. Uruchom usługę. Sprawdź `/healthz`, `/readyz`, logi, logowanie, subskrypcje i historię oglądania.

Dla zatrzymanego kontenera Dockera `docker cp` może skopiować przywrócone pliki do `/data`; nie usuwa
on starych plików w miejscu docelowym, więc po ich zachowaniu najpierw wyczyść lub przenieś starą
zawartość. Nie mieszaj bazy danych z kopii zapasowej z plikami WAL z poprzedniej instalacji.
Okresowo testuj przywracanie na odizolowanej instancji, żeby mieć pewność, że kopie zapasowe nadają
się do użycia.
