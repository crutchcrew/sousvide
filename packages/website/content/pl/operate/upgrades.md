---
title: Aktualizacje
description: Zrób kopię zapasową, zaktualizuj obraz lub checkout i wycofaj zmiany, jeśli aktualizacja się nie powiedzie.
---

## Przed aktualizacją

Przeczytaj informacje o docelowym wydaniu na [stronie GitHub Releases](https://github.com/crutchcrew/sousvide/releases) i najpierw zrób spójną kopię zapasową danych, kluczy i konfiguracji.
Zapisz wersję, którą teraz uruchamiasz (zobacz niżej). Przed v1 wydanie może zmienić schemat w sposób
wymagający nowej bazy danych i ponownego importu z Takeout; nie zakładaj, że każde wydanie obsługuje
aktualizację w miejscu.

### Sprawdź uruchomioną wersję

- `GET /healthz` odpowiada `ok v<version>`.
- Link do kodu źródłowego w stopce strony ma treść „Release v<version> and source code”. Zalogowani użytkownicy znajdą go na dole paska bocznego.
- Aby sprawdzić tag obrazu, uruchom `docker compose images sousvide` lub `docker inspect --format '{{.Config.Image}}' sousvide`.

## Aktualizacja

W przypadku Compose zmień `SOUSVIDE_VERSION` w głównym pliku `.env` na tag wybranego wydania bez `v`,
a potem:

```sh
docker compose pull sousvide
docker compose up -d sousvide
docker compose logs --tail 100 sousvide
```

Migracje uruchamiają się przy starcie. Przy
`docker run` pobierz `ghcr.io/crutchcrew/sousvide:<version>`, zatrzymaj i usuń stary kontener, a potem
utwórz go ponownie z tym samym wolumenem i środowiskiem zgodnie z [przewodnikiem po Dockerze](../install/docker.md). Nie usuwaj
wolumenu danych. Przy instalacji ze źródeł przełącz się na wydanie, zainstaluj zależności przypiętą
wersją Bun, zbuduj ponownie i zrestartuj zgodnie z [przewodnikiem po instalacji ze źródeł](../install/source.md).

## Weryfikacja

1. Poczekaj, aż kontener zgłosi `healthy`: `docker compose ps sousvide` przy Compose albo
   `docker inspect --format '{{.State.Health.Status}}' sousvide` przy `docker run`.
2. Sprawdź, czy `curl --fail http://localhost:7676/healthz` pokazuje nową wersję, a `curl --fail http://localhost:7676/readyz` zwraca 200.
3. Przejrzyj logi startowe pod kątem błędów, a potem zaloguj się i otwórz swoje subskrypcje i historię.

## Wycofanie

Jeśli aktualizacja nie powiedzie się po zmianie bazy danych, przywróć kopię zapasową sprzed aktualizacji (zobacz [przywracanie](backups.md#przywracanie)) i przed uruchomieniem ustaw `SOUSVIDE_VERSION`
z powrotem na poprzedni tag. Uruchomienie starszego obrazu na zmigrowanej bazie danych nie jest niezawodnym sposobem wycofania.
