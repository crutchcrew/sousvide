---
title: Szybki start
description: Uruchom instancję z Docker Compose, załóż pierwsze konto administratora i sprawdź, co dalej.
---

Nie ma publicznej instancji: uruchamiasz własną. Ta strona korzysta z Docker Compose. Jeśli chcesz
użyć `docker run`, zbudować ze źródeł albo wystawić usługę w internecie, skorzystaj z linków na końcu.

## Zanim zaczniesz

Zainstaluj Dockera z wtyczką Compose. Wymagania dotyczące CPU, pamięci, dysku i sieci znajdziesz
w sekcji [wymagania](requirements.md). Wybierz wersję na
[stronie GitHub Releases](https://github.com/crutchcrew/sousvide/releases) i użyj jej tagu bez
początkowego `v`. Przypnij konkretną wersję, żeby restart nie wybrał po cichu nowego wydania;
[tagi obrazu](../install/docker.md) obejmują `latest` dla najnowszego stabilnego wydania oraz
`nightly` dla najnowszego buildu `main`.

## Uruchom instancję

1. Pobierz `compose.yaml` z wybranego wydania do nowego katalogu:

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. Utwórz obok niego plik `.env`:

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   ```

3. Uruchom usługę i sprawdź, czy działa poprawnie:

   ```sh
   docker compose up -d --wait
   curl --fail http://localhost:7676/healthz
   ```

   Pierwsze uruchomienie tworzy bazę danych i stosuje migracje. Port jest powiązany z `127.0.0.1`,
   dopóki nie ustawisz `SOUSVIDE_BIND_IP`.

4. Otwórz <http://localhost:7676> i zarejestruj się. Na pustej instancji pierwsze konto zostaje
   kontem administratora, bez zaproszenia i w każdym trybie rejestracji.

Zrób to, dopóki usługa jest dostępna tylko dla ciebie. Na zdalnym hoście użyj tunelu SSH opisanego
w [Docker i Compose](../install/docker.md#załóż-pierwsze-konto-administratora).

## Następne kroki

- Utwórz zaproszenia dla innych osób: zobacz [dostęp i konta](../configure/access.md).
- Przenieś swoje dane: zobacz [subskrypcje](../use/subscriptions.md#zaimportuj-swoje-dane).
- Umieść instancję za HTTPS: zobacz [reverse proxy i HTTPS](../install/reverse-proxy.md), a potem
  [listę kontrolną instancji publicznej](../configure/public-instance.md).
- Skonfiguruj [kopie zapasowe](../operate/backups.md) i [monitorowanie](../operate/monitoring.md).
- Zleć konfigurację asystentowi AI dzięki [Agent Skills](../ai/skills.md).
