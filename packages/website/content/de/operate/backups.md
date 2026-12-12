---
title: Backups und Wiederherstellung
description: Wie der automatische Backup-Job funktioniert, wie du von Hand eine konsistente Kopie ziehst und wie du sie wiederherstellst.
---

## Backups

SQLite läuft im WAL-Modus. Kopiere nicht einfach eine laufende `sousvide.db`: Kürzlich committete
Daten können noch in `sousvide.db-wal` stehen. Nutze den Backup-Mechanismus von SQLite oder stoppe
alle Prozesse, die in die Datenbank schreiben, bevor du das Datenverzeichnis kopierst. Führe während
einer Offline-Kopie nicht die Admin-CLI aus.

Der Backup-Job läuft zum ersten Mal eine Minute nach dem Serverstart, wenn noch kein Backup
existiert oder das neueste Backup 24 Stunden alt ist (frühestens eine Minute nach dem Start). Danach
läuft er etwa alle 24 Stunden mit ±10 % Jitter. Er erstellt mit `VACUUM INTO` konsistente Kopien der
Datenbank, prüft ihre Integrität und behält die sieben neuesten täglichen Kopien plus vier
Sonntagskopien (diese Mengen können sich überschneiden). Sie werden nach `SOUSVIDE_BACKUP_DIR`
geschrieben, standardmäßig `backups` neben der Datenbank. Prüfe die Logs auf fehlgeschlagene Backups
und bewahre Kopien auf einer anderen Platte oder einem anderen Host auf; ein Backup im selben Volume
schützt nicht davor, dieses Volume zu verlieren. Diese Datenbankkopien enthalten weder den
Signaturschlüssel noch die Konfiguration. Sichere sowohl die Datenbank als auch das vollständige
Datenverzeichnis, das `SOUSVIDE_DATA_DIR/auth-secret` enthält, wenn der Schlüssel dort erzeugt wird.

Für eine laufende Instanz aus dem Quellcode installierst du den Befehl `sqlite3` auf dem Host und
nutzt `.backup`. Führe das in `packages/app` aus, setze `db` auf deinen `SOUSVIDE_DATABASE_PATH`
(`.data/sousvide.db` in der [Quellcode-Anleitung](../install/source.md)) und ersetze den
Sicherungspfad, wenn du einen anderen willst. Mit `mode=rw` bricht `sqlite3` mit einem Fehler ab,
wenn die Datei fehlt, statt eine leere Datenbank anzulegen:

```sh
db=.data/sousvide.db
mkdir -p /srv/backups/sousvide
sqlite3 "file:$db?mode=rw" ".backup '/srv/backups/sousvide/sousvide.db'"
sqlite3 'file:/srv/backups/sousvide/sousvide.db?mode=rw' 'PRAGMA integrity_check; SELECT count(*) FROM users;'
```

Die Prüfung sollte `ok` und danach die Anzahl der Konten ausgeben. Ein Fehler wie
`no such table: users` bedeutet, dass die Kopie leer ist oder aus der falschen Datei stammt: Prüfe
`db` und sichere erneut. Kopiere außerdem `SOUSVIDE_DATA_DIR/auth-secret`, falls
erzeugt, und sichere deine Umgebungsdatei, konfigurierte `SOUSVIDE_AUTH_SECRETS`, die
Compose-Konfiguration und alle TLS-Dateien an einem sicheren Ort. Das Docker-Image enthält die
`sqlite3`-CLI nicht. Eine Offline-Kopie des Containers braucht keine zusätzlichen Werkzeuge:

```sh
backup_dir="./sousvide-backup-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup_dir"
docker compose stop sousvide
docker cp "$(docker compose ps --all --quiet sousvide):/data" "$backup_dir/data"
docker compose start sousvide
```

Für einen Container namens `sousvide` ohne Compose nutzt du `docker stop sousvide`,
`docker cp sousvide:/data "$backup_dir/data"` und `docker start sousvide`. Behalte das gesamte
kopierte Verzeichnis, einschließlich aller WAL- und SHM-Dateien. Wenn dein `SOUSVIDE_DATA_DIR` oder
`SOUSVIDE_BACKUP_DIR` außerhalb von `/data` liegt, sichere es separat.

## Wiederherstellung

1. Stoppe den Server und alle CLI-Prozesse. Sichere eine Kopie der aktuellen Daten, bevor du etwas
   ersetzt.
2. Nutze die App-Version, mit der das Backup erstellt wurde. Bei einem SQLite-`.backup` oder einer
   automatischen Datenbankkopie ersetzt du `SOUSVIDE_DATABASE_PATH` und entfernst vor dem Start die
   `-wal`- und `-shm`-Dateien am alten Ziel. Diese veralteten Dateien gehören zur ersetzten
   Datenbank. Bei einer Offline-Kopie des Verzeichnisses ersetzt du das gesamte Verzeichnis, sodass
   die zusammengehörigen Datenbank-, WAL- und SHM-Dateien beieinander bleiben.
3. Stelle das erzeugte `auth-secret` oder die konfigurierten `SOUSVIDE_AUTH_SECRETS` und die
   Umgebungseinstellungen wieder her. Leg die Dateien zurück an die konfigurierten Pfade. Stell
   sicher, dass der Dienstbenutzer das Datenverzeichnis lesen und beschreiben kann; Docker läuft als
   Nicht-root-Benutzer `sousvide`, also behalte dessen Besitzrechte und die privaten
   Schlüsselberechtigungen bei.
4. Starte den Dienst. Prüfe `/healthz`, `/readyz`, die Logs, die Anmeldung, die Abos und den
   Wiedergabeverlauf.

Bei einem gestoppten Docker-Container kann `docker cp` wiederhergestellte Dateien nach `/data`
kopieren; es löscht dabei keine alten Dateien am Ziel, also räum den alten Inhalt zuerst weg oder
verschiebe ihn, nachdem du ihn gesichert hast. Misch keine Backup-Datenbank mit WAL-Dateien aus der
vorherigen Installation. Teste die Wiederherstellung regelmäßig auf einer isolierten Instanz, damit
du weißt, dass die Backups brauchbar sind.
