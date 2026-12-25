---
title: Abos und der Startseiten-Feed
sidebarLabel: Abos
description: Abonniere Kanäle, lies den Startseiten-Feed und den Abo-Feed und importiere Abos aus anderen Apps.
---

## Abonnieren

Nutze die Abo-Schaltfläche auf einer Kanalseite, bei einem Video oder in einem Suchergebnis. Abos
stehen in der Seitenleiste und auf der Seite **Subscriptions**, die die Zahl der Kanäle anzeigt. Zum
Abonnieren brauchst du ein Konto.

Nach der Registrierung kannst du in einer kurzen Willkommensstrecke einen Anzeigenamen und ein Bild
festlegen, Abos importieren, Standards für die Wiedergabe wählen und entscheiden, was der
Startseiten-Feed empfiehlt und welcher Verlauf gespeichert wird. Jeder Schritt lässt sich
überspringen, und **Skip setup** bricht sofort ab. Die Strecke wird angezeigt, bis du sie abschließt
oder überspringst; eine unvollendete Strecke beginnt bei deiner nächsten Anmeldung von vorn, und
alles lässt sich später in den Settings ändern.

## Startseiten-Feed

Die Startseite mischt beliebte Videos aus deinen Abos, die du noch nicht gesehen hast, mit
Empfehlungen: Videos, die zu dem passen, was du schaust und likst, und die auch von Kanälen kommen
können, die du nicht abonniert hast. Wenn es nichts Neues gibt, sagt die Seite das und verlinkt auf
die Suche und deine Abos. Ohne Abos schlägt sie vor, etwas zu abonnieren oder zu importieren.

Kanäle auf der Community-Liste [AiSList](../reference/environment-variables.md#aislist-filter) mit
KI-generierten Inhalten werden nicht empfohlen, es sei denn, du schaltest
**Hide AI-generated channels** in den [Empfehlungseinstellungen](settings.md#empfehlungen) aus; wenn du einen solchen
Kanal abonnierst, erscheinen seine Videos trotzdem in deinen Abos.

Um eine Art von Videos aus dem Feed herauszuhalten, nutze die
[Empfehlungseinstellungen](settings.md#empfehlungen). Um ein einzelnes Video oder einen Kanal zu
entfernen, nutze **Not interested** oder **Don't recommend channel** im Menü eines Videos.

## Abo-Feed

Die Seite **Subscriptions** listet die neuesten Uploads deiner Kanäle auf zwei Tabs:

- **Latest videos**: die neuesten Uploads.
- **Hidden**: neue Videos von Kanälen, die du ausgeblendet hast. Ein ausgeblendeter Kanal
  verschwindet aus dem Haupt-Abo-Feed und aus den Empfehlungen, und du bleibst Abonnent. Siehe
  [ausgeblendete Inhalte](library.md#ausgeblendete-inhalte).

Hak **Hide watched** neben den Tabs an, um Videos wegzulassen, die du gesehen hast (zu 80 % oder mehr
abgespielt, oder jedes Video in deinem Verlauf, wenn keine Positionen gespeichert werden). Die
Auswahl gilt für beide Tabs und für die vergangenen Streams auf der Live-Seite und wird in deinem
Konto gespeichert.

Um einem Thema zu folgen, wähle **New group**, benenne die Gruppe und hake ihre Kanäle an. Ein Kanal kann
in mehreren Gruppen sein. Die Links über den Tabs zeigen dann alle Kanäle (**All**), die ohne Gruppe
(**Ungrouped**) oder eine Gruppe, auf beiden Tabs. **Edit group** benennt die angezeigte Gruppe um,
ändert ihre Kanäle oder löscht sie. Das Löschen einer Gruppe beendet kein Abo, und wenn du ein Abo
beendest, verlässt der Kanal seine Gruppen. Gruppen werden in deinem Konto gespeichert.

Die Seite **Live**, die in der Seitenleiste verlinkt ist, enthält die Streams: **Live now** für die
Kanäle, die gerade streamen, deren Zahl neben dem Link in der Seitenleiste steht, und
**Past streams** für die, die vor Kurzem geendet haben.

## Suche und Kanäle

Durchsuche YouTube über das Suchfeld. Filtere die Ergebnisse nach Videos, Kanälen, Shorts, Playlists
oder Livestreams. Eine Kanalseite hat die Tabs, die der Kanal anbietet (Videos, Livestreams, Shorts,
Playlists, Podcasts, Releases, Sendungen, Kurse und Beiträge), eine Suche innerhalb des Kanals und
einen Info-Bereich. Shorts öffnen sich im normalen Player; einen vertikalen Shorts-Player gibt es
noch nicht.

## Deine Daten importieren

Geh zu **Settings → Data**, um Abos, Playlists und Wiedergabeverlauf zu importieren. Die Dateien
werden auf deinem Server verarbeitet und nie woandershin geschickt. Du musst keine Quelle auswählen:
Zieh die Exportdatei hinein oder wähle sie aus, und der Server erkennt ihr Format am Inhalt. Dann
zeigt er, was die Datei enthält (Kanäle, Playlists und Videos, nur die Arten, die tatsächlich etwas
enthalten), nichts wird importiert, bevor du die Import-Schaltfläche drückst, und wenn die Datei
mehrere Arten enthält, wählst du, welche importiert werden. Eine Datei, die kein Importer erkennt,
wird mit „Data format is not recognized“ gemeldet, und nichts wird hinzugefügt. Exporte, die du
mitbringen kannst:

| Format         | Was du exportierst                                                                                                                                                                                                                                                           | Was es mitbringt                                                        |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| sousvide       | Öffne in sousvide Settings → Data und wähle **Download backup**. Lade die `.json`-Datei hoch. Siehe [Deine Bibliothek sichern](library.md#deine-bibliothek-sichern).                                                                                                         | Alles in deiner Bibliothek außer Abo-Gruppen                            |
| Google Takeout | Wähle bei [Google Takeout](https://takeout.google.com) YouTube und YouTube Music, dann Abos, Playlists und Verlauf, mit JSON als Format für den Verlauf. Lade die ganze `.zip` hoch oder `subscriptions.csv`, die Playlist-Dateien `… videos.csv` oder `watch-history.json`. | Abos, Playlists, Wiedergabeverlauf                                      |
| TubeHaus       | Wähle **TubeHaus backup** und lade die `.json`-Datei der Version 1 hoch. Die Sicherung enthält auch Watch later, Bewertungen, Wiedergabezeitpunkte und Abspielpositionen, die im Invidious-Export fehlen.                                                                    | Abos, Playlists, Verlauf, ausgeblendete Kanäle                          |
| Invidious      | Öffne auf deiner Invidious-Instanz Settings → Import/Export data → Export data as JSON. Lade die `.json`-Datei hoch.                                                                                                                                                         | Abos, Playlists, Wiedergabeverlauf                                      |
| NewPipe        | Öffne in NewPipe Settings → Backup and restore → Export database, oder exportiere die Abos über den Tab Subscriptions. Lade die Datenbank-`.zip` oder die Abo-`.json` hoch.                                                                                                  | Abos, Playlists, Verlauf mit Positionen (Datenbank) oder Abos (`.json`) |
| FreeTube       | Öffne in FreeTube Settings → Data Settings und exportiere Abos, Playlists oder Verlauf. Lade eine exportierte `.db`-Datei hoch.                                                                                                                                              | Eines davon: Abos, Playlists oder Verlauf                               |
| OPML           | Exportiere die Abos als OPML aus einem beliebigen Feedreader, der das unterstützt. Lade die `.opml`- oder `.xml`-Datei hoch.                                                                                                                                                 | Nur Abos                                                                |

Während ein Import läuft, zeigt der Feed seinen Fortschritt. Größenlimits für Uploads und die
Obergrenze für den Verlauf pro Benutzer stehen unter [Rate- und Größenlimits](../operate/limits.md).

Wie du deine Bibliothek aus sousvide in eine andere App mitnimmst, steht unter [In eine andere App
exportieren](library.md#in-eine-andere-app-exportieren).
