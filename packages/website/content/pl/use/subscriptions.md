---
title: Subskrypcje i strona główna
sidebarLabel: Subskrypcje
description: Subskrybuj kanały, przeglądaj feed na stronie głównej i feed subskrypcji oraz importuj subskrypcje z innych aplikacji.
---

## Subskrybowanie

Użyj przycisku subskrypcji na stronie kanału, przy filmie lub w wynikach wyszukiwania. Subskrypcje
są wymienione na pasku bocznym i na stronie **Subscriptions**, która pokazuje liczbę kanałów. Do
subskrybowania potrzebujesz konta.

Po rejestracji krótki proces powitalny pozwala ustawić nazwę wyświetlaną i zdjęcie, zaimportować
subskrypcje, wybrać domyślne ustawienia odtwarzania oraz zdecydować, co ma polecać strona główna
i jaka historia ma być przechowywana. Każdy krok można pominąć, a **Skip setup** od razu kończy
proces. Jest pokazywany, dopóki go nie ukończysz lub nie pominiesz; nieukończony proces zaczyna się
od nowa przy następnym logowaniu, a wszystko można później zmienić w Settings.

## Strona główna

Strona główna łączy popularne filmy z twoich subskrypcji, których jeszcze nie obejrzałeś,
z rekomendacjami: filmami powiązanymi z tym, co oglądasz i lubisz, które mogą pochodzić z kanałów,
których nie subskrybujesz. Gdy nie ma nic nowego, strona o tym informuje i podaje linki do
wyszukiwania i twoich subskrypcji. Bez subskrypcji proponuje subskrybowanie lub import.

Kanały ze społecznościowej listy [AiSList](../reference/environment-variables.md#filtr-aislist)
z treściami generowanymi przez AI nie są polecane, chyba że wyłączysz **Hide AI-generated channels**
w [ustawieniach rekomendacji](settings.md#rekomendacje); jeśli zasubskrybujesz taki kanał, jego
filmy nadal pokazują się w twoich subskrypcjach.

Aby wykluczyć z feedu określony rodzaj filmów, użyj [ustawień rekomendacji](settings.md#rekomendacje).
Aby usunąć pojedynczy film lub kanał, użyj **Not interested** lub **Don't recommend channel** w menu
filmu.

## Feed subskrypcji

Strona **Subscriptions** pokazuje najnowsze filmy z twoich kanałów na dwóch kartach:

- **Latest videos**: najnowsze filmy.
- **Hidden**: najnowsze filmy z kanałów, które ukryłeś. Ukrycie kanału usuwa go z głównego feedu
  subskrypcji i z rekomendacji, a subskrypcja pozostaje. Zobacz
  [ukryte treści](library.md#ukryte-treści).

Zaznacz **Hide watched** obok kart, żeby pominąć obejrzane filmy (odtworzone w 80% lub więcej albo
dowolny film z historii, gdy pozycje nie są zapisywane). Wybór dotyczy obu kart oraz minionych
transmisji na stronie Live i jest zapisywany na twoim koncie.

Żeby śledzić jeden temat, wybierz **New group**, nazwij grupę i zaznacz jej kanały. Kanał może być w kilku
grupach. Linki nad kartami pokazują wtedy wszystkie kanały (**All**), kanały bez grupy (**Ungrouped**)
albo jedną grupę, na obu kartach. **Edit group** zmienia nazwę otwartej grupy, jej kanały albo ją usuwa.
Usunięcie grupy nie anuluje subskrypcji, a anulowanie subskrypcji usuwa kanał z jego grup. Grupy są
zapisywane na twoim koncie.

Strona **Live**, do której link jest na pasku bocznym, zawiera transmisje: **Live now** dla kanałów,
które właśnie nadają, z ich liczbą pokazaną obok linku na pasku bocznym, oraz **Past streams** dla
transmisji, które niedawno się zakończyły.

## Wyszukiwanie i kanały

Przeszukuj YouTube za pomocą pola wyszukiwania. Filtruj wyniki według filmów, kanałów, shortsów,
playlist lub transmisji na żywo. Strona kanału ma karty, które oferuje kanał (filmy, transmisje na
żywo, shortsy, playlisty, podcasty, wydania, programy, kursy i posty), wyszukiwanie w obrębie kanału
i sekcję z informacjami. Shortsy otwierają się w zwykłym odtwarzaczu; pionowego odtwarzacza shortsów
jeszcze nie ma.

## Zaimportuj swoje dane

Przejdź do **Settings → Data**, żeby zaimportować subskrypcje, playlisty i historię oglądania. Pliki
są przetwarzane na twoim serwerze i nigdy nie są wysyłane nigdzie indziej. Nie trzeba wybierać źródła:
upuść lub wybierz plik eksportu, a serwer rozpozna jego format po zawartości. Potem pokazuje, co
zawiera plik (kanały, playlisty i filmy, tylko te rodzaje, w których coś jest), nic nie jest
importowane, dopóki nie naciśniesz przycisku importu, a gdy plik zawiera kilka rodzajów danych,
wybierasz, które zaimportować. Plik, którego nie rozpoznaje żaden importer, jest zgłaszany komunikatem
„Data format is not recognized” i nic nie zostaje dodane. Eksporty, które możesz przenieść:

| Format         | Co wyeksportować                                                                                                                                                                                                                                                    | Co przenosi                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| sousvide       | W sousvide otwórz Settings → Data i wybierz **Download backup**. Prześlij plik `.json`. Zobacz [kopia zapasowa biblioteki](library.md#kopia-zapasowa-biblioteki).                                                                                                   | Cała biblioteka oprócz grup subskrypcji                                               |
| Google Takeout | W [Google Takeout](https://takeout.google.com) wybierz YouTube i YouTube Music, potem subskrypcje, playlisty i historię, z JSON jako formatem historii. Prześlij cały plik `.zip` albo `subscriptions.csv`, pliki playlist `… videos.csv` lub `watch-history.json`. | Subskrypcje, playlisty, historię oglądania                                            |
| TubeHaus       | Wybierz **TubeHaus backup** i prześlij plik `.json` w wersji 1. Kopia zachowuje daty i godziny oglądania oraz miejsca przerwania odtwarzania. Eksport do formatu Invidious pomija te dane.                                                                          | Subskrypcje, playlisty, historia, Watch later, oceny i ukryte kanały                  |
| Invidious      | Na swojej instancji Invidious otwórz Settings → Import/Export data → Export data as JSON. Prześlij plik `.json`.                                                                                                                                                    | Subskrypcje, playlisty, historię oglądania                                            |
| NewPipe        | W NewPipe otwórz Settings → Backup and restore → Export database albo wyeksportuj subskrypcje z karty Subscriptions. Prześlij plik `.zip` bazy danych lub `.json` z subskrypcjami.                                                                                  | Subskrypcje, playlisty, historię z pozycjami (baza danych) albo subskrypcje (`.json`) |
| FreeTube       | W FreeTube otwórz Settings → Data Settings i wyeksportuj subskrypcje, playlisty lub historię. Prześlij jeden wyeksportowany plik `.db`.                                                                                                                             | Jedno z: subskrypcje, playlisty lub historię                                          |
| OPML           | Wyeksportuj subskrypcje jako OPML z dowolnego czytnika kanałów, który to obsługuje. Prześlij plik `.opml` lub `.xml`.                                                                                                                                               | Tylko subskrypcje                                                                     |

Podczas importu feed pokazuje jego postęp. Limity rozmiaru przesyłanych plików i limit historii na
użytkownika są opisane w [limitach liczby żądań i rozmiaru](../operate/limits.md).

Jak przenieść bibliotekę z sousvide do innej aplikacji, opisuje [eksport do innej
aplikacji](library.md#eksport-do-innej-aplikacji).
