---
title: Biblioteka
description: Historia oglądania, polubione filmy, Watch Later, playlisty i ukryte treści.
---

Pasek boczny zawiera linki do twojej biblioteki: **Playlists**, **Watch later** i **History**.
**Liked** jest na początku strony Playlists, obok Watch later. Wymagają konta.

## Historia

**History** wyświetla obejrzane filmy pogrupowane według dni. Pole wyszukiwania nad listą znajduje
filmy po tytule lub nazwie kanału. **Mark as watched** w menu filmu dodaje film, który obejrzałeś
gdzie indziej. Usuń pojedynczy film jego przyciskiem usuwania albo użyj **Clear all history**.
Odtwarzacz zapamiętuje twoją pozycję, więc film wznawia się tam, gdzie skończyłeś.
Aby przenieść historię z innej aplikacji, zobacz [zaimportuj swoje dane](subscriptions.md#zaimportuj-swoje-dane).
Instancja przechowuje najwyżej 50 000 wpisów historii na użytkownika, zachowując najnowsze; zobacz
[limity liczby żądań i rozmiaru](../operate/limits.md).

## Sesja prywatna

Aby obejrzeć coś bez zapisywania, otwórz menu konta i wybierz **Start private session**. Sesja
dotyczy tylko tej karty, także po przejściu na inną stronę i po odświeżeniu, dopóki nie otworzysz
**Private** (na wąskim ekranie ikona maski) w nagłówku i nie wybierzesz **End private session**.
Twoje ustawienia się nie zmieniają, a pozostałe karty nadal zapisują.

Podczas sesji oglądane filmy nie trafiają do historii, zapisane pozycje pozostają bez zmian, a nic,
co widzisz lub otwierasz na stronie głównej, nie wpływa na twoje rekomendacje. To, co trwało już w
chwili rozpoczęcia sesji, na przykład zapisywanie pozycji lub wczytywanie strony głównej, i tak
zostaje zapisane. Film oglądany w trakcie sesji pozostaje niezapisany także po jej zakończeniu,
dopóki nie otworzysz go ponownie. Link otwarty w nowej karcie nie jest prywatny i jest zapisywany
jak zwykle. Zduplikowana karta też może zacząć jako prywatna: sprawdź, czy w nagłówku jest
**Private**.

Jeśli przeglądarka blokuje pamięć karty, aplikacja nie wie, czy karta jest prywatna. W nagłówku
pojawia się wtedy **Not recording** (na wąskim ekranie znak zapytania) i w tej karcie nic nie jest
zapisywane, dopóki go nie otworzysz i nie wybierzesz **Record in this tab**. Zadziała to, gdy
przeglądarka zezwoli na pamięć.

Sesja prywatna nie zapewnia anonimowości. Nie obejmuje:

- Historii twojej przeglądarki.
- Dzienników serwera i stojącego przed nim proxy ani szczegółów filmów, które serwer przechowuje w pamięci
  podręcznej dla wszystkich.
- Żądań serwera do YouTube i innych usług.
- Tego, co robisz celowo: zapisywania, polubień, ukrywania i subskrybowania, **Mark as watched** oraz
  zmiany ustawień.

## Polubienia i Watch Later

Polub film przyciskiem polubienia pod odtwarzaczem. Polubione filmy są wymienione w **Liked**.
Zapisz film na później za pomocą **Save to Watch later** na stronie oglądania lub w menu filmu;
pojawi się w **Watch later**. Obie listy otwierają się na stronie playlisty, gdzie możesz usuwać
filmy.

## Playlisty

Zapisz film na playliście za pomocą **Save to playlist** na stronie oglądania lub w menu filmu. To
samo okno dialogowe tworzy nową playlistę. Na stronie **Playlists** każda playlista pokazuje liczbę
filmów, ustawienie prywatności i datę ostatniej aktualizacji.

Na stronie playlisty możesz:

- Odtworzyć ją (**Play**) lub odtworzyć losowo (**Shuffle**).
- Edytować jej nazwę i opis.
- Ustawić jej prywatność na **private**, **unlisted** lub **public**. Nowe playlisty są prywatne.
- Zmieniać kolejność filmów, przeciągając je albo używając strzałek w górę i w dół.
- Usuwać filmy albo usunąć playlistę.

Prywatna playlista pozostaje prywatna w każdym trybie dostępu. Publiczne i niepubliczne playlisty
są widoczne dla anonimowych widzów tylko wtedy, gdy instancja jest w publicznym trybie dostępu.

Możesz też skopiować playlistę z YouTube do swoich playlist za pomocą **Copy to my playlists**.
Miksy radiowe YouTube nie są obsługiwane.

## Ukryte treści

Ukryj film lub kanał z menu filmu. W **Settings → Hidden content** wymienione są ukryte kanały
i filmy, każdy z akcją przywracającą go.

- Ukryty kanał znika z twojego feedu subskrypcji i z rekomendacji. Subskrypcja pozostaje, a jego
  najnowsze filmy pojawiają się na karcie **Hidden** w
  [feedzie subskrypcji](subscriptions.md#feed-subskrypcji).
- Ukryty film znika z twoich feedów i list. Ukrycie filmu nie zmienia twoich rekomendacji.

**Not interested** i **Don't recommend channel** to osobna sprawa: wpływają tylko na rekomendacje.
Zobacz [ustawienia rekomendacji](settings.md#rekomendacje).

## Kopia zapasowa biblioteki

Otwórz **Settings → Data** i wybierz **Download backup**, aby pobrać jeden plik `.json` z całą
biblioteką: subskrypcjami, playlistami z ich prywatnością, opisem i kolejnością, listą Watch later,
filmami ocenionymi pozytywnie i negatywnie, historią oglądania z pozycją w każdym filmie oraz
ukrytymi kanałami i filmami. Plik zawiera też prywatne playlisty, więc nie udostępniaj go innym. Nie
ma w nim konta, ustawień, grup subskrypcji ani wyborów dotyczących rekomendacji (**Not interested**, **Don't recommend
channel**).

Na początku zaznaczone jest wszystko. Kopia zawiera tylko to, co zaznaczone, więc aby była pełna,
zostaw zaznaczone wszystkie pola.

Aby przywrócić bibliotekę, [zaimportuj plik](subscriptions.md#zaimportuj-swoje-dane) na tej samej
stronie, na tym lub innym serwerze. Import dodaje tylko to, czego brakuje: obecne oceny i nowsze
pozycje zostają, a brakujące filmy trafiają na górę twojej playlisty o tym samym tytule. Jeśli ta
playlista jest udostępniona szerzej niż ta w kopii, playlista z kopii zostanie dodana osobno, z
dopiskiem „(imported)” w tytule.

Plik z innej aplikacji nigdy nie dodaje filmów do playlisty, którą udostępniasz. Jeśli twoja
playlista o tym samym tytule jest publiczna lub niepubliczna (**unlisted**), filmy trafiają do
osobnej, prywatnej, z dopiskiem „(imported)” w tytule.

## Eksport do innej aplikacji

Aby przenieść bibliotekę do innej aplikacji, wybierz jej format w tej samej sekcji **Settings →
Data**, odznacz to, czego nie chcesz zabierać, i pobierz plik. Czego dany format nie pomieści, widać
tam wraz z powodem.

| Format          | Dla                                                                         | Co zachowuje                                                                                                                                                         |
| --------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| sousvide backup | sousvide, na tym lub innym serwerze                                         | Wszystko oprócz grup subskrypcji: subskrypcje, playlisty, filmy ocenione pozytywnie i negatywnie, Watch later, historię z czasami i pozycjami, ukryte kanały i filmy |
| Google Takeout  | Aplikacje, które importują Google Takeout, na przykład LibreTube i TubeHaus | Subskrypcje, playlisty z opisem i prywatnością, filmy ocenione pozytywnie, Watch later, historię z czasami, ale bez pozycji                                          |
| FreeTube        | FreeTube                                                                    | Subskrypcje, playlisty z opisem, filmy ocenione pozytywnie jako Favorites, Watch later, historię z czasami i pozycjami                                               |
| Invidious       | Invidious                                                                   | Subskrypcje, playlisty z opisem i prywatnością, filmy ocenione pozytywnie i Watch later jako prywatne playlisty, historię bez czasów i pozycji                       |
| TubeHaus        | TubeHaus                                                                    | Subskrypcje, playlisty, filmy ocenione pozytywnie i Watch later jako playlisty, historię bez czasów i pozycji                                                        |
| OPML            | Czytniki kanałów i każda aplikacja, która importuje OPML                    | Tylko subskrypcje                                                                                                                                                    |

Formaty dla NewPipe i Piped:

| Format                | Dla                     | Co zachowuje                                                                                                   |
| --------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| NewPipe               | NewPipe 0.27 lub nowszy | Subskrypcje, playlisty, filmy ocenione pozytywnie i Watch later jako playlisty, historię z czasami i pozycjami |
| NewPipe subscriptions | NewPipe                 | Tylko subskrypcje                                                                                              |
| Piped                 | Piped                   | Subskrypcje, playlisty, filmy ocenione pozytywnie i Watch later jako playlisty                                 |

Import pliku NewPipe zastępuje w NewPipe wszystkie subskrypcje, historię i playlisty, nawet te
rodzaje danych, których w pliku nie ma. W NewPipe otwórz **Settings → Backup and restore**, wybierz
**Export database**, aby zachować kopię, a potem **Import database**. Plik NewPipe subscriptions
niczego nie zastępuje: **Import subscriptions** w tym samym miejscu dodaje jego kanały do twoich.

Aby zachować to, co NewPipe już ma, najpierw połącz to ze swoją biblioteką:

1. W NewPipe otwórz **Settings → Backup and restore** i wybierz **Export database**.
2. [Zaimportuj ten plik ZIP](subscriptions.md#zaimportuj-swoje-dane) do sousvide, które doda go do
   Twojej biblioteki.
3. Wyeksportuj dane do NewPipe z zaznaczonymi wszystkimi rodzajami danych i zaimportuj ten plik w
   NewPipe.

Mimo to przepadają grupy kanałów, zapisane playlisty online, historia wyszukiwania, liczba obejrzeń
każdego filmu i wszystko z serwisów innych niż YouTube. Playlisty o nazwach „Watch later” i „Liked
videos” wracają z dopiskiem „(imported)”.

Plik dla Piped to ZIP, którego Piped nie otwiera, więc najpierw go rozpakuj. Potem zaimportuj
`subscriptions.json` na stronie Subscriptions w Piped, a `playlists.json` na stronie Playlists.
Puste playlisty są pomijane, a dwukrotny import `playlists.json` tworzy jego playlisty dwa razy.

W Invidious otwórz **Settings → Import/export data** i wybierz **Import Invidious JSON data**.
Domyślnie Invidious przyjmuje najwyżej 500 filmów na playlistę, więc eksport dzieli dłuższą na
części, na przykład „Mix” i „Mix (part 2)”; dla TubeHaus limit wynosi 5000. Jeśli Twój serwer
Invidious ma niższy limit, import zatrzymuje się na pierwszej playliście, która go przekracza.
Dwukrotny import tego samego pliku do Invidious tworzy jego playlisty dwa razy.

Pliki Google Takeout i FreeTube to archiwa ZIP. Najpierw je rozpakuj: większość aplikacji przyjmuje
pliki z archiwum pojedynczo. W FreeTube otwórz **Settings → Data** i wybierz `freetube-profiles.db`
w **Import Subscriptions**, `freetube-playlists.db` w **Import Playlists** i `freetube-history.db` w
**Import History**. Zaimportowany film zastępuje swój wpis w historii FreeTube, nawet nowszy, więc
najpierw zapisz kopię historii przez **Export History**.

Aby przenieść bibliotekę między serwerami sousvide, użyj kopii zapasowej sousvide. Plik Google
Takeout lub FreeTube zaimportowany z powrotem do sousvide traci pozycje oraz opisy i prywatność
playlist: Takeout nie ma pozycji, a reszty sousvide nie odczytuje. Odrzuca też Takeout z ponad 200
plikami playlist, licząc Watch later, filmy ocenione pozytywnie i `playlists.csv`.
