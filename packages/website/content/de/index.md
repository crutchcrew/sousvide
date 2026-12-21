---
title: sousvide-Dokumentation
sidebarLabel: Einführung
description: Was sousvide ist, was es heute kann und wo du mit Installation, Konfiguration und Betrieb anfängst.
---

sousvide ist ein selbst gehostetes YouTube-Frontend für mehrere Benutzer. Dein Server holt die
YouTube-Metadaten und leitet das Video an den Browser weiter, sodass der Browser nie Kontakt zu
Google aufnimmt. Konten, Abos, Wiedergabeverlauf und Playlists liegen in einer einzigen SQLite-Datei,
die dir gehört.

## Was es kann

- Konten mit Anmeldung, Einladungen und optionalem anonymem Surfen.
- Ein Startseiten-Feed mit beliebten, noch nicht gesehenen Videos aus deinen Abos, gemischt mit
  Empfehlungen, und ein Feed mit den neuesten Uploads.
- Kanal-Abos sowie Importe aus Google Takeout, TubeHaus, Invidious, NewPipe, FreeTube und OPML.
- YouTube-Suche und Kanalseiten mit Videos, Shorts, Livestreams, Playlists und Beiträgen.
- Adaptive Wiedergabe, Livestreams mit DVR-Fenster, Kapitel, Untertitel und das Transkript,
  Kommentare, SponsorBlock, AirPlay und Bild-in-Bild, wo der Browser sie unterstützt.
- Wiedergabeverlauf, Likes, Watch Later, Playlists und eine Wiedergabe-Warteschlange.
- Eine dokumentierte API und eine optionale Invidious-kompatible API, damit sich
  [vorhandene Apps](use/apps.md) verbinden können.
- Hosting mit Docker, Datenbank-Backups, Prometheus-Metriken und Health-Checks.

Es ist vor 1.0 und web-first. Breaking Changes sind möglich, und die
[API](reference/api.md) ist zwar dokumentiert, aber noch nicht versioniert. Die Oberfläche der App gibt es
vorerst nur auf Englisch; die übersetzte Dokumentation nennt Schaltflächen und Menüs so, wie sie auf dem Bildschirm stehen.
Sieh dir den [Vergleich mit anderen Frontends](https://sousvide.crutchcrew.org/de/compare/) an.

## So funktioniert es

Der Browser spricht nur mit deinem sousvide-Server. Der Server fragt YouTube nach Videoinformationen
und Streams und leitet dann die Videosegmente und Vorschaubilder an den Browser weiter. Die
Playback-Tokens, die YouTube verlangt, werden auf dem Server erzeugt. Weil jede Anfrage an Google von
deinem Server ausgeht, spielt seine IP-Adresse eine Rolle: siehe
[YouTube-Konnektivität](troubleshooting/connectivity.md).

## Wo du anfängst

- Neu hier: Der [Schnellstart](getting-started/quick-start.md) bringt eine Instanz mit Docker
  Compose zum Laufen, und die [Anforderungen](getting-started/requirements.md) zeigen, was du
  einplanen solltest.
- Installation: [Docker und Compose](install/docker.md), [aus dem Quellcode](install/source.md) oder
  [hinter einem Reverse Proxy](install/reverse-proxy.md).
- Konfiguration: [Zugriff und Konten](configure/access.md), die Checkliste für eine
  [öffentliche Instanz](configure/public-instance.md) und die
  [Umgebungsvariablen](reference/environment-variables.md).
- Betrieb: [Monitoring](operate/monitoring.md), [Backups](operate/backups.md),
  [Upgrades](operate/upgrades.md) und [Limits](operate/limits.md).
- Nutzung: [Videos ansehen](use/watching.md), [Abos](use/subscriptions.md),
  [Bibliothek](use/library.md), [Einstellungen](use/settings.md) und [Apps](use/apps.md).
- Etwas ist kaputt: Fehlerbehebung für [Wiedergabe](troubleshooting/playback.md) und
  [YouTube-Konnektivität](troubleshooting/connectivity.md).
- Mit einem KI-Assistenten: [Agent Skills](ai/skills.md) und [llms.txt](ai/llms-txt.md).

## Lizenz und Quellcode

sousvide steht unter der [AGPL-3.0](https://github.com/crutchcrew/sousvide/blob/main/LICENSE). Eine
Instanz muss den Leuten, die sie über das Netzwerk nutzen, den zugehörigen Quellcode anbieten. Der
Quellcode-Link in der Fußzeile stellt dieses Angebot für die veröffentlichte Version bereit. Wenn du
die Anwendung veränderst, stelle den Quellcode deiner laufenden Version über diesen Link bereit.
