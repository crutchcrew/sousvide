---
title: Zmienne środowiskowe
description: Wszystkie zmienne odczytywane przez serwer, z wartościami domyślnymi i wskazówkami, kiedy je zmienić.
---

Ustaw zmienne środowiskowe dla procesu serwera, a potem go zrestartuj. Instalacje ze źródeł mogą
korzystać z `packages/app/.env`; kontenery potrzebują zmiennych w sekcji `environment` usługi Compose
albo w opcjach `--env` Dockera. Główny plik `.env` dla Compose dostarcza podstawienia dla
[compose.yaml](https://github.com/crutchcrew/sousvide/blob/main/compose.yaml); dodanie tam zmiennej nie przekazuje jej do kontenera,
chyba że usługa się do niej odwołuje.

Poniższe tabele obejmują wszystkie zmienne odczytywane przez
[`config.ts`](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/config.ts). Wartości domyślne dotyczą instalacji ze źródeł, chyba że
podano nadpisanie z obrazu. Puste wartości traktowane są jak nieustawione. Nieprawidłowa konfiguracja zatrzymuje
start w środowisku produkcyjnym; poza produkcją serwer zapisuje ostrzeżenie w logu i dla nieprawidłowych zmiennych wraca do wartości domyślnych.
Ścieżki są względne wobec katalogu roboczego procesu, chyba że są bezwzględne.

## Przechowywanie danych i środowisko uruchomieniowe

| Zmienna                      | Wartość domyślna                                                  | Przeznaczenie i kiedy zmienić                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_DATABASE_PATH`     | `sousvide.db`; obraz: `/data/sousvide.db`                         | Plik SQLite. Zmień, aby umieścić bazę danych na trwałym nośniku. Trzymaj obok niej jej pliki WAL i SHM.                                                                                                                                                                                                                                                                                        |
| `SOUSVIDE_MIGRATIONS_PATH`   | `src/db/migrations`; obraz: `/app/packages/app/src/db/migrations` | Katalog migracji. Zmieniaj tylko wtedy, gdy przenosisz dołączone pliki migracji.                                                                                                                                                                                                                                                                                                               |
| `SOUSVIDE_DATA_DIR`          | Katalog zawierający `SOUSVIDE_DATABASE_PATH` (domyślnie `.`)      | Dane aplikacji, w tym wygenerowany `auth-secret`. Zmień, aby przenieść te dane; najpierw utwórz katalog z prawem zapisu.                                                                                                                                                                                                                                                                       |
| `SOUSVIDE_BACKUP_DIR`        | `<database directory>/backups`                                    | Kopie bazy danych powstają mniej więcej co 24 godziny (z losowym odchyleniem ±10%), dopóki serwer działa; pierwsza powstaje minutę po starcie, jeśli nie ma jeszcze żadnej kopii albo najnowsza ma 24 godziny. Nie zawierają klucza podpisującego; `SOUSVIDE_DATA_DIR` archiwizuj osobno. Zmień, jeśli kopie mają trafiać na osobny nośnik; ustawienie jest niezależne od `SOUSVIDE_DATA_DIR`. |
| `SOUSVIDE_IMAGE_CACHE_DIR`   | `<SOUSVIDE_DATA_DIR>/image-cache`                                 | Miejsce na dysku, w którym buforowane są przetworzone miniatury, dzięki czemu każda jest pobierana i ponownie kodowana tylko raz. Przetrwa restarty; można go bezpiecznie usunąć. Zmień, aby umieścić bufor na osobnym nośniku; najpierw utwórz katalog z prawem zapisu.                                                                                                                       |
| `SOUSVIDE_IMAGE_CACHE_BYTES` | `536870912` (512 MiB)                                             | Limit rozmiaru tego bufora w bajtach, dodatnia liczba całkowita. Najpierw usuwane są najdawniej używane miniatury. Zwiększ przy dużych bibliotekach; zmniejsz na małych dyskach.                                                                                                                                                                                                               |
| `SOUSVIDE_HOST`              | Nieustawiona; obraz: `0.0.0.0`                                    | Adres, na którym serwer nasłuchuje. Obraz nasłuchuje na wszystkich interfejsach; przy uruchomieniu ze źródeł serwer nasłuchuje na `localhost`, chyba że ta zmienna jest ustawiona.                                                                                                                                                                                                             |
| `SOUSVIDE_PORT`              | Nieustawiona w konfiguracji; serwer i obraz: `7676`               | Port nasłuchu, liczba całkowita 1–65535. Zmień, jeśli potrzebujesz innego lokalnego portu; zaktualizuj też mapowania portów i health checki.                                                                                                                                                                                                                                                   |
| `NODE_ENV`                   | Nieustawiona; obraz: `production`                                 | `production` sprawia, że nieprawidłowa konfiguracja jest błędem krytycznym. Ustaw przy produkcyjnych uruchomieniach ze źródeł; steruje też dostępem do metryk.                                                                                                                                                                                                                                 |

Obraz wiąże się z `0.0.0.0`; ustaw `SOUSVIDE_HOST=127.0.0.1` dla serwera uruchomionego ze źródeł, który ma przyjmować
tylko połączenia lokalne.

## Dostęp i uwierzytelnianie

| Zmienna                         | Wartość domyślna | Przeznaczenie i kiedy zmienić                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOUSVIDE_ACCESS`               | `private`        | `private` wymaga zalogowania; `public` pozwala na anonimowe przeglądanie i odtwarzanie. Zmieniaj tylko wtedy, gdy naprawdę chcesz obsługiwać anonimowych użytkowników.                                                                                                                                                                                                   |
| `SOUSVIDE_REGISTRATION`         | `invite`         | `open`, `invite` albo `closed`. Określa, kto może zakładać konta po pierwszym administratorze.                                                                                                                                                                                                                                                                           |
| `SOUSVIDE_ENABLE_INVIDIOUS_API` | `off`            | Do włączenia (`on`/`off`): udostępnia zgodne z Invidious API `/api/v1/*` dla Yattee, FreeTube i Materialious. Wyłączone zwraca JSON 404. Podpisane trasy mediów działają w obu przypadkach. Zobacz [API zgodne z Invidious](#api-zgodne-z-invidious).                                                                                                                    |
| `SOUSVIDE_PUBLIC_DOCS`          | `false`          | `true` udostępnia `/docs`, `/llms.txt` i `/llms-full.txt` wszystkim, także niezalogowanym odwiedzającym na prywatnej instancji. W przeciwnym razie czytać je mogą tylko administratorzy.                                                                                                                                                                                 |
| `SOUSVIDE_AUTH_SECRETS`         | Pusta lista      | Sekrety podpisujące rozdzielone przecinkami, każdy co najmniej 32 znaki. Gdy zmienna nie jest ustawiona, serwer generuje i zapisuje `SOUSVIDE_DATA_DIR/auth-secret`. Ustaw, jeśli zarządzasz sekretami samodzielnie albo je rotujesz: pierwszy podpisuje, wszystkie weryfikują. Przy rotacji zachowaj dotychczasowy sekret, jeśli istniejące tokeny mają pozostać ważne. |

Zobacz [dostęp i konta](../configure/access.md), aby dowiedzieć się o zakładaniu pierwszego konta, zaproszeniach i poleceniach odzyskiwania, oraz [endpointy](endpoints.md#docs), aby sprawdzić, kto może czytać dokumentację. Trzymaj
sekrety podpisujące w tajemnicy; kopie bazy danych nie zawierają `SOUSVIDE_DATA_DIR/auth-secret`, więc archiwizuj zarówno
bazę danych, jak i cały katalog danych.

## Publiczny URL, proxy i HTTPS

| Zmienna                            | Wartość domyślna | Przeznaczenie i kiedy zmienić                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PUBLIC_ORIGIN`           | Nieustawiona     | Dokładny URL widziany przez przeglądarkę, ze schematem i niestandardowym portem. Wymagany za reverse proxy, bo to z nim porównywane są wysyłane formularze. Jest też originem bezwzględnych linków w `/llms.txt`, `/llms-full.txt` i stronach Markdown pod `/docs`, więc ustaw go zawsze, gdy instancja jest dostępna pod inną nazwą. Podaj origin bez ścieżki i bez końcowego ukośnika. |
| `SOUSVIDE_TRUST_PROXY`             | Pusta lista      | Adresy IP lub CIDR proxy rozdzielone przecinkami, IPv4 albo IPv6. Tylko wymienione łączące się węzły mogą dostarczać zaufane adresy `X-Forwarded-For` na potrzeby limitów. Ustaw adres swojego proxy; nie ufaj niepowiązanym klientom.                                                                                                                                                   |
| `SOUSVIDE_TLS_CERT_PATH`           | Nieustawiona     | Łańcuch certyfikatów PEM dla wbudowanego HTTPS. Ustaw razem z `SOUSVIDE_TLS_KEY_PATH` tylko wtedy, gdy TLS terminuje aplikacja. Oba pliki muszą być czytelne przy starcie; po odnowieniu zrestartuj serwer.                                                                                                                                                                              |
| `SOUSVIDE_TLS_KEY_PATH`            | Nieustawiona     | Klucz prywatny PEM dla wbudowanego HTTPS. Ustaw razem z `SOUSVIDE_TLS_CERT_PATH`.                                                                                                                                                                                                                                                                                                        |
| `SOUSVIDE_HTTP_REDIRECT_PORT`      | Nieustawiona     | Opcjonalny nasłuch zwykłego HTTP, który zwraca przekierowania 308 na `SOUSVIDE_PUBLIC_ORIGIN`. Wymaga wbudowanego TLS, publicznego originu `https:` i portu innego niż `SOUSVIDE_PORT`; zakres 1–65535.                                                                                                                                                                                  |
| `SOUSVIDE_HSTS`                    | `on`             | Wysyła Strict-Transport-Security przy HTTPS (wbudowany TLS albo publiczny origin HTTPS). Ustaw `off`, jeśli twoje proxy już go wysyła.                                                                                                                                                                                                                                                   |
| `SOUSVIDE_HSTS_MAX_AGE`            | `31536000`       | Czas życia HSTS w sekundach, domyślnie rok; wartość nieujemna. Zmień, aby określić, jak długo przeglądarki mają wymagać HTTPS.                                                                                                                                                                                                                                                           |
| `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS` | `false`          | Ustaw `true`, aby dodać `includeSubDomains`, ale tylko wtedy, gdy każda subdomena używa HTTPS.                                                                                                                                                                                                                                                                                           |

Pełne przykłady wdrożeń znajdziesz w [reverse proxy i HTTPS](../install/reverse-proxy.md).

## Ogłaszanie w sieci lokalnej (Bonjour)

| Zmienna                   | Domyślnie  | Przeznaczenie i kiedy zmienić                                                                                                                                                                   |
| ------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ENABLE_BONJOUR` | `off`      | Ogłasza instancję przez mDNS w IPv4. Ustaw `on` tylko z adresem HTTP(S) `SOUSVIDE_PUBLIC_ORIGIN` dostępnym z sieci lokalnej. Znormalizowany wpis TXT `origin=` musi zmieścić się w 255 bajtach. |
| `SOUSVIDE_BONJOUR_NAME`   | `sousvide` | Nazwa rozgłaszana w sieci lokalnej, od 1 do 63 bajtów UTF-8. Kropki i znaki sterujące są odrzucane także przy wyłączonym Bonjour.                                                               |

## Limity i monitorowanie

| Zmienna                         | Wartość domyślna       | Przeznaczenie i kiedy zmienić                                                                                                                                                                                                                                                                                              |
| ------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PROXY_DAILY_BYTES`    | `53687091200` (50 GiB) | Dodatnia liczba całkowita: liczba przekazanych bajtów wideo na użytkownika, a dla niezalogowanych na IP, na dobę UTC. Dopasuj do swojego budżetu przepustowości. Liczniki zerują się przy restarcie.                                                                                                                       |
| `SOUSVIDE_PASSWORD_CONCURRENCY` | `2`                    | Dodatnia liczba całkowita: ile operacji hashowania i sprawdzania haseł (logowanie, rejestracja, zmiana hasła) działa jednocześnie. Każda zajmuje około 64 MiB, więc fala logowań nie wyczerpie pamięci; kolejne próby czekają, a gdy czeka ich ponad 32, dostają 503 z `Retry-After`. Zwiększ na hostach z wolną pamięcią. |
| `SOUSVIDE_METRICS_TOKEN`        | Nieustawiona           | Co najmniej 32 znaki. Włącza dostęp do `/metrics` i szczegółowych sprawdzeń `/readyz` za pomocą tokena bearer. Wymagana dla metryk w produkcji; bez niej w produkcji zwracane jest 404, a poza produkcją dostęp jest możliwy tylko z loopbacka.                                                                            |
| `SOUSVIDE_CANARY_WEBHOOK_URL`   | Nieustawiona           | Opcjonalny URL. Gdy sprawdzenie canary zmieni status, cogodzinny canary wysyła na niego POST z raportem JSON (`check`, `reason`, `at`, `sample`).                                                                                                                                                                          |

Zobacz [limity częstotliwości i rozmiaru](../operate/limits.md), [monitorowanie](../operate/monitoring.md), [kopie zapasowe](../operate/backups.md) i [aktualizacje](../operate/upgrades.md).

## Wychodzące proxy dla YouTube

| Zmienna                             | Wartość domyślna | Przeznaczenie i kiedy zmienić                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_YOUTUBE_PROXY`            | Nieustawiona     | Bezwzględny URL `http://` serwera proxy HTTP obsługującego CONNECT, bez danych logowania, na przykład `http://proxy:3128`. Każde zapytanie do hostów Google i YouTube wychodzi przez niego. SponsorBlock, Return YouTube Dislike i pobieranie AiSList pozostają bezpośrednie. Nieustawiona oznacza połączenie bezpośrednie.                                                                               |
| `SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` | Nieustawiona     | Bezwzględny URL `http://` lub `https://` bez danych logowania, na który sousvide wysyła POST po nowy adres, gdy YouTube pokazuje sprawdzenie pod kątem botów albo odrzuca wyszukiwanie, gdy od 15 minut nikt nie otwierał ani nie odtwarzał filmu. Wymaga `SOUSVIDE_YOUTUBE_PROXY`. Co najmniej 60 sekund odstępu, najwyżej trzy w ciągu 30 minut. Ustaw ją tylko dla proxy, które potrafi zmienić adres. |

Większość instalacji nie potrzebuje żadnej z nich. Błąd w którejkolwiek zatrzymuje sousvide przy starcie, także poza produkcją: nie przechodzi on na połączenie bezpośrednie. Zobacz [działanie na adresie z chmury](../troubleshooting/connectivity.md#działanie-na-adresie-z-chmury), aby dowiedzieć się, co musi robić proxy i co robi rotacja.

## SponsorBlock

| Zmienna                     | Wartość domyślna           | Przeznaczenie i kiedy zmienić                                                                                                                                                                                                             |
| --------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_SPONSORBLOCK_URL` | `https://sponsor.ajay.app` | Bazowy URL serwera SponsorBlock, który dostarcza segmenty. Skieruj go na własny mirror albo ustaw pustą wartość, aby wyłączyć tę funkcję: instancja nie wysyła wtedy żadnych zapytań, a sekcja SponsorBlock znika z ustawień odtwarzacza. |

Segmenty wyszukuje serwer; przeglądarki nigdy nie łączą się ze SponsorBlock. Serwer opuszczają tylko pierwsze cztery
znaki szesnastkowe SHA-256 identyfikatora wideo, bez żadnych danych użytkownika, i nic nie jest odsyłane z powrotem.
Dane SponsorBlock są objęte licencją [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/),
o czym informują ustawienia odtwarzacza.

## Łapki w dół z YouTube

| Zmienna                                  | Wartość domyślna                                     | Przeznaczenie i kiedy zmienić                                                                                                                                                                                                                                      |
| ---------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOUSVIDE_YOUTUBE_DISLIKES_ENABLED`      | `true`                                               | `true` albo `false`. Ustaw `false`, aby wyłączyć liczniki łapek w dół: instancja nigdy wtedy nie łączy się ze źródłem tych danych, a ustawienie Show dislikes znika z ustawień konta.                                                                              |
| `SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE` | Nieustawiona (`https://returnyoutubedislikeapi.com`) | Bazowy URL serwera, który odpowiada na `/votes?videoId=` w formacie Return YouTube Dislike, na przykład uruchomionego przez ciebie proxy z buforowaniem. Gdy nie jest ustawiona, używane jest API Return YouTube Dislike. URL `http(s)` bez zapytania i fragmentu. |

Liczniki pobiera serwer; przeglądarki nigdy nie łączą się ze źródłem łapek w dół. Serwer opuszcza tylko identyfikator
wideo, bez żadnych danych użytkownika. Liczniki to szacunki z
[Return YouTube Dislike](https://returnyoutubedislike.com), a przycisk łapki w dół działa jako
ocena także bez nich.

## Filtr AiSList

| Zmienna                   | Wartość domyślna                                                                               | Przeznaczenie i kiedy zmienić                                                                                                                                                                                                                              |
| ------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ENABLE_AISLIST` | `on`                                                                                           | `on` albo `off`. Wyłączenie sprawia, że instancja nie pobiera listy i nie filtruje rekomendacji. Gdy jest włączony, każdy użytkownik może wyłączyć filtr dla siebie w Settings → Recommendations.                                                          |
| `SOUSVIDE_AISLIST_URL`    | `https://raw.githubusercontent.com/crutchcrew/sousvide/main/packages/aislist/data/aislist.csv` | URL listy kanałów, czyli pliku CSV z nagłówkiem `handle,channelId`. Skieruj go na własną kopię, jeśli chcesz samodzielnie kuratorować listę. Jeśli pobieranie się nie powiedzie, a instancja nie ma jeszcze listy, korzysta z kopii dołączonej do wydania. |

[AiSList](https://github.com/Override92/AiSList) to społecznościowa lista kanałów YouTube, o których
potwierdzono, że publikują treści generowane przez AI. Filtr usuwa te kanały wyłącznie z rekomendacji: ze strony
głównej, z podobnych filmów, z `GET /api/v1/popular` i `GET /api/v1/trending` oraz z części `related`
`GET /api/watch/:id` i `recommendedVideos` w `GET /api/v1/videos/:id`. Twoje subskrypcje,
wyniki wyszukiwania, strony kanałów i bezpośrednie linki do filmów nigdy nie są filtrowane. Zalogowani użytkownicy mogą
wyłączyć filtr dla siebie opcją **Hide AI-generated channels** w Settings → Recommendations; zapytania
bez zalogowanego użytkownika podlegają ustawieniu instancji.

Instancja pobiera listę mniej więcej raz dziennie. Lista w repozytorium jest odświeżana codziennie przez
pull request. Jest objęta licencją
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/): wyłącznie do użytku
niekomercyjnego, więc operatorzy usług komercyjnych ustawiają `SOUSVIDE_ENABLE_AISLIST=off`.

## API zgodne z Invidious

`SOUSVIDE_ENABLE_INVIDIOUS_API=on` udostępnia `/api/v1/*` oraz niepodpisany manifest DASH, którego oczekują klienty Invidious. Podpisane
trasy mediów (`/videoplayback`, `/vi`, `/ggpht`, `/sb`, podpisane manifesty) są udostępniane niezależnie od wartości tej flagi,
bo korzysta z nich natywne API. Endpointy
opisuje [dokumentacja API](api.md#api-zgodne-z-invidious); konfigurację klientów znajdziesz w
[podłączaniu aplikacji](../use/apps.md).

- **Przepustowość.** Wideo, HLS/DASH, napisy i obrazy są przekazywane przez tę instancję dla każdego
  klienta. Uwzględnij ten ruch w planach; tryb publiczny pozwala na anonimowe odtwarzanie w ramach istniejących budżetów proxy.
- **Logowanie.** Klienty mogą używać `/login`, uwierzytelniania Basic albo tokena API autoryzowanego pod
  `/authorize_token`. Zmiana hasła wylogowuje podłączone aplikacje.
- **Unieważnianie tokenów.** Tokenami zarządzasz i unieważniasz je w Settings → Security → Connected apps. Tokeny
  wygasają po 180 dniach bezczynności; żądanie zgody może ustawić bezwzględny termin wygaśnięcia przez `expire` (w sekundach od
  autoryzacji).
- **Ograniczenia trybu prywatnego.** Yattee musi używać uwierzytelniania Basic albo działać z publiczną
  instancją. Materialious wysyła dane logowania tylko przy `auth/*` i nie obsługuje Basic, więc jego endpointy do odczytu
  nie działają na prywatnych instancjach.
