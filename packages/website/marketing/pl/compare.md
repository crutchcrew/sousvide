---
title: Porównanie z innymi front-endami YouTube
description: Czym sousvide różni się od Invidious, Piped, FreeTube, NewPipe, Grayjay i Materialious.
---

Ostatnia aktualizacja: 2026-11-21, dla kolumny sousvide i tekstu o sousvide. Wpisy dotyczące pozostałych projektów
sprawdzono ostatnio 2026-10-04. Opierają się na README i dokumentacji każdego projektu
pod adresami wymienionymi w sekcji Źródła. Wiersze, których nie udało się sprawdzić dla większości projektów, pominęliśmy;
szczegół, którego nie dało się zweryfikować, oznaczono jako _niezweryfikowane_.

## Zestawienie

|                              | sousvide                                                                                              | Invidious                                                                        | Piped                                                           | FreeTube                               | NewPipe                           | Grayjay                                                  | Materialious                                           |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------- | --------------------------------- | -------------------------------------------------------- | ------------------------------------------------------ |
| **Model**                    | Serwer self-hosted (web)                                                                              | Serwer self-hosted lub publiczne instancje (web)                                 | Serwer self-hosted lub publiczne instancje (web)                | Aplikacja desktopowa (Win/macOS/Linux) | Aplikacja mobilna (Android)       | Aplikacja desktopowa i mobilna (Win/macOS/Linux/Android) | Serwer self-hosted (web, Android, Android TV, desktop) |
| **Wielu użytkowników**       | Tak                                                                                                   | Tak                                                                              | Tak                                                             | Profile lokalne                        | Jeden użytkownik                  | Jeden użytkownik                                         | Opcjonalnie (synchronizacja z szyfrowaniem E2E)        |
| **Import**                   | Subskrypcje, playlisty i historia z Google Takeout, Invidious, NewPipe i FreeTube; subskrypcje z OPML | Import z YouTube, NewPipe, FreeTube                                              | Subskrypcje z Takeout, NewPipe, FreeTube i Invidious; playlisty | Import z YouTube, Invidious, NewPipe   | Import z kopii zapasowych NewPipe | _Niezweryfikowane_                                       | Import i eksport subskrypcji                           |
| **Subskrypcje**              | Tak                                                                                                   | Tak                                                                              | Tak                                                             | Tak (lokalnie)                         | Tak (lokalnie)                    | Tak (wiele platform)                                     | Tak                                                    |
| **Historia**                 | Tak (po stronie serwera)                                                                              | Tak                                                                              | W przeglądarce (domyślnie wyłączona)                            | Tak (lokalnie)                         | Tak (lokalnie)                    | Tak (lokalnie)                                           | Tak (synchronizowana)                                  |
| **Watch Later / polubienia** | Tak                                                                                                   | Playlisty                                                                        | Playlisty                                                       | Playlisty                              | Lokalne playlisty                 | Playlisty                                                | Playlisty                                              |
| **Strona główna**            | Popularne nieobejrzane filmy z subskrypcji, przemieszane z rekomendacjami                             | Feed subskrypcji, popularne/na czasie                                            | Feed subskrypcji, na czasie                                     | Feed subskrypcji, na czasie            | Feed subskrypcji, na czasie       | Feed z wielu źródeł                                      | Feed subskrypcji                                       |
| **Odtwarzacz**               | Shaka 5, adaptacyjne DASH/SABR, tokeny PO po stronie serwera                                          | HTML5; companion (youtube.js) do adresów strumieni                               | HTML5; backend (NewPipeExtractor)                               | Wbudowany ekstraktor lub API Invidious | Własny (oparty na ExoPlayer)      | Natywny (ExoPlayer na Androidzie)                        | HTML5 przez Invidious lub lokalny fallback             |
| **Klienty mobilne / TV**     | Web; klienty Invidious, takie jak Yattee i Clipious, przez opcjonalne API (planowane: iOS, tvOS)      | Web; Yattee (iOS/tvOS/macOS) i Materialious (Android TV) jako klienty zewnętrzne | Web (PWA); LibreTube (Android)                                  | Tylko desktop                          | Tylko Android                     | Android, desktop                                         | Web, Android, Android TV, desktop                      |
| **Publiczne API**            | Natywne API, udokumentowane; opcjonalne API zgodne z Invidious                                        | REST/JSON, udokumentowane                                                        | API JSON                                                        | Brak                                   | Biblioteka NewPipe Extractor      | System wtyczek (źródła w JavaScript)                     | Brak udokumentowanego                                  |
| **Licencja**                 | AGPL-3.0                                                                                              | AGPL-3.0                                                                         | AGPL-3.0                                                        | AGPL-3.0                               | GPL-3.0                           | Source First 1.1 (nie FOSS)                              | AGPL-3.0                                               |
| **Najnowsze wydanie**        | Przed 1.0                                                                                             | v2.20260804.1 (sie 2026)                                                         | Aktywne commity (wrz 2026)                                      | v0.25.3-beta (sie 2026)                | v0.29.1 (sie 2026)                | Build 391 (lip 2026)                                     | v1.18.8 (paź 2026)                                     |

## Najważniejsze różnice

W skrócie: nowoczesny interfejs, pełen zestaw funkcji i ustawienia, które każdy dopasowuje do
siebie. Odtwarzacz obsługuje jakość adaptacyjną, rozdziały, napisy, SponsorBlock i obraz w obrazie,
a każde konto ustawia własną preferowaną jakość, kategorie SponsorBlock, rekomendacje i ukryte
kanały.

### Rekomendacje porządkowane na twoim serwerze

Twoja strona główna pokazuje nieobejrzane jeszcze filmy z twoich subskrypcji, przemieszane z propozycjami
wybranymi spośród powiązanych filmów YouTube. Twój serwer porządkuje te propozycje według ostatnio
obejrzanych filmów, polubień i subskrypcji. Invidious
startuje od filmów popularnych lub na czasie, a Piped od filmów na czasie; oba oferują też zwykły,
chronologiczny feed subskrypcji. sousvide też go ma, na osobnej stronie.

### Jeden kontener, jeden plik

sousvide działa jako jeden kontener i przechowuje konta, subskrypcje, historię i playlisty w jednym pliku SQLite,
który łatwo zabezpieczysz kopią zapasową albo przeniesiesz. Produkcyjna instalacja Invidious to trzy kontenery: Invidious,
PostgreSQL i usługa invidious-companion, której potrzebuje do odtwarzania. Oficjalna konfiguracja Piped
uruchamia od pięciu do ośmiu kontenerów, w tym PostgreSQL, proxy i front-end, na trzech nazwach hostów.

### Prywatnie i na zaproszenie

Nowa instancja wymaga zalogowania. Pierwsze konto zostaje kontem administratora bez zaproszenia; następnie konta powstają z zaproszeń, które tworzysz. Później możesz udostępnić instancję
publicznie lub otworzyć rejestrację. Invidious i Piped pozwalają wyłączyć rejestrację, ale nie mają trybu prywatnego ani trybu
tylko na zaproszenie.

### Biblioteka i lista zablokowanych

sousvide ma historię oglądania z wyszukiwaniem, polubienia, Watch Later i kolejkę odtwarzania, a do tego
pozwala ukryć kanały i filmy, których nigdy nie chcesz oglądać. Invidious przechowuje historię na serwerze,
ale nie pozwala jej przeszukiwać; Piped trzyma ją w przeglądarce i domyślnie ma ją wyłączoną. Żaden z nich
nie ma polubień, Watch Later ani listy zablokowanych kanałów.

### Kompromisy

- **sousvide jest przed wersją 1.0**: spodziewaj się zmian łamiących zgodność i braku stabilnego API przed 1.0.
- **Brak własnej aplikacji mobilnej**: sousvide stawia przede wszystkim na web. Natywne klienty na iOS i tvOS są planowane,
  ale jeszcze niedostępne. Użytkowników mobilnych i TV obsługują dziś NewPipe, Grayjay i Yattee (natywny klient na platformy Apple).
  Dopóki sousvide nie ma własnej aplikacji, instancja z włączonym API zgodnym z Invidious
  współpracuje z aplikacjami napisanymi dla Invidious, takimi jak Yattee i Clipious.
- **Brak instancji prowadzonej przez projekt**: sousvide działa wyłącznie w modelu self-hosted. Invidious i Piped oferują dziesiątki publicznych
  instancji.
- **Ekosystem**: Invidious ma dojrzałe API używane przez aplikacje zewnętrzne (Yattee, Materialious,
  LibRedirect). Natywne API sousvide, z którego korzysta jego aplikacja webowa, jest
  [udokumentowane](/pl/docs/reference/api), ale jeszcze niewersjonowane,
  i może się zmienić przed 1.0. Jego API zgodne z Invidious trzeba włączyć
  (`SOUSVIDE_ENABLE_INVIDIOUS_API=on`) i obejmuje ono endpointy, z których korzystają te aplikacje, a nie całe Invidious: Yattee,
  Clipious i FreeTube mogą korzystać z instancji (Materialious również, jeśli jest publiczna). LibRedirect może
  przekierowywać linki YouTube do instancji z tym API lub bez niego.

### Czego nie ma w tabeli

Tabela nie ma wierszy dla funkcji, których nie sprawdziliśmy w pozostałych projektach. Na stronie oglądania
sousvide ma też rozdziały, napisy i transkrypcję, komentarze do czytania, segmenty SponsorBlock z
przyciskiem pomijania oraz szacowaną liczbę łapek w dół z Return YouTube Dislike; zobacz
[oglądanie filmów](/pl/docs/use/watching). Transmisje na żywo można przewijać do 12 godzin wstecz, a shorty
mają własną kartę na kanale i filtr wyszukiwania.

### Yattee i Materialious

**Yattee** to natywny odtwarzacz na iOS/tvOS/macOS. Nie ma własnej kolumny; wspominamy o nim, bo wypełnia luki na platformach Apple,
których ani Invidious, ani Piped nie pokrywają samodzielnie. Ten opis dotyczy
aktualnej bety Yattee 2 (2.0.0-beta.270, sie 2026, przez TestFlight), a nie ostatniego stabilnego
wydania (v1.5.1, sty 2024). Yattee 2 nadal współpracuje z instancjami Invidious i Piped (informacje o wydaniach bety
wymieniają poprawki wyszukiwania i napisów w Invidious oraz strumieni w Piped) i dodaje Yattee Server,
backend self-hosted zbudowany na yt-dlp, który obsługuje ponad 1000 serwisów.

**Materialious** to front-end dla Invidious w stylu Material Design, z własnym opcjonalnym systemem kont,
obsługą Android TV i aktywnie wydawanymi wersjami (v1.18.8, paź 2026). Uwzględniliśmy go, bo dodaje natywne
aplikacje na kilku platformach i synchronizację z szyfrowaniem E2E na bazie backendu Invidious.

## Dlaczego zbudowaliśmy sousvide

Front-endów YouTube jest mnóstwo i korzystaliśmy z większości z nich. Zbudowaliśmy kolejny, ponieważ:

1. **Żaden nie ma zestawu funkcji, którego chcieliśmy.** Chcieliśmy jednego serwera self-hosted, z którego korzysta całe
   gospodarstwo domowe, z osobistymi kontami, zaimportowaną historią YouTube, stroną główną, która jest czymś więcej
   niż chronologiczną listą, i odtwarzaniem, przy którym przeglądarka nigdy nie łączy się z Google. Każda z poniższych opcji
   pokrywa część tych potrzeb; żadna nie pokrywa wszystkich.
2. **Nawet najnowsze opcje sprawiają wrażenie przestarzałych.** Ich interfejsy, odtwarzanie i wdrażanie nie nadążają za tym,
   na co pozwalają obecne standardy webowe i dzisiejszy YouTube. sousvide używa adaptacyjnego DASH i SABR z
   DVR dla transmisji na żywo, obsługuje tokeny PO na serwerze, renderuje swoje strony na serwerze i jest dostarczany jako jeden
   kontener z jednym plikiem SQLite.
3. **Budowanie dobrego oprogramowania potaniało.** Nowoczesne narzędzia programistyczne pozwalają jednemu doświadczonemu
   inżynierowi zbudować kompletny, dobrze przetestowany produkt i zachować jego wyrazisty charakter: jeden jasny kierunek zamiast wszystkich opcji dla wszystkich.
4. **Używamy go codziennie.** sousvide działa na naszym własnym serwerze. To, co nas irytuje, zostaje naprawione, a funkcje
   zasługują na swoje miejsce tym, że są używane.
5. **Nie trzeba uruchamiać niczego więcej.** Jeden proces i jeden plik bazy danych, bez zewnętrznej
   bazy danych, bufora czy kolejki działających obok.

sousvide jest młody: przed wersją 1.0 i jeszcze bez aplikacji mobilnej.

## Źródła

Wszystkie sprawdzone 2026-10-04, z wyjątkiem informacji o wdrażaniu, feedzie, imporcie, historii i
dostępie w Invidious i Piped, które sprawdzono w ich kodzie źródłowym 2026-11-21. Informacje o
sousvide pochodzą z jego własnego kodu i
[dokumentacji API](/pl/docs/reference/api), według stanu na 2026-11-21.

- [README Invidious](https://github.com/iv-org/invidious)
- [Dokumentacja API Invidious](https://docs.invidious.io/api/)
- [README invidious-companion](https://github.com/iv-org/invidious-companion)
- [README Piped](https://github.com/TeamPiped/Piped)
- [Instalacja Invidious](https://github.com/iv-org/documentation/blob/master/docs/installation.md)
- [Konfiguracja Invidious](https://github.com/iv-org/invidious/blob/master/config/config.example.yml)
- [Szablony Docker Piped](https://github.com/TeamPiped/Piped-Docker/tree/main/template)
- [Self-hosting Piped](https://docs.piped.video/docs/self-hosting/)
- [README FreeTube](https://github.com/FreeTubeApp/FreeTube)
- [README NewPipe](https://github.com/TeamNewPipe/NewPipe)
- [README Grayjay Android](https://github.com/futo-org/grayjay-android) (mirror tylko do odczytu)
- [Grayjay Desktop](https://github.com/futo-org/Grayjay.Desktop) (mirror tylko do odczytu)
- [Licencja Grayjay](https://github.com/futo-org/grayjay-android/blob/master/LICENSE.md) (Source First License 1.1)
- [README Materialious](https://github.com/Materialious/Materialious)
- [README Yattee](https://github.com/yattee/yattee)
- [Wydania Yattee](https://github.com/yattee/yattee/releases) (2.0.0-beta.270, 2026-08-23)
- [Yattee Server](https://github.com/yattee/yattee-server)
