---
title: Dokumentacja sousvide
sidebarLabel: Wprowadzenie
description: Czym jest sousvide, co potrafi już dziś i od czego zacząć instalację, konfigurację i uruchamianie.
---

sousvide to samodzielnie hostowany, wieloużytkownikowy front-end do YouTube. Twój serwer pobiera
metadane z YouTube i przekazuje wideo do przeglądarki, więc przeglądarka nigdy nie łączy się z Google.
Konta, subskrypcje, historia oglądania i playlisty są przechowywane w jednym pliku SQLite, który
należy do ciebie.

## Co potrafi

- Konta z logowaniem, zaproszeniami i opcjonalnym anonimowym przeglądaniem.
- Feed na stronie głównej z popularnymi nieobejrzanymi filmami z twoich subskrypcji, wymieszanymi
  z rekomendacjami, oraz feed najnowszych filmów.
- Subskrypcje kanałów oraz import z Google Takeout, TubeHaus, Invidious, NewPipe, FreeTube i OPML.
- Wyszukiwanie w YouTube i strony kanałów z filmami, shortsami, transmisjami na żywo, playlistami
  i postami.
- Adaptacyjne odtwarzanie, transmisje na żywo z oknem DVR, rozdziały, napisy i transkrypcja,
  komentarze, SponsorBlock, AirPlay i obraz w obrazie tam, gdzie obsługuje je przeglądarka.
- Historia oglądania, polubienia, Watch Later, playlisty i kolejka odtwarzania.
- Udokumentowane API oraz opcjonalne API zgodne z Invidious, dzięki któremu mogą się połączyć
  [istniejące aplikacje](use/apps.md).
- Hosting w Dockerze, kopie zapasowe bazy danych, metryki Prometheus i health checki.

To wersja przed 1.0, nastawiona najpierw na web. Możliwe są zmiany niekompatybilne wstecz, a
[API](reference/api.md) jest udokumentowane, ale jeszcze nie wersjonowane. Interfejs aplikacji jest na razie
dostępny tylko po angielsku; przetłumaczona dokumentacja podaje nazwy przycisków i menu tak, jak widać je na ekranie.
Zobacz [porównanie z innymi front-endami](https://sousvide.crutchcrew.org/pl/compare/).

## Jak to działa

Przeglądarka rozmawia wyłącznie z twoim serwerem sousvide. Serwer pyta YouTube o informacje o filmach
i strumienie, a potem przekazuje segmenty wideo i miniatury do przeglądarki. Tokeny odtwarzania,
których wymaga YouTube, są generowane na serwerze. Ponieważ każde żądanie do Google wychodzi z twojego
serwera, liczy się jego adres IP: zobacz [łączność z YouTube](troubleshooting/connectivity.md).

## Od czego zacząć

- Jesteś tu pierwszy raz: [szybki start](getting-started/quick-start.md) uruchamia instancję
  z Docker Compose, a [wymagania](getting-started/requirements.md) opisują, co trzeba zaplanować.
- Instalacja: [Docker i Compose](install/docker.md), [ze źródeł](install/source.md) lub
  [za reverse proxy](install/reverse-proxy.md).
- Konfiguracja: [dostęp i konta](configure/access.md), lista kontrolna dla
  [instancji publicznej](configure/public-instance.md) oraz
  [zmienne środowiskowe](reference/environment-variables.md).
- Utrzymanie: [monitorowanie](operate/monitoring.md), [kopie zapasowe](operate/backups.md),
  [aktualizacje](operate/upgrades.md) i [limity](operate/limits.md).
- Używanie: [oglądanie](use/watching.md), [subskrypcje](use/subscriptions.md),
  [biblioteka](use/library.md), [ustawienia](use/settings.md) i [aplikacje](use/apps.md).
- Coś się zepsuło: rozwiązywanie problemów z [odtwarzaniem](troubleshooting/playback.md)
  i [łącznością z YouTube](troubleshooting/connectivity.md).
- Korzystasz z asystenta AI: [Agent Skills](ai/skills.md) i [llms.txt](ai/llms-txt.md).

## Licencja i kod źródłowy

sousvide jest udostępniany na licencji [AGPL-3.0](https://github.com/crutchcrew/sousvide/blob/main/LICENSE). Instancja musi oferować
odpowiadający jej kod źródłowy osobom, które korzystają z niej przez sieć. Link do kodu źródłowego
w stopce realizuje tę ofertę dla dystrybuowanej wersji. Jeśli modyfikujesz aplikację, udostępnij przez
ten link kod źródłowy wersji, którą uruchamiasz.
