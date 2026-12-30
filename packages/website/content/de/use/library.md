---
title: Bibliothek
description: Wiedergabeverlauf, gelikte Videos, Watch Later, Playlists und ausgeblendete Inhalte.
---

Die Seitenleiste verlinkt auf deine Bibliothek: **Playlists**, **Watch later** und **History**.
**Liked** steht auf der Playlists-Seite ganz vorn, neben Watch later. Dafür brauchst du ein Konto.

## Verlauf

**History** listet die Videos, die du gesehen hast, nach Tag gruppiert. Das Suchfeld über der Liste
findet Videos nach Titel oder Kanalname. **Mark as watched** im Menü eines Videos fügt ein Video
hinzu, das du woanders gesehen hast. Entferne ein einzelnes Video mit seiner Entfernen-Schaltfläche,
oder nutze **Clear all history**. Der Player merkt sich deine Position, sodass ein Video dort
weiterläuft, wo du aufgehört hast.
Wie du den Verlauf aus einer anderen App mitbringst, steht unter
[Deine Daten importieren](subscriptions.md#deine-daten-importieren). Eine Instanz behält höchstens 50.000
Verlaufseinträge pro Benutzer, und zwar die neuesten; siehe
[Rate- und Größenlimits](../operate/limits.md).

## Private Sitzung

Um etwas anzusehen, ohne dass es aufgezeichnet wird, öffne das Kontomenü und wähle **Start private
session**. Die Sitzung gilt nur für diesen Tab, auch beim Seitenwechsel und Neuladen, bis du in der
Kopfzeile **Private** (auf schmalen Bildschirmen ein Maskensymbol) öffnest und **End private
session** wählst. Deine Einstellungen ändern sich nicht, und deine anderen Tabs zeichnen weiter auf.

Während der Sitzung kommen angesehene Videos nicht in den Verlauf, gespeicherte Positionen bleiben,
wie sie waren, und nichts, was du auf der Startseite siehst oder öffnest, beeinflusst deine
Empfehlungen. Was beim Start der Sitzung schon lief, etwa das Speichern einer Position oder das
Laden der Startseite, wird trotzdem aufgezeichnet. Ein in der Sitzung angesehenes Video wird auch
nach ihrem Ende nicht aufgezeichnet, bis du es erneut öffnest. Ein Link, den du in einem neuen Tab
öffnest, ist nicht privat und wird wie üblich aufgezeichnet. Ein duplizierter Tab kann ebenfalls
privat starten: Achte auf **Private** in der Kopfzeile.

Blockiert der Browser den Speicher des Tabs, kann die App nicht erkennen, ob der Tab privat ist. Die
Kopfzeile zeigt dann **Not recording** (auf schmalen Bildschirmen ein Fragezeichen), und in diesem
Tab wird nichts aufgezeichnet, bis du es öffnest und **Record in this tab** wählst. Das funktioniert,
sobald der Browser den Speicher zulässt.

Eine private Sitzung macht dich nicht anonym. Sie umfasst nicht:

- Den Verlauf deines Browsers.
- Die Protokolle des Servers und eines vorgeschalteten Proxys sowie die Videodetails, die der Server für
  alle zwischenspeichert.
- Die Anfragen des Servers an YouTube und andere Dienste.
- Was du bewusst tust: speichern, liken, ausblenden oder abonnieren, **Mark as watched** und
  Einstellungen ändern.

## Likes und Watch Later

Like ein Video mit der Like-Schaltfläche unter dem Player. Gelikte Videos stehen unter **Liked**.
Speichere ein Video für später mit **Save to Watch later** auf der Videoseite oder im Menü eines
Videos; es steht dann unter **Watch later**. Beide öffnen sich auf einer Playlist-Seite, auf der du
Videos entfernen kannst.

## Playlists

Speichere ein Video mit **Save to playlist** auf der Videoseite oder im Menü eines Videos in einer
Playlist. Derselbe Dialog legt auch eine neue Playlist an. Unter **Playlists** zeigt jede Playlist
ihre Videoanzahl, ihre Sichtbarkeit und ihre letzte Aktualisierung.

Auf einer Playlist-Seite kannst du:

- Sie mit **Play** abspielen oder mit **Shuffle** gemischt abspielen.
- Ihren Namen und ihre Beschreibung bearbeiten.
- Ihre Sichtbarkeit auf **private**, **unlisted** oder **public** setzen. Neue Playlists sind privat.
- Videos per Drag-and-drop oder mit den Pfeiltasten hoch und runter umsortieren.
- Videos entfernen oder die Playlist löschen.

Eine private Playlist bleibt in jedem Zugriffsmodus privat. Öffentliche und nicht gelistete
Playlists sind für anonyme Zuschauer nur sichtbar, wenn die Instanz im öffentlichen Zugriffsmodus
läuft.

Du kannst eine YouTube-Playlist auch mit **Copy to my playlists** in deine eigenen Playlists
kopieren. YouTube-Radio-Mixe werden nicht unterstützt.

## Ausgeblendete Inhalte

Blende ein Video oder einen Kanal über das Menü eines Videos aus. Unter
**Settings → Hidden content** stehen ausgeblendete Kanäle und Videos, jeweils mit einer Aktion, um
sie zurückzuholen.

- Ein ausgeblendeter Kanal verschwindet aus deinem Abo-Feed und aus den Empfehlungen. Du bleibst
  Abonnent, und seine neuen Videos erscheinen auf dem Tab **Hidden** des
  [Abo-Feeds](subscriptions.md#abo-feed).
- Ein ausgeblendetes Video verschwindet aus deinen Feeds und Listen. Ein Video auszublenden ändert
  deine Empfehlungen nicht.

**Not interested** und **Don't recommend channel** sind etwas anderes: Sie wirken sich nur auf die
Empfehlungen aus. Siehe [Empfehlungseinstellungen](settings.md#empfehlungen).

## Deine Bibliothek sichern

Öffne **Settings → Data** und wähle **Download backup**. Du erhältst eine einzige `.json`-Datei mit
deiner ganzen Bibliothek: Abos, Playlists mit Sichtbarkeit, Beschreibung und Reihenfolge, Watch
later, positiv und negativ bewertete Videos, den Wiedergabeverlauf mit deiner Position in jedem
Video sowie ausgeblendete Kanäle und Videos. Private Playlists sind enthalten, halte die Datei also
unter Verschluss. Dein Konto, deine Einstellungen, deine Abo-Gruppen und deine Angaben zu Empfehlungen (**Not
interested**, **Don't recommend channel**) sind nicht enthalten.

Anfangs ist alles angehakt. Die Sicherung enthält nur, was angehakt ist, lass für eine vollständige
also alle Häkchen gesetzt.

Zum Wiederherstellen [importierst du die Datei](subscriptions.md#deine-daten-importieren) auf
derselben Seite, auf diesem oder einem anderen Server. Der Import ergänzt nur, was fehlt: Deine
jetzigen Bewertungen und neuere Positionen bleiben erhalten, und fehlende Videos kommen in deiner
Playlist mit demselben Titel nach oben. Ist diese Playlist für mehr Personen sichtbar als die in der
Sicherung, wird die gesicherte getrennt angelegt, mit „(imported)“ im Titel.

Eine Datei aus einer anderen App fügt einer Playlist, die du teilst, nie Videos hinzu. Ist deine
Playlist mit demselben Titel öffentlich oder nicht gelistet, kommen sie in eine eigene private
Playlist mit „(imported)“ im Titel.

## In eine andere App exportieren

Um deine Bibliothek in eine andere App mitzunehmen, wähle im selben Abschnitt unter **Settings →
Data** deren Format, entferne die Häkchen bei allem, was nicht mit soll, und lade die Datei
herunter. Was ein Format nicht aufnehmen kann, steht dort mit dem Grund.

| Format          | Für                                                                   | Was erhalten bleibt                                                                                                                                             |
| --------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| sousvide backup | sousvide, auf diesem oder einem anderen Server                        | Alles außer Abo-Gruppen: Abos, Playlists, positiv und negativ bewertete Videos, Watch later, Verlauf mit Zeiten und Positionen, ausgeblendete Kanäle und Videos |
| Google Takeout  | Apps, die ein Google Takeout importieren, etwa LibreTube und TubeHaus | Abos, Playlists mit Beschreibung und Sichtbarkeit, positiv bewertete Videos, Watch later, Verlauf mit Zeiten, aber ohne Positionen                              |
| FreeTube        | FreeTube                                                              | Abos, Playlists mit Beschreibung, positiv bewertete Videos als Favorites, Watch later, Verlauf mit Zeiten und Positionen                                        |
| Invidious       | Invidious                                                             | Abos, Playlists mit Beschreibung und Sichtbarkeit, positiv bewertete Videos und Watch later als private Playlists, Verlauf ohne Zeiten und Positionen           |
| TubeHaus        | TubeHaus                                                              | Abos, Playlists, positiv bewertete Videos und Watch later als Playlists, Verlauf ohne Zeiten und Positionen                                                     |
| OPML            | Feedreader und jede App, die OPML importiert                          | Nur Abos                                                                                                                                                        |

Die Formate für NewPipe und Piped:

| Format                | Für             | Was erhalten bleibt                                                                                        |
| --------------------- | --------------- | ---------------------------------------------------------------------------------------------------------- |
| NewPipe               | NewPipe ab 0.27 | Abos, Playlists, positiv bewertete Videos und Watch later als Playlists, Verlauf mit Zeiten und Positionen |
| NewPipe subscriptions | NewPipe         | Nur Abos                                                                                                   |
| Piped                 | Piped           | Abos, Playlists, positiv bewertete Videos und Watch later als Playlists                                    |

Der Import der NewPipe-Datei ersetzt alle Abos, den Verlauf und die Playlists in NewPipe, auch die
Arten von Daten, die du weggelassen hast. Öffne in NewPipe **Settings → Backup and restore**, wähle
**Export database**, um eine Kopie zu behalten, und dann **Import database**. Die Datei NewPipe
subscriptions ersetzt nichts: **Import subscriptions** an derselben Stelle fügt ihre Kanäle zu
deinen hinzu.

Um zu behalten, was NewPipe schon hat, führe es zuerst mit deiner Bibliothek zusammen:

1. Öffne in NewPipe **Settings → Backup and restore** und wähle **Export database**.
2. [Importiere diese ZIP-Datei](subscriptions.md#deine-daten-importieren) in sousvide. Sie wird zu
   deiner Bibliothek hinzugefügt.
3. Exportiere für NewPipe, wobei alle Arten von Daten ausgewählt sind, und importiere diese Datei in
   NewPipe.

Verloren gehen dabei trotzdem Kanalgruppen, gemerkte Online-Playlists, der Suchverlauf, wie oft du
ein Video angesehen hast, und alles von anderen Diensten als YouTube. Playlists mit dem Namen „Watch
later“ oder „Liked videos“ kommen mit dem Zusatz „(imported)“ zurück.

Die Piped-Datei ist ein ZIP, das Piped nicht öffnen kann, also entpacke es zuerst. Importiere dann
`subscriptions.json` in Piped auf der Seite Subscriptions und `playlists.json` auf der Seite
Playlists. Leere Playlists fehlen darin, und wer `playlists.json` zweimal importiert, bekommt die
Playlists doppelt.

Öffne in Invidious **Settings → Import/export data** und wähle **Import Invidious JSON data**.
Invidious nimmt standardmäßig höchstens 500 Videos pro Playlist an, deshalb teilt der Export eine
längere auf, etwa in „Mix“ und „Mix (part 2)“; bei TubeHaus liegt die Grenze bei 5.000. Hat dein
Invidious-Server eine niedrigere Grenze, bricht der Import bei der ersten Playlist ab, die sie
überschreitet. Wer dieselbe Datei zweimal in Invidious importiert, bekommt ihre Playlists doppelt.

Die Dateien für Google Takeout und FreeTube sind ZIP-Archive. Entpacke sie zuerst: Die meisten Apps
nehmen die enthaltenen Dateien einzeln an. Öffne in FreeTube **Settings → Data** und wähle
`freetube-profiles.db` für **Import Subscriptions**, `freetube-playlists.db` für **Import
Playlists** und `freetube-history.db` für **Import History**. Ein importiertes Video ersetzt seinen
Eintrag im Verlauf von FreeTube, auch einen neueren. Sichere den Verlauf deshalb vorher mit **Export
History**.

Um deine Bibliothek zwischen sousvide-Servern umzuziehen, nimm die sousvide-Sicherung. Wird eine
Google-Takeout- oder FreeTube-Datei wieder in sousvide importiert, gehen Positionen sowie
Beschreibung und Sichtbarkeit der Playlists verloren: Ein Takeout enthält keine Positionen, und den
Rest liest sousvide nicht. Außerdem lehnt es ein Takeout mit mehr als 200 Playlist-Dateien ab; Watch
later, positiv bewertete Videos und `playlists.csv` zählen mit.
