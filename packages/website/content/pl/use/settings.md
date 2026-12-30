---
title: Ustawienia
description: Ustawienia profilu, wyglądu, odtwarzacza, bezpieczeństwa, danych, rekomendacji i ukrytych treści.
---

Otwórz **Settings** z menu użytkownika w nagłówku. Ustawienia mają siedem kart. Wygląd i rekomendacje
zapisują się od razu po zmianie; pozostałe formularze mają przycisk zapisu.

## Profil

Ustaw nazwę wyświetlaną i opcjonalny adres e-mail. W profilu znajduje się też twój awatar:

- Prześlij zdjęcie (JPEG, PNG, WebP, GIF lub AVIF). Serwer koduje je ponownie do WebP, a przesyłane
  pliki są ograniczone do 2 MiB.
- Albo zaimportuj swój Gravatar. Jeśli rejestrujesz się z adresem e-mail, serwer raz szuka Gravatara.
  Bez zdjęcia wyświetlane są twoje inicjały.

## Wygląd

- **Theme**: system, light lub dark. System podąża za ustawieniem twojego urządzenia.

Wybór działa od razu i jest zapisywany na twoim koncie oraz w cookie, więc strony dla niezalogowanych
wyglądają tak samo.

## Odtwarzacz

- **Send playback diagnostics**: domyślnie wyłączone. Zobacz
  [problemy z odtwarzaniem](../troubleshooting/playback.md#wysyłanie-diagnostyki-odtwarzania).
- **Arrow key skip**: o ile przeskakują strzałki w lewo i w prawo oraz dwukrotne stuknięcie po
  dowolnej stronie filmu, od 5 do 60 sekund w krokach co 5.
  Domyślnie 10.
- **Keyboard shortcuts**: domyślnie włączone. Włącza lub wyłącza na stronie oglądania klawisze
  liter, cyfr i znaków interpunkcyjnych. Nie wpływa na spację, Esc, Home, End ani strzałki. Zobacz
  [sterowanie odtwarzaczem](watching.md#sterowanie-odtwarzaczem).
- **Preferred quality**: Auto, rozdzielczość od 144p do 2160p albo Max. Domyślnie Auto.
- **Preferred quality on cellular**: te same opcje, używane przy połączeniu komórkowym.
- **Minimum offered quality**: najniższa rozdzielczość od 144p do 2160p, jaką oferuje odtwarzacz.
  Domyślnie 144p.
- **Show dislikes**: domyślnie włączone. Pokazuje szacowaną liczbę łapek w dół z Return YouTube
  Dislike obok przycisku łapki w dół. Zobacz [liczbę łapek w dół](watching.md#liczba-łapek-w-dół).
- **SponsorBlock**: przełącznik używania segmentów, przełącznik **Show segments only on hover**
  (domyślnie wyłączony; na ekranie dotykowym segmenty są widoczne zawsze wtedy, gdy widać elementy
  sterowania odtwarzacza) oraz dwa pola wyboru na kategorię: **Segment** i **Skip button**. Domyślnie
  włączony jest tylko przycisk pomijania, dla sponsorów, przerw i wstępów, ekranów końcowych
  i napisów końcowych, fragmentów bez muzyki oraz ekskluzywnego dostępu. Nic nie jest pomijane
  automatycznie. Zobacz [SponsorBlock](watching.md#sponsorblock).

Wybierz **Save player settings**, żeby zachować zmiany.

## Bezpieczeństwo

Zmień hasło (co najmniej 8 znaków) albo usuń konto. Zmiana hasła wylogowuje twoje pozostałe
przeglądarki i wszystkie połączone aplikacje. Gdy instancja ma włączone API zgodne z Invidious,
**Connected apps** wyświetla aplikacje, w których zalogowałeś się tokenem; unieważnij jeden, żeby
wylogować daną aplikację (zobacz [łączenie aplikacji](apps.md)).

Usunięcie konta trwale
usuwa twoje subskrypcje, playlisty, filmy na playlistach, historię i polubienia. Ostatni
administrator nie może usunąć swojego konta; najpierw nadaj uprawnienia administratora innemu
użytkownikowi.

## Dane

Importuj subskrypcje, playlisty i historię oglądania z Google Takeout, TubeHaus, Invidious, NewPipe, FreeTube
lub pliku OPML. Zobacz [zaimportuj swoje dane](subscriptions.md#zaimportuj-swoje-dane).

**Download backup** zapisuje całą bibliotekę oprócz grup subskrypcji w jednym pliku, który można ponownie zaimportować.
Zobacz [kopia zapasowa biblioteki](library.md#kopia-zapasowa-biblioteki).

Ta sama sekcja tworzy też plik dla innej aplikacji. Zobacz [eksport do innej
aplikacji](library.md#eksport-do-innej-aplikacji).

## Rekomendacje

Wybierz, jakie rodzaje filmów mogą pojawiać się w twoich rekomendacjach: VOD (minione transmisje na
żywo), transmisje na żywo i stacje (transmisje 24/7). VOD i stacje są domyślnie włączone, a
transmisje na żywo wyłączone. Po wyłączeniu VOD znikają one także ze strony głównej dla twoich
subskrypcji; strona **Live** nadal pokazuje je w **Past streams**.

W sekcji **History** opcje **Watch History** i **Video watch progress** decydują, czy zapisywane są
oglądane filmy i twoja pozycja w nich. Obie są domyślnie włączone. Gdy **Watch History** jest
włączone, feed na stronie głównej zapisuje też, które filmy ci pokazał i które otworzyłeś, i na tej
podstawie dopasowuje rekomendacje; te wpisy są usuwane po 30 dniach. Wyłączenie historii zatrzymuje
oba zapisy, a to, co już jest, zostaje. Rekomendacje nadal się wyświetlają, a **Not interested** i
**Don't recommend channel** nadal działają, ale z tego, co pokazuje feed i co otwierasz, nic nowego
nie jest wyciągane. Wyczyszczenie historii na stronie History usuwa historię oglądania i wpisy feedu
na stronie głównej; liczby już dodane do anonimowych dziennych sum instancji zostają.

Gdy instancja korzysta z [AiSList](../reference/environment-variables.md#filtr-aislist), opcja **Hide
AI-generated channels** wyklucza z twoich rekomendacji kanały z tej społecznościowej listy treści
generowanych przez AI. Jest domyślnie włączona; wyłącz ją, żeby znów je widzieć. Pole wyboru nie
jest pokazywane, gdy instancja ma wyłączoną AiSList.

**Search suggestions** podpowiada wyszukiwania, gdy piszesz w polach wyszukiwania serwisu. Opcja
jest domyślnie włączona. Serwer wysyła wtedy niedokończone zapytanie do YouTube, a twoja
przeglądarka łączy się tylko z serwerem; ani wklejony link do YouTube, ani adres zaczynający się od
`http://` lub `https://` nie są wysyłane, ale każdy inny adres już tak. Wyłącz ją, żeby nic nie
było wysyłane, dopóki nie rozpoczniesz wyszukiwania. W publicznej instancji niezalogowani mają to
samo pole wyboru na dole każdej strony, a ich wybór zapisuje się w ich przeglądarce.

Ta karta wymienia też kanały i filmy, których sousvide ma ci nie polecać według twojej decyzji,
z akcją **Allow** przy każdym z nich.

## Ukryte treści

Ukryte kanały i filmy, z akcją przywracającą każdy z nich. Zobacz
[ukryte treści](library.md#ukryte-treści).
