---
title: Vergleich mit anderen YouTube-Frontends
description: Wie sich sousvide von Invidious, Piped, FreeTube, NewPipe, Grayjay und Materialious unterscheidet.
---

Zuletzt aktualisiert: 2026-11-21, für die Spalte zu sousvide und den Text über sousvide. Die Einträge der
anderen Projekte wurden zuletzt am 2026-10-04 geprüft. Sie beruhen auf dem jeweils eigenen README und der
Dokumentation jedes Projekts unter den URLs, die unter „Quellen“ aufgeführt sind. Zeilen, die wir für die
meisten Projekte nicht prüfen konnten, fehlen; ein Detail, das sich nicht verifizieren ließ, ist als
_nicht verifiziert_ markiert.

## Im direkten Vergleich

|                         | sousvide                                                                                       | Invidious                                                                            | Piped                                                        | FreeTube                                 | NewPipe                      | Grayjay                                           | Materialious                                                 |
| ----------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------ | ---------------------------------------- | ---------------------------- | ------------------------------------------------- | ------------------------------------------------------------ |
| **Modell**              | Selbst gehosteter Server (Web)                                                                 | Selbst gehosteter Server oder öffentliche Instanzen (Web)                            | Selbst gehosteter Server oder öffentliche Instanzen (Web)    | Desktop-App (Win/macOS/Linux)            | Mobile App (Android)         | Desktop- und Mobile-App (Win/macOS/Linux/Android) | Selbst gehosteter Server (Web, Android, Android TV, Desktop) |
| **Mehrbenutzer**        | Ja                                                                                             | Ja                                                                                   | Ja                                                           | Lokale Profile                           | Einzelnutzer                 | Einzelnutzer                                      | Optional (Ende-zu-Ende-verschlüsselte Synchronisierung)      |
| **Import**              | Abos, Playlists und Verlauf aus Google Takeout, Invidious, NewPipe und FreeTube; Abos aus OPML | Import aus YouTube, NewPipe, FreeTube                                                | Abos aus Takeout, NewPipe, FreeTube und Invidious; Playlists | Import aus YouTube, Invidious, NewPipe   | Import aus NewPipe-Backups   | _Nicht verifiziert_                               | Import/Export von Abos                                       |
| **Abos**                | Ja                                                                                             | Ja                                                                                   | Ja                                                           | Ja (lokal)                               | Ja (lokal)                   | Ja (plattformübergreifend)                        | Ja                                                           |
| **Verlauf**             | Ja (serverseitig)                                                                              | Ja                                                                                   | Im Browser (standardmäßig aus)                               | Ja (lokal)                               | Ja (lokal)                   | Ja (lokal)                                        | Ja (synchronisiert)                                          |
| **Watch Later / Likes** | Ja                                                                                             | Playlists                                                                            | Playlists                                                    | Playlists                                | Lokale Playlists             | Playlists                                         | Playlists                                                    |
| **Startseiten-Feed**    | Beliebte ungesehene Videos aus Abos, gemischt mit Empfehlungen                                 | Abo-Feed, beliebt/Trends                                                             | Abo-Feed, Trends                                             | Abo-Feed, Trends                         | Abo-Feed, Trends             | Feed aus mehreren Quellen                         | Abo-Feed                                                     |
| **Player**              | Shaka 5, adaptives DASH/SABR, serverseitige PO-Tokens                                          | HTML5; Companion (youtube.js) für Stream-URLs                                        | HTML5; Backend (NewPipeExtractor)                            | Eingebauter Extractor oder Invidious-API | Eigener (ExoPlayer-basiert)  | Nativ (ExoPlayer auf Android)                     | HTML5 über Invidious oder lokaler Fallback                   |
| **Mobile / TV-Clients** | Web; Invidious-Clients wie Yattee und Clipious über die optionale API (geplant: iOS, tvOS)     | Web; Yattee (iOS/tvOS/macOS) und Materialious (Android TV) als Drittanbieter-Clients | Web (PWA); LibreTube (Android)                               | Nur Desktop                              | Nur Android                  | Android, Desktop                                  | Web, Android, Android TV, Desktop                            |
| **Öffentliche API**     | Native API, dokumentiert; optionale Invidious-kompatible API                                   | REST/JSON, dokumentiert                                                              | JSON-API                                                     | Keine                                    | NewPipe-Extractor-Bibliothek | Pluginsystem (JavaScript-Quellen)                 | Keine dokumentiert                                           |
| **Lizenz**              | AGPL-3.0                                                                                       | AGPL-3.0                                                                             | AGPL-3.0                                                     | AGPL-3.0                                 | GPL-3.0                      | Source First 1.1 (keine FOSS-Lizenz)              | AGPL-3.0                                                     |
| **Neuestes Release**    | Vor 1.0                                                                                        | v2.20260804.1 (Aug. 2026)                                                            | Aktive Commits (Sep. 2026)                                   | v0.25.3-beta (Aug. 2026)                 | v0.29.1 (Aug. 2026)          | Build 391 (Jul. 2026)                             | v1.18.8 (Okt. 2026)                                          |

## Die wichtigsten Unterschiede

Kurz gesagt: eine moderne Oberfläche, ein umfassender Funktionsumfang und Einstellungen, die jede
Person selbst anpasst. Der Player bietet adaptive Qualität, Kapitel, Untertitel, SponsorBlock und
Bild-im-Bild, und jedes Konto legt seine bevorzugte Qualität, SponsorBlock-Kategorien, Empfehlungen
und ausgeblendeten Kanäle selbst fest.

### Empfehlungen, auf deinem Server sortiert

Dein Startseiten-Feed zeigt, was du aus deinen Abos noch nicht gesehen hast, gemischt mit Vorschlägen
aus den ähnlichen Videos von YouTube. Dein Server sortiert diese Vorschläge nach deinen zuletzt angesehenen
Videos, deinen Likes und deinen Abos. Invidious startet mit beliebten Videos oder Trends, Piped mit Trends; beide bieten außerdem
einen schlichten chronologischen Abo-Feed. sousvide hat auch einen, auf einer eigenen Seite.

### Ein Container, eine Datei

sousvide läuft als ein Container und speichert Konten, Abos, Verlauf und Playlists in einer einzigen
SQLite-Datei, die du sichern oder umziehen kannst. Eine produktive Invidious-Instanz läuft mit drei Containern:
Invidious, PostgreSQL und dem Dienst invidious-companion, den es für die Wiedergabe braucht. Das
offizielle Setup von Piped läuft mit fünf bis acht Containern, darunter PostgreSQL, ein Proxy und das
Frontend, auf drei Hostnamen.

### Privat und nur auf Einladung

Eine neue Instanz verlangt eine Anmeldung. Das erste Konto erhält auch ohne Einladung Administratorrechte. Danach ist für die Registrierung eine Einladung nötig. Du
kannst die Instanz später öffentlich machen oder die Registrierung öffnen. Invidious und Piped können die Registrierung abschalten, haben aber weder
einen Modus nur auf Einladung noch einen privaten Modus.

### Bibliothek und Sperrliste

sousvide bietet einen durchsuchbaren Wiedergabeverlauf, Likes, Watch Later und eine Warteschlange,
dazu eine Möglichkeit, Kanäle und Videos auszublenden, die du nie sehen willst. Invidious speichert
den Verlauf auf dem Server, kann ihn aber nicht durchsuchen; Piped speichert ihn im Browser und hat
ihn standardmäßig ausgeschaltet. Keines von beiden hat Likes, Watch Later oder eine Sperrliste für
Kanäle.

### Kompromisse

- **sousvide ist vor 1.0**: Rechne mit Breaking Changes und vor 1.0 mit keiner stabilen API.
- **Keine eigene mobile App**: sousvide ist web-first. Native Clients für iOS und tvOS sind geplant,
  aber noch nicht verfügbar. NewPipe, Grayjay und Yattee (ein nativer Client für Apple-Plattformen)
  bedienen Mobil- und TV-Nutzer schon jetzt. Bis sousvide eigene Apps hat, funktioniert eine Instanz mit
  eingeschalteter Invidious-kompatibler API mit Apps, die für Invidious geschrieben wurden, etwa Yattee
  und Clipious.
- **Keine vom Projekt betriebene Instanz**: sousvide ist ausschließlich zum Selbsthosten gedacht. Invidious und
  Piped bieten Dutzende öffentliche Instanzen.
- **Ökosystem**: Invidious hat eine ausgereifte API, die von Drittanbieter-Apps genutzt wird (Yattee,
  Materialious, LibRedirect). Die native API von sousvide, also die, die seine Web-App nutzt, ist
  [dokumentiert](/de/docs/reference/api), aber noch nicht versioniert,
  und kann sich vor 1.0 ändern. Seine Invidious-kompatible API ist optional
  (`SOUSVIDE_ENABLE_INVIDIOUS_API=on`) und deckt die Endpunkte ab, die diese Apps nutzen, nicht ganz
  Invidious: Yattee, Clipious und FreeTube können eine Instanz nutzen (Materialious ebenfalls, auf einer
  öffentlichen). LibRedirect kann YouTube-Links mit oder ohne sie an eine Instanz weiterleiten.

### Was die Tabelle auslässt

Die Tabelle hat keine Zeilen für Funktionen, die wir bei den anderen Projekten nicht geprüft haben. Auf
der Watch-Seite bietet sousvide außerdem Kapitel, Untertitel und ein Transkript, Kommentare zum Lesen,
SponsorBlock-Segmente mit einem Überspringen-Button und eine geschätzte Dislike-Zahl von Return YouTube
Dislike; siehe [Videos ansehen](/de/docs/use/watching). Livestreams lassen sich bis zu 12 Stunden
zurückspulen, und Shorts haben einen eigenen Kanal-Tab und Suchfilter.

### Yattee und Materialious

**Yattee** ist ein nativer Player für iOS/tvOS/macOS. Er hat keine eigene Spalte; er wird erwähnt,
weil er Lücken auf Apple-Plattformen füllt, die weder Invidious noch Piped allein abdecken. Diese
Beschreibung bezieht sich auf die aktuelle Beta von Yattee 2 (2.0.0-beta.270, Aug. 2026, über
TestFlight) statt auf das letzte stabile Release (v1.5.1, Jan. 2024). Yattee 2 funktioniert
weiterhin mit Invidious- und Piped-Instanzen (die Release Notes seiner Beta beheben die Suche und
Untertitel bei Invidious und die Streams bei Piped) und bringt Yattee Server mit, ein selbst
gehostetes Backend auf Basis von yt-dlp, das über 1000 Websites unterstützt.

**Materialious** ist ein Material-Design-Frontend für Invidious mit eigenem optionalem Kontosystem,
Unterstützung für Android TV und aktiven Releases (v1.18.8, Okt. 2026). Es ist aufgeführt, weil es
native Apps auf mehreren Plattformen und Ende-zu-Ende-verschlüsselte Synchronisierung auf einem
Invidious-Backend ergänzt.

## Warum wir sousvide gebaut haben

Es gibt jede Menge YouTube-Frontends, und wir haben die meisten davon genutzt. Wir haben trotzdem noch
eins gebaut, weil:

1. **Keines den Funktionsumfang hat, den wir wollten.** Wir wollten einen selbst gehosteten Server, den
   sich der ganze Haushalt teilt, mit persönlichen Konten, importiertem YouTube-Verlauf, einem
   Startseiten-Feed, der mehr ist als eine chronologische Liste, und einer Wiedergabe, bei der der
   Browser Google nie kontaktiert. Jede der Optionen unten deckt einen Teil davon ab; keine deckt alles ab.
2. **Selbst die neuesten Optionen veraltet wirken.** Ihre Oberflächen, ihre Wiedergabe und ihr
   Deployment hinken dem hinterher, was aktuelle Webstandards und das heutige YouTube ermöglichen.
   sousvide nutzt adaptives DASH und SABR mit Live-DVR, erledigt PO-Tokens auf dem Server, rendert seine
   Seiten serverseitig und wird als ein Container mit einer SQLite-Datei ausgeliefert.
3. **Gute Software zu bauen günstiger geworden ist.** Moderne Entwicklungswerkzeuge ermöglichen es einem
   erfahrenen Entwickler, ein vollständiges, gut getestetes Produkt zu bauen und es dabei mit klarer
   Haltung zu gestalten: eine klare Richtung statt jeder Option für jeden.
4. **Wir es jeden Tag nutzen.** sousvide läuft auf unserem eigenen Server. Was uns nervt, wird behoben,
   und Funktionen verdienen sich ihren Platz dadurch, dass sie genutzt werden.
5. **Nichts anderes nebenher laufen muss.** Ein Prozess und eine Datenbankdatei, ohne externe
   Datenbank, Cache oder Queue daneben.

sousvide ist jung: vor 1.0 und noch ohne mobile App.

## Quellen

Alle abgerufen am 2026-10-04, außer den Angaben zu Deployment, Feed, Import, Verlauf und Zugang bei
Invidious und Piped, die am 2026-11-21 anhand ihres Quellcodes geprüft wurden. Die Aussagen über
sousvide stammen aus seinem eigenen Code und der [API-Referenz](/de/docs/reference/api), Stand 2026-11-21.

- [README von Invidious](https://github.com/iv-org/invidious)
- [API-Dokumentation von Invidious](https://docs.invidious.io/api/)
- [README von invidious-companion](https://github.com/iv-org/invidious-companion)
- [README von Piped](https://github.com/TeamPiped/Piped)
- [Installation von Invidious](https://github.com/iv-org/documentation/blob/master/docs/installation.md)
- [Konfiguration von Invidious](https://github.com/iv-org/invidious/blob/master/config/config.example.yml)
- [Docker-Vorlagen von Piped](https://github.com/TeamPiped/Piped-Docker/tree/main/template)
- [Anleitung zum Selbsthosten von Piped](https://docs.piped.video/docs/self-hosting/)
- [README von FreeTube](https://github.com/FreeTubeApp/FreeTube)
- [README von NewPipe](https://github.com/TeamNewPipe/NewPipe)
- [README von Grayjay Android](https://github.com/futo-org/grayjay-android) (schreibgeschützter Mirror)
- [Grayjay Desktop](https://github.com/futo-org/Grayjay.Desktop) (schreibgeschützter Mirror)
- [Lizenz von Grayjay](https://github.com/futo-org/grayjay-android/blob/master/LICENSE.md) (Source First License 1.1)
- [README von Materialious](https://github.com/Materialious/Materialious)
- [README von Yattee](https://github.com/yattee/yattee)
- [Releases von Yattee](https://github.com/yattee/yattee/releases) (2.0.0-beta.270, 2026-08-23)
- [Yattee Server](https://github.com/yattee/yattee-server)
