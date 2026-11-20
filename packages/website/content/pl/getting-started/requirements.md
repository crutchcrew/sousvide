---
title: Wymagania
description: Wymagania dotyczące CPU, pamięci, dysku, architektury, środowiska uruchomieniowego i sieci dla instancji.
---

Małe gospodarstwo domowe potrzebuje 2 rdzeni CPU, 1 GB RAM i około 1 GB miejsca na dysku na
użytkownika. Uruchamiaj sousvide w Dockerze na hoście z Linuksem (`amd64` lub `arm64`), który ma
wychodzący ruch HTTPS po IPv4 do YouTube i jego hostów multimediów. Szczegóły i uzasadnienie poniżej.

- **CPU:** na małe gospodarstwo domowe zacznij od dwóch rdzeni CPU. Filmy są przekazywane bez
  transkodowania; importy, odświeżanie metadanych i przetwarzanie obrazów nadal zużywają CPU. To
  szacunek do planowania, a nie zmierzone minimum.
- **RAM:** przewidź 1 GB dla małej instancji oraz 2 GB lub więcej przy budowaniu ze źródeł albo
  dużych importach. Metadane są buforowane w pamięci, więc zużycie rośnie wraz z aktywnością. To
  szacunki na start; monitoruj obciążenie, zanim zwiększysz liczbę użytkowników.
- **Dysk:** na start przewidź 1 GB danych aplikacji na użytkownika, plus miejsce na obraz lub
  checkout kodu źródłowego i zależności. Zakładamy około 10 000 różnych filmów na użytkownika:
  mniej więcej 1 KB na każdy dla współdzielonych metadanych filmów/kanałów i indeksów, mniej więcej
  200 bajtów na pozycję playlisty oraz kolejne 50 MB na opisy, JSON stron oglądania, awatary i
  zdarzenia feedu. Daje to około 60–70 MB aktywnych danych. Po uwzględnieniu aktywnej bazy danych,
  WAL, do 11 przechowywanych dziennych/tygodniowych kopii zapasowych i pracy tymczasowej wychodzi
  w zaokrągleniu około 1 GB. Ten szacunek wynika ze
  [schematu bazy danych](https://github.com/crutchcrew/sousvide/tree/main/packages/app/src/server/db/schema) i
  [retencji kopii zapasowych](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/jobs/backup.ts), a nie z benchmarku. Współdzielone filmy
  zmniejszają sumę; długie opisy, duże importy i wiele subskrypcji ją zwiększają. Dolicz do
  512 MiB na instancję na pamięć podręczną miniatur w katalogu danych; jej rozmiar i położenie to
  ustawienia (`SOUSVIDE_IMAGE_CACHE_BYTES`, `SOUSVIDE_IMAGE_CACHE_DIR`, zobacz
  [konfigurację](../reference/environment-variables.md)).
- **Architektura:** workflow wydań publikuje obrazy Linuksa dla `amd64` i `arm64`. Użyj hosta
  Dockera, który może uruchamiać kontenery Linuksa na jednej z tych architektur. Buildy ze źródeł
  wymagają też platformy obsługiwanej przez Bun i natywne zależności projektu.
- **Środowisko uruchomieniowe:** kontenery zawierają Bun. Buildy ze źródeł używają **Bun 1.4.5**,
  przypiętego w [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json). Do sklonowania kodu źródłowego potrzebny jest Git. Instalacje
  w Dockerze wymagają Docker Engine, a dla Compose także wtyczki Docker Compose.
- **Sieć:** wymagane są działający DNS i wychodzący HTTPS (TCP 443) do YouTube i jego hostów
  multimediów. Zezwól na `youtube.com` i jego subdomeny, `*.googlevideo.com` (w tym
  `manifest.googlevideo.com`) oraz hosty obrazów, takie jak `i.ytimg.com`, `*.ggpht.com` i
  `yt3.googleusercontent.com`.
  Generowanie tokenów odtwarzania korzysta też z endpointów Google, takich jak `www.google.com` i
  `jnn-pa.googleapis.com`. Nazwy hostów multimediów się zmieniają; zezwolenie tylko na jedną
  zaobserwowaną nazwę hosta zepsuje inne filmy. Zapewnij przepustowość wystarczającą dla wszystkich
  równoczesnych strumieni: serwer odbiera każdy strumień z YouTube i wysyła go do widza.

Segmenty wideo i miniatury przekazywane przez proxy są streamowane, a nie zapisywane jako archiwum
wideo. Budżet dyskowy obejmuje metadane, dane użytkowników i kopie zapasowe; nie rośnie o rozmiar
każdego obejrzanego filmu. Zachowaj prywatność katalogu danych: zawiera on też wygenerowany klucz
podpisujący `auth-secret`.
