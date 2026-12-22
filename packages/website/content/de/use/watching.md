---
title: Videos ansehen
description: Player-Steuerung, Qualität und Wiedergabegeschwindigkeit, Kapitel, Untertitel und Transkript, SponsorBlock, Kommentare, Warteschlange, Livestreams, AirPlay und Bild-in-Bild.
---

Öffne ein Video aus dem Startseiten-Feed, von einer Kanalseite, aus den Suchergebnissen oder aus
einer Playlist. Die Seite zeigt den Player, Titel und Aktionen des Videos, die Warteschlange, die
Beschreibung und die Kommentare.

## Player-Steuerung

Die Steuerleiste hat Wiedergabe und Pause, Lautstärke, die Zeitanzeige, die Zeitleiste und diese
Schaltflächen:

- **Autoplay** spielt ein ähnliches Video ab, wenn das Video endet und in der Warteschlange oder
  Playlist nichts mehr folgt. Es ist standardmäßig aus; das nächste Element in der Warteschlange oder
  Playlist wird so oder so abgespielt. Eine Karte mit einem Fünf-Sekunden-Countdown bietet das
  nächste Video an, mit **Play now** und **Cancel**.
- **Settings** öffnet das unten beschriebene Menü. Ein Badge auf dem Symbol zeigt die gerade
  laufende Qualität, wenn sie HD oder besser ist.
- **AirPlay** und **Picture-in-picture** erscheinen, wo der Browser sie unterstützt.
- **Fullscreen**, das sich auch mit einem Doppelklick auf das Video umschalten lässt.

Tastenkürzel funktionieren überall auf der Wiedergabeseite, außer während du in ein Feld tippst oder
ein Menü oder Dialog offen ist:

| Taste                                          | Aktion                                                                             |
| ---------------------------------------------- | ---------------------------------------------------------------------------------- |
| Leertaste oder K                               | Wiedergabe oder Pause                                                              |
| J und L                                        | 10 Sekunden zurück oder vor springen                                               |
| Links und rechts                               | Um den Sprung der Pfeiltasten zurück oder vor springen (standardmäßig 10 Sekunden) |
| 0 bis 9                                        | Zu 0 % bis 90 % des Videos springen                                                |
| Home und End (Pos1 und Ende)                   | Zum Anfang oder Ende springen, bei einem Stream zum Live-Punkt                     |
| Strg (Option unter macOS) mit links und rechts | Zum vorherigen oder nächsten Kapitel                                               |
| , und .                                        | Bei Pause ein Bild zurück oder vor                                                 |
| < und >                                        | Langsamer oder schneller                                                           |
| Hoch und runter                                | Lautstärke ändern                                                                  |
| M                                              | Ton aus oder an                                                                    |
| F                                              | Vollbild ein oder aus                                                              |
| C                                              | Untertitel ein oder aus                                                            |
| /                                              | Suche                                                                              |
| ?                                              | Liste der Tastenkürzel anzeigen, auch im Einstellungsmenü                          |

Die Option **Keyboard shortcuts** in den [Player-Einstellungen](settings.md#player) schaltet die
Buchstaben-, Ziffern- und Satzzeichentasten aus. Solange der Lautstärkeregler den Fokus hat, steuert
nur die Leertaste den Player.

Tippe oder klicke doppelt auf die linke oder rechte Seite des Videos, um um denselben Betrag zurück
oder vor zu springen. Tippe weiter in schneller Folge, um weiterzuspringen; das Video zeigt den
gesamten Sprung an, etwa +20 sec.
Die äußeren 35 % des Bildes auf jeder Seite springen, und ein einzelnes Tippen dort startet oder
pausiert die Wiedergabe trotzdem nach einer kurzen Wartezeit. Die Mitte startet oder pausiert mit
einem Klick und schaltet mit einem Doppelklick den Vollbildmodus um. Streams, in denen man nicht
springen kann, haben keine Seitenzonen.

Halte während der Wiedergabe auf dem Video gedrückt, um mit 2x-Geschwindigkeit abzuspielen, bis du
loslässt. An der Live-Kante eines Livestreams greift das nicht.
Den Sprungabstand änderst du in den [Player-Einstellungen](settings.md#player).

## Das Einstellungsmenü

- **Quality** ist ein Schieberegler über die verfügbaren Auflösungen, der mit Auto endet.
- **Playback speed** bietet 0.25x bis 2x in Schritten von 0.25.
- **Stream** wechselt zwischen den verfügbaren Protokollen (DASH, SABR oder HLS), wenn mehr als eines
  angeboten wird.
- **Captions** und **Audio language** erscheinen, wenn das Video sie hat.
- **Ambient light**, wenn verfügbar, und **Loop**, das bei Livestreams ausgeblendet ist.

Deine bevorzugte Qualität legst du in den [Player-Einstellungen](settings.md#player) fest. Auto
wählt die Qualität selbst. Für eine Mobilfunkverbindung gilt eine eigene Einstellung.

## Kapitel

Wenn das Video Kapitel hat, zeigt die Zeitleiste Markierungen, und ihr Tooltip zeigt den
Kapiteltitel. Die Kapitel stehen außerdem unter der Beschreibung. Sie stammen aus der Beschreibung
des Creators oder aus den automatischen Kapiteln von YouTube. Wenn du mit der Maus über die
Zeitleiste fährst, siehst du außerdem ein Vorschaubild dieses Moments, sofern das Video welche hat.

## Untertitel und Transkript

Wähle unter **Captions** im Einstellungsmenü eine Untertitelspur; automatisch erzeugte Spuren werden
ebenfalls aufgeführt. Untertitel werden unten über das Bild gelegt, höchstens zwei Zeilen auf einmal,
und rücken nach oben, solange die Steuerung eingeblendet ist. Livestreams haben keine Untertitel.

**Show transcript** im Menü mit weiteren Aktionen unter dem Player listet eine Untertitelspur als
Text mit Zeitstempeln auf. **Copy transcript** kopiert den Text, und ein Sprachmenü erscheint, wenn
das Video mehr als eine Spur hat. Der Server holt Untertitel und Transkript, sodass dein Browser
dafür nie Kontakt zu YouTube aufnimmt.

## SponsorBlock

SponsorBlock markiert Abschnitte, die Zuschauer gemeldet haben, etwa Sponsorenwerbung,
Eigenwerbung und Interaktionserinnerungen. Jede Kategorie hat in den Player-Einstellungen zwei
Checkboxen:

| Checkbox    | Verhalten                                                                                                                    |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Segment     | Die Kategorie wird auf der Zeitleiste eingezeichnet                                                                          |
| Skip button | Eine Schaltfläche erscheint, solange die Wiedergabe im Segment ist (bei Stummschalt-Segmenten eine Stummschalt-Schaltfläche) |

Sind beide aus, wird die Kategorie nicht genutzt. Nichts wird automatisch übersprungen oder
stummgeschaltet. Wenn ein Sponsor-Segment beginnt, erscheint eine Schaltfläche **Skip sponsor**;
wähle sie, drück die rechte Pfeiltaste oder L oder tippe doppelt auf die rechte Seite des Videos, um
über das Segment hinwegzuspringen. Ein Sprung, der in einem Segment landet, bietet dieselbe
Schaltfläche an. Highlights bieten nahe dem Anfang des Videos eine Schaltfläche **Jump to
highlight**, und Exclusive-Access-Kennzeichnungen zeigen ein Badge. Exclusive Access hat keine
Segment-Checkbox, weil es das ganze Video kennzeichnet.

Segmente erscheinen auf der Zeitleiste als eigene Kapitel, gelblich getönt, und wenn du mit der Maus
über eines fährst, wird seine Kategorie genannt. Ein Segment, das die Grenze eines Creator-Kapitels
überdeckt, ersetzt diese Kapitelgrenze. Schalte **Show segments only on hover** ein, damit sie
verborgen bleiben, bis du mit der Maus über die Zeitleiste fährst, sie per Tastatur fokussierst oder
sie ziehst. Auf einem Touchscreen sind die Segmente immer dann zu sehen, wenn auch die Steuerung des
Players eingeblendet ist.

Der Server fragt die Segmente ab, und dein Browser nimmt nie Kontakt zu SponsorBlock auf. Ein
Betreiber kann den Server mit
[`SOUSVIDE_SPONSORBLOCK_URL`](../reference/environment-variables.md#sponsorblock) auf einen anderen
SponsorBlock-Server zeigen lassen oder die Funktion abschalten. Ist sie aus, verschwindet der
SponsorBlock-Abschnitt aus den Player-Einstellungen. Die Kategorien wählst du in den
[Player-Einstellungen](settings.md#player).

## Kommentare

Die Kommentare zum Video stehen unter der Beschreibung. Sortiere sie nach **Top** oder **Newest**
und öffne die Antworten auf einen Kommentar direkt darunter; weitere laden beim Scrollen nach. In
einem schmalen Fenster beginnt der Abschnitt als Karte mit der Zahl der Kommentare und dem
Top-Kommentar; wähle sie aus, um die Liste zu öffnen. Kommentare sind zum Lesen da: Du kannst nicht
posten, antworten oder liken. Während eines Livestreams werden sie nicht angezeigt. Der Server holt
sie, und dein Browser nimmt nie Kontakt zu YouTube auf.

## Warteschlange und Playlists

Die Warteschlange steht neben dem Player. Sie zeigt die Playlist, aus der du das Video geöffnet hast,
mit **Shuffle** und **Loop playlist**, hinter den Videos, die du über **Add to queue** im Menü eines
Videos hinzugefügt hast. Hinzugefügte Videos bleiben für die Browser-Sitzung erhalten. Entferne ein
Element mit seiner Entfernen-Schaltfläche.

## Livestreams

Eine Schaltfläche **Live** zeigt, ob du an der Live-Kante bist; wähle sie, um dorthin zu springen.
Livestreams behalten ein DVR-Fenster von bis zu 12 Stunden, sodass du zurückspringen kannst.
24/7-Streams sind mit **Station** gekennzeichnet. Wenn die URLs eines Livestreams ablaufen, lädt der
Player den Stream selbst neu.

## AirPlay und Bild-in-Bild

AirPlay wird in Safari angeboten, wenn ein Video einen AirPlay-Stream hat. Wenn du einen Empfänger
wählst, übernimmt er die Wiedergabe, und wenn du AirPlay beendest, geht es an der aktuellen Position
weiter. Ein Cast dauert höchstens sechs Stunden; caste erneut, um weiterzuschauen. Videos, die nur
SABR oder DRM nutzen, haben keinen AirPlay-Stream. Bild-in-Bild nutzt die eigene Unterstützung des
Browsers.

## Aktionen für ein Video

Unter dem Player kannst du ein Video liken, es in Watch later oder einer Playlist speichern, es
teilen und seinen YouTube-Link kopieren. Das Menü mit weiteren Aktionen enthält außerdem
**Show transcript** und, wenn du angemeldet bist, **Not interested** und **Don't recommend channel**.
Siehe [Bibliothek](library.md) und [ausgeblendete Inhalte](library.md#ausgeblendete-inhalte).

### Dislike-Zahlen

Die Dislike-Schaltfläche zeigt eine Zahl. YouTube veröffentlicht keine Dislikes mehr, daher ist die
Zahl eine Schätzung von [Return YouTube Dislike](https://returnyoutubedislike.com). Der Server fragt
sie nur mit der Video-ID ab, mit nichts sonst, und dein Browser nimmt nie Kontakt zu diesem Dienst
auf. Schalte **Show dislikes** in den [Player-Einstellungen](settings.md#player) aus, um die Abfrage
zu stoppen und die Zahl auszublenden; die Schaltfläche speichert deine Bewertung trotzdem. Ein
Betreiber kann mit
[`SOUSVIDE_YOUTUBE_DISLIKES_ENABLED` und `SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE`](../reference/environment-variables.md#youtube-dislikes)
eine andere Quelle nutzen oder die Zahlen abschalten, und wenn die Zahlen abgeschaltet sind,
verschwindet die Einstellung.

## Ansehen ohne Anmeldung

Auf einer Instanz im öffentlichen Zugriffsmodus können Besucher ohne Konto schauen. Speichern, Liken
und Abonnieren erfordern eine Anmeldung. Siehe [Zugriffsmodi](../configure/access.md#zugangsmodi).
