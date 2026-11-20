---
title: Upgrades
description: Sichern, das Image oder den Checkout aktualisieren und zurückrollen, wenn ein Upgrade fehlschlägt.
---

## Vor dem Upgrade

Lies die Hinweise zum Ziel-Release auf der
[GitHub-Releases-Seite](https://github.com/crutchcrew/sousvide/releases) und erstelle zuerst ein
konsistentes Backup von Daten, Schlüsseln und Konfiguration. Notiere die Version, die du gerade
betreibst (siehe unten). Vor v1 kann ein Release das Schema so ändern, dass eine frische Datenbank
und ein erneuter Takeout-Import nötig sind; geh nicht davon aus, dass jedes Release ein Upgrade an
Ort und Stelle unterstützt.

### Die laufende Version prüfen

- `GET /healthz` antwortet mit `ok v<version>`.
- Der Quellcode-Link in der Fußzeile lautet „Release v<version> and source code“. Angemeldete
  Benutzer finden ihn ganz unten in der Seitenleiste.
- Für den Image-Tag führst du `docker compose images sousvide` oder
  `docker inspect --format '{{.Config.Image}}' sousvide` aus.

## Upgrade

Für Compose setzt du `SOUSVIDE_VERSION` in der `.env` im Wurzelverzeichnis auf den gewählten
Release-Tag ohne `v` und führst dann aus:

```sh
docker compose pull sousvide
docker compose up -d sousvide
docker compose logs --tail 100 sousvide
```

Die Migrationen laufen beim Start. Mit `docker run` lädst du
`ghcr.io/crutchcrew/sousvide:<version>` herunter, stoppst und entfernst den alten Container und
erstellst ihn dann mit demselben Volume und derselben Umgebung neu, wie in der
[Docker-Anleitung](../install/docker.md) beschrieben. Entferne nicht das Daten-Volume. Aus dem
Quellcode checkst du das Release aus, installierst mit der festgelegten Bun-Version, baust neu und
startest neu, wie in der [Quellcode-Anleitung](../install/source.md) beschrieben.

## Prüfen

1. Warte, bis der Container `healthy` meldet: `docker compose ps sousvide` mit Compose oder
   `docker inspect --format '{{.State.Health.Status}}' sousvide` mit `docker run`.
2. Prüfe, dass `curl --fail http://localhost:7676/healthz` die neue Version zeigt und
   `curl --fail http://localhost:7676/readyz` 200 liefert.
3. Lies die Start-Logs auf Fehler, melde dich dann an und öffne deine Abos und deinen Verlauf.

## Zurückrollen

Wenn ein Upgrade fehlschlägt, nachdem es die Datenbank verändert hat, stelle das Backup von vor dem
Upgrade wieder her (siehe [Wiederherstellung](backups.md#wiederherstellung)) und setze `SOUSVIDE_VERSION` auf
den vorherigen Tag zurück, bevor du startest. Ein älteres Image mit einer migrierten Datenbank zu
betreiben ist kein verlässliches Zurückrollen.
