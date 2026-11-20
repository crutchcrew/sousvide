---
title: Łączenie aplikacji
description: Używaj aplikacji Invidious, takich jak Yattee, Clipious i FreeTube, ze swoją instancją przez opcjonalne API zgodne z Invidious.
---

sousvide nie ma jeszcze własnej aplikacji mobilnej ani telewizyjnej; planowane są natywne aplikacje
na iOS i tvOS. Do tego czasu z twojej instancji mogą korzystać aplikacje napisane dla
[Invidious](https://invidious.io): instancja potrafi odpowiadać przez API Invidious, którym te
aplikacje się posługują, a one strumieniują wideo przez twój serwer tak samo jak aplikacja webowa.

## Włącz API

API zgodne z Invidious jest domyślnie wyłączone. Administrator włącza je ustawieniem
`SOUSVIDE_ENABLE_INVIDIOUS_API=on` (zobacz
[konfigurację](../reference/environment-variables.md#api-zgodne-z-invidious)). Przy pliku Compose
z repozytorium dodaj je w sekcji `environment` usługi:

```yaml
services:
  sousvide:
    environment:
      SOUSVIDE_ENABLE_INVIDIOUS_API: 'on'
```

Następnie utwórz kontener na nowo, bo zwykły restart zachowuje stare środowisko, poczekaj, aż zgłosi
stan healthy, i sprawdź, czy API odpowiada:

```sh
docker compose up -d --wait && curl -fsS https://sousvide.example.com/api/v1/stats
```

Gdy API jest włączone, `curl` wypisze krótki dokument JSON z `"branch":"sousvide"`; gdy jest
wyłączone, zakończy się błędem 404. Przy `docker run` dodaj `-e SOUSVIDE_ENABLE_INVIDIOUS_API=on`
i w ten sam sposób utwórz kontener na nowo.

Zanim je włączysz, miej na uwadze:

- **Każdy bajt przechodzi przez twój serwer.** Wideo, napisy i miniatury są przekazywane dla każdej
  aplikacji, tak samo jak dla przeglądarek, więc zaplanuj przepustowość.
- **API podlega twojemu trybowi dostępu.** Na prywatnej instancji aplikacja musi zalogować się na
  konto sousvide. Na publicznej może przeglądać i odtwarzać bez logowania, w ramach zwykłych
  [limitów](../operate/limits.md).
- **Nie każdy film zagra w aplikacji.** Aplikacje potrzebują bezpośrednich formatów wideo, które
  opisuje API Invidious. Film, który YouTube udostępnia wyłącznie przez SABR (obsługiwany przez
  odtwarzacz webowy), w aplikacji kończy się błędem „No playable direct formats”; otwórz go wtedy
  w przeglądarce. Transmisje na żywo mogą zawieść w ten sam sposób; gdy API zwraca dla nich adres URL
  HLS, aplikacje obsługujące HLS je odtworzą.

## Skonfiguruj aplikację

Użyj adresu, który otwierasz w przeglądarce, na przykład `https://sousvide.example.com`.

| Aplikacja    | Gdzie                                                        | Uwagi                                                                                                                                                             |
| ------------ | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Yattee       | Locations, Add Location, Invidious, a potem URL instancji    | Na prywatnej instancji dodaj swoją nazwę użytkownika i hasło sousvide (uwierzytelnianie Basic).                                                                   |
| Clipious     | Settings, Servers, Add server, a potem URL instancji         | Na prywatnej instancji użyj uwierzytelniania Basic ze swoją nazwą użytkownika i hasłem sousvide; samo logowanie tokenem nie pozwala odczytać prywatnej instancji. |
| FreeTube     | Settings, General, API: Backend Invidious, a potem URL       | Działa z prywatnymi instancjami przez uwierzytelnianie Basic.                                                                                                     |
| Materialious | Instancja Invidious w jej środowisku lub ustawieniach        | Tylko instancje publiczne: dane logowania wysyła tylko przy odczycie danych twojego konta.                                                                        |
| LibRedirect  | YouTube service, Invidious, a potem URL jako custom instance | Przekierowuje linki YouTube na własne strony sousvide; działa z włączonym API i bez niego.                                                                        |

## Zarządzaj połączonymi aplikacjami

Gdy API jest włączone, **Settings → Security → Connected apps** wyświetla aplikacje, w których
zalogowałeś się tokenem, wraz z czasem ostatniego użycia każdej z nich. Unieważnij tam token, żeby
wylogować aplikację. Tokeny wygasają też po 180 dniach nieużywania, a zmiana hasła wylogowuje
wszystkie połączone aplikacje. Aplikacje korzystające z uwierzytelniania Basic wysyłają zamiast tego
twoje hasło z każdym żądaniem, więc nie pojawiają się na liście; zmiana hasła również je wylogowuje.

## Co działa

Aplikacje mogą wyszukiwać, otwierać kanały, playlisty, komentarze i trendy, odtwarzać filmy
i transmisje na żywo, a po zalogowaniu odczytywać i zmieniać twoje subskrypcje, playlisty i historię
oglądania. Kilka funkcji Invidious celowo nie jest obsługiwanych, na przykład synchronizacja
preferencji i eksport danych; [dokumentacja API](../reference/api.md#api-zgodne-z-invidious)
wymienia wszystkie endpointy i różnice względem Invidious.
