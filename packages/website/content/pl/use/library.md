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
ma w nim konta, ustawień ani wyborów dotyczących rekomendacji (**Not interested**, **Don't recommend
channel**).

Na początku zaznaczone jest wszystko. Kopia zawiera tylko to, co zaznaczone, więc aby była pełna,
zostaw zaznaczone wszystkie pola.

Aby przywrócić bibliotekę, [zaimportuj plik](subscriptions.md#zaimportuj-swoje-dane) na tej samej
stronie, na tym lub innym serwerze. Import dodaje tylko to, czego brakuje: obecne oceny i nowsze
pozycje zostają, a brakujące filmy trafiają na górę twojej playlisty o tym samym tytule. Jeśli ta
playlista jest udostępniona szerzej niż ta w kopii, playlista z kopii zostanie dodana osobno, z
dopiskiem „(imported)” w tytule.

## Eksport do innej aplikacji

Aby przenieść bibliotekę do innej aplikacji, wybierz jej format w tej samej sekcji **Settings →
Data**, odznacz to, czego nie chcesz zabierać, i pobierz plik. Czego dany format nie pomieści, widać
tam wraz z powodem.

| Format          | Dla                                                                                  | Co zachowuje                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| sousvide backup | sousvide, na tym lub innym serwerze                                                  | Wszystko: subskrypcje, playlisty, filmy ocenione pozytywnie i negatywnie, Watch later, historię z czasami i pozycjami, ukryte kanały i filmy   |
| Google Takeout  | Aplikacje, które importują Google Takeout, na przykład LibreTube, NewPipe i TubeHaus | Subskrypcje, playlisty z opisem i prywatnością, filmy ocenione pozytywnie, Watch later, historię z czasami, ale bez pozycji                    |
| FreeTube        | FreeTube                                                                             | Subskrypcje, playlisty z opisem, filmy ocenione pozytywnie jako Favorites, Watch later, historię z czasami i pozycjami                         |
| Invidious       | Invidious                                                                            | Subskrypcje, playlisty z opisem i prywatnością, filmy ocenione pozytywnie i Watch later jako prywatne playlisty, historię bez czasów i pozycji |
| TubeHaus        | TubeHaus                                                                             | Subskrypcje, playlisty, filmy ocenione pozytywnie i Watch later jako playlisty, historię bez czasów i pozycji                                  |
| OPML            | Czytniki kanałów i każda aplikacja, która importuje OPML                             | Tylko subskrypcje                                                                                                                              |

W Invidious otwórz **Settings → Import/export data** i wybierz **Import Invidious JSON data**.
Invidious przyjmuje najwyżej 500 filmów na playlistę, więc dłuższa trafia tam w częściach, na
przykład „Mix” i „Mix (part 2)”; dla TubeHaus limit wynosi 5000. Dwukrotny import tego samego pliku
do Invidious tworzy jego playlisty dwa razy.

Pliki Google Takeout i FreeTube to archiwa ZIP. Najpierw je rozpakuj: większość aplikacji przyjmuje
pliki z archiwum pojedynczo. W FreeTube otwórz **Settings → Data** i wybierz `freetube-profiles.db`
w **Import Subscriptions**, `freetube-playlists.db` w **Import Playlists** i `freetube-history.db` w
**Import History**. Zaimportowany film zastępuje swój wpis w historii FreeTube, nawet nowszy, więc
najpierw zapisz kopię historii przez **Export History**.

Aby przenieść bibliotekę między serwerami sousvide, użyj kopii zapasowej sousvide. Plik Google
Takeout lub FreeTube zaimportowany z powrotem do sousvide traci pozycje oraz opisy i prywatność
playlist: Takeout nie ma pozycji, a reszty sousvide nie odczytuje. Odrzuca też Takeout z ponad 200
plikami playlist, licząc Watch later, filmy ocenione pozytywnie i `playlists.csv`.
