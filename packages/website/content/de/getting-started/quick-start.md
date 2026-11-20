---
title: Schnellstart
description: Starte eine Instanz mit Docker Compose, lege das erste Admin-Konto an und finde die nächsten Schritte.
---

Es gibt keine öffentliche Instanz: Du betreibst deine eigene. Diese Seite nutzt Docker Compose. Für
`docker run`, einen Build aus dem Quellcode oder einen Dienst im Internet folge den Links am Ende.

## Bevor du anfängst

Installiere Docker mit dem Compose-Plugin. Unter [Anforderungen](requirements.md) findest du, was du
an CPU, Arbeitsspeicher, Speicherplatz und Netzwerk brauchst. Wähle eine Version auf der
[GitHub-Releases-Seite](https://github.com/crutchcrew/sousvide/releases) und nutze ihren Tag ohne das
führende `v`. Lege eine explizite Version fest, damit ein Neustart nicht stillschweigend ein neues
Release wählt; die [Image-Tags](../install/docker.md) umfassen `latest` für das neueste stabile
Release und `nightly` für den neuesten Build von `main`.

## Die Instanz starten

1. Lade die `compose.yaml` des Releases in ein neues Verzeichnis herunter:

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. Lege daneben eine `.env`-Datei an:

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   ```

3. Starte sie und prüfe, ob sie gesund ist:

   ```sh
   docker compose up -d --wait
   curl --fail http://localhost:7676/healthz
   ```

   Der erste Start legt die Datenbank an und führt die Migrationen aus. Der Port ist an `127.0.0.1`
   gebunden, bis du `SOUSVIDE_BIND_IP` setzt.

4. Öffne <http://localhost:7676> und registriere dich. Auf einer leeren Instanz wird das erste Konto
   zum Admin, ohne Einladung und in jedem Registrierungsmodus.

Mach das, solange nur du den Dienst erreichen kannst. Auf einem entfernten Host nutze den SSH-Tunnel
aus [Docker und Compose](../install/docker.md#das-erste-admin-konto-anlegen).

## Nächste Schritte

- Einladungen für andere Leute erstellen: siehe [Zugriff und Konten](../configure/access.md).
- Deine Daten mitbringen: siehe [Abos](../use/subscriptions.md#deine-daten-importieren).
- Die Instanz hinter HTTPS stellen: siehe [Reverse Proxys und HTTPS](../install/reverse-proxy.md),
  danach die [Checkliste für öffentliche Instanzen](../configure/public-instance.md).
- [Backups](../operate/backups.md) und [Monitoring](../operate/monitoring.md) einrichten.
- Einen KI-Assistenten die Einrichtung mit den [Agent Skills](../ai/skills.md) erledigen lassen.
