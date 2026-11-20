---
title: Docker i Compose
description: Uruchom sousvide przez docker run lub Compose, trzymaj dane na wolumenie i załóż pierwsze konto administratora.
---

Obraz to `ghcr.io/crutchcrew/sousvide:<version>`, dla `linux/amd64` i `linux/arm64`. Wybierz
wersję na [stronie GitHub Releases](https://github.com/crutchcrew/sousvide/releases) i użyj jej
tagu bez początkowego `v`. Tagi obrazu:

| Tag               | Wskazuje na                                                            |
| ----------------- | ---------------------------------------------------------------------- |
| `0.1.0`           | To konkretne wydanie. Przypnij właśnie ten tag.                        |
| `0.1`             | Najnowsze wydanie poprawkowe 0.1                                       |
| `latest`          | Najnowsze stabilne wydanie                                             |
| `0.1.1-nightly.3` | Jedno nocne wydanie wstępne, zbudowane z merge’a do `main`             |
| `nightly`         | Najnowsze nocne wydanie wstępne: niewydane zmiany, które mogą się psuć |
| `sha-<commit>`    | Nocny build jednego commita, po jego pierwszych siedmiu znakach        |

Przypnij konkretną wersję, żeby restart nie wybrał po cichu nowego wydania.

Obraz nasłuchuje na porcie **7676**, działa jako użytkownik bez uprawnień roota i przechowuje bazę
SQLite w `/data/sousvide.db`. Nazwany wolumen zamontowany w `/data` zachowuje bazę danych,
wygenerowany klucz podpisujący, pamięć podręczną obrazów i [kopie zapasowe](../operate/backups.md),
gdy kontener zostanie zastąpiony. Docker inicjalizuje nowy nazwany wolumen z właścicielem katalogu
takim jak w obrazie. Jeśli zamiast tego używasz katalogu hosta, najpierw nadaj użytkownikowi obrazu
prawo zapisu do niego.

## Z użyciem docker run

1. Zainstaluj Dockera i wybierz wersję obrazu na GitHub Releases:

   ```sh
   export SOUSVIDE_VERSION="<version>"
   docker pull "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

2. Uruchom kontener z trwałym magazynem danych i dostępem tylko lokalnym:

   ```sh
   docker run -d \
     --name sousvide \
     --restart unless-stopped \
     -p 127.0.0.1:7676:7676 \
     -v sousvide:/data \
     -e SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676 \
     -e SOUSVIDE_ACCESS=private \
     -e SOUSVIDE_REGISTRATION=invite \
     "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

3. Sprawdź uruchomienie:

   ```sh
   docker logs sousvide
   docker inspect --format '{{.State.Health.Status}}' sousvide
   curl --fail http://localhost:7676/healthz
   ```

   Pierwsze uruchomienie tworzy bazę danych i stosuje migracje. Obraz sprawdza `/healthz` co
   30 sekund, z 10-sekundowym okresem karencji przy starcie, 5-sekundowym limitem czasu i trzema
   ponownymi próbami. Poczekaj na `healthy`; jeśli uruchomienie się nie powiedzie, przejrzyj logi.
   Nie usuwaj wbudowanego healthchecka obrazu.

4. Wykonaj kroki z sekcji [Załóż pierwsze konto administratora](#załóż-pierwsze-konto-administratora)
   poniżej.

## Z użyciem Compose

1. Zainstaluj Docker Engine i wtyczkę Docker Compose. Pobierz `compose.yaml` z wybranego wydania
   do nowego katalogu przeznaczonego na instalację:

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. Utwórz plik `.env` obok `compose.yaml`:

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   SOUSVIDE_ACCESS=private
   SOUSVIDE_REGISTRATION=invite
   ```

   Compose używa tego pliku do uzupełnienia ustawień usługi. `private` wymaga zalogowania;
   `public` pozwala na anonimowe przeglądanie i odtwarzanie. Rejestracja może mieć wartość
   `invite`, `open` lub `closed`. Pierwsze konto może się zarejestrować w każdym trybie i zostaje
   kontem administratora.

3. Pobierz obraz i uruchom:

   ```sh
   docker compose config
   docker compose pull
   docker compose up -d --wait
   docker compose ps
   docker compose logs sousvide
   curl --fail http://localhost:7676/healthz
   ```

   Usługa dziedziczy healthcheck obrazu i używa nazwanego wolumenu dla `/data`.
   `docker compose down` zachowuje ten wolumen. `docker compose down --volumes` go usuwa, a wraz
   z nim twoje konta, bibliotekę, klucz podpisujący i kopie zapasowe; używaj tego tylko wtedy, gdy
   chcesz porzucić instancję.

4. Wykonaj poniższe kroki konfiguracji konta.

## Załóż pierwsze konto administratora

Otwórz `http://localhost:7676` i zarejestruj swoje konto. Na pustej instancji zaproszenie nie jest
wymagane. Pierwsze konto zostaje kontem administratora. Zrób to, dopóki usługa jest dostępna tylko
dla ciebie.

Na zdalnym hoście zostaw powiązanie z loopbackiem i połącz się ze swojego komputera przez tunel SSH:

```sh
ssh -N -L 7676:127.0.0.1:7676 user@your-server
```

Następnie otwórz `http://localhost:7676` na swoim komputerze i zarejestruj się tam.

Po rejestracji ustaw `SOUSVIDE_PUBLIC_ORIGIN` na dokładny URL, którego będą używać przeglądarki,
łącznie ze schematem i portem. Wysyłane formularze są z nim porównywane; za reverse proxy to
ustawienie jest wymagane. Aby korzystać z dostępu w sieci LAN z Compose, ustaw `SOUSVIDE_BIND_IP`
na adres IP serwera w sieci LAN i odtwórz usługę poleceniem `docker compose up -d`. Przy
`docker run` zatrzymaj i usuń kontener, a potem powtórz polecenie run z powiązaniem LAN i originem,
zachowując ten sam nazwany wolumen.

Zanim zaczniesz wysyłać dane logowania przez internet, włącz HTTPS. Jeśli dodasz reverse proxy,
skonfiguruj `SOUSVIDE_TRUST_PROXY` wyłącznie z jego łączącymi się adresami IP lub zakresami CIDR
i przekazuj nagłówki `Host`, `X-Forwarded-Proto` i `X-Forwarded-For`.
[Przewodnik po reverse proxy i HTTPS](reverse-proxy.md) zawiera szczegóły wdrożenia.
