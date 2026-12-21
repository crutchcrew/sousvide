---
title: Aus dem Quellcode
description: Bau sousvide mit Bun, starte es im Produktivbetrieb und betreib es als systemd-Dienst unter Linux.
---

Nutze **Bun 1.4.5**, die Version, die in
[`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json) festgelegt ist.
Installiere vorher Git und Bun. Plane als Schätzung mindestens 2 GB RAM für den Build ein. Führe die
Befehle der Anwendung als normaler Benutzer aus.

## Klonen und bauen

```sh
git clone https://github.com/crutchcrew/sousvide.git
cd sousvide
git checkout "v<version>"
bun --version
bun install --frozen-lockfile
bun run build:app
```

Wähle ein Release auf der [GitHub-Releases-Seite](https://github.com/crutchcrew/sousvide/releases)
und ersetze `<version>` durch die Version des Release-Tags ohne das führende `v`. Installiere aus dem
Wurzelverzeichnis des Repositorys: Eine Lockfile deckt alle Workspace-Pakete ab. Der Build-Befehl im
Wurzelverzeichnis baut die Webanwendung in `packages/app`.

## Konfigurieren und starten

Wechsle ins Verzeichnis der Anwendung und lege ihre Umgebungsdatei an:

```sh
cd packages/app
cp .env.example .env
mkdir -p .data
chmod 700 .data
chmod 600 .env
```

Trag diese Starteinstellungen in `.env` ein und behalte alle anderen Einstellungen, die du brauchst:

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=.data/sousvide.db
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Bun lädt `.env` aus dem Arbeitsverzeichnis. Relative Pfade für Datenbank und Migrationen werden von
diesem Verzeichnis aus aufgelöst. Lass `SOUSVIDE_MIGRATIONS_PATH=src/db/migrations` für diese Struktur
so stehen. Das Datenverzeichnis ist standardmäßig das Verzeichnis der Datenbank, also enthält
`.data` die Datenbank und den erzeugten Signaturschlüssel; Datenbank-Backups landen standardmäßig in
`.data/backups`. Der Backup-Job läuft zum ersten Mal eine Minute nach dem Serverstart, wenn noch kein
Backup existiert oder das neueste Backup 24 Stunden alt ist, und danach, solange er läuft, etwa alle
24 Stunden mit ±10 % Jitter. Diese Datenbank-Backups enthalten den Signaturschlüssel nicht; behalte
die Datenbank-Backups und mach zusätzlich eine vollständige Kopie von `.data`, die den Schlüssel
enthält.

Der Server legt seine Datenbank und Backups nur für sich lesbar an, unabhängig von der umask des
Prozesses: ein fehlendes Daten- oder Backup-Verzeichnis mit Modus `0700`, die Datenbank, ihre
`-wal`- und `-shm`-Dateien und jedes Backup mit Modus `0600`. Den Modus eines Verzeichnisses oder
einer Datei, die schon existiert, ändert er nicht. Gib Pfade, die du selbst verwaltest, etwa ein
`SOUSVIDE_BACKUP_DIR` auf einer anderen Festplatte, deshalb dem Dienstbenutzer mit Modus `0700`.
Können andere Benutzer ein bestehendes Backup-Verzeichnis lesen, schreibt der Server einmal eine
Warnung ins Log. Eine Datenbank, die du von Hand wiederherstellst, behält den Modus der kopierten
Datei und gibt ihn an ihre neuen `-wal`- und `-shm`-Dateien weiter; lass wiederhergestellte Dateien
also bei `0600`.

```sh
bun run start
```

Beim Start wird die Datenbank angelegt und die Migrationen laufen. Prüfe in einem anderen Terminal
`curl --fail http://localhost:7676/healthz`, öffne dann `http://localhost:7676` und registriere
dich. Das erste Konto wird ohne Einladung Admin, selbst wenn die Registrierung geschlossen ist. Auf
einem entfernten Host nutze das [Beispiel mit SSH-Tunnel](docker.md#das-erste-admin-konto-anlegen),
um dich zu registrieren, bevor du den Dienst freigibst.

Setze nach der Registrierung `SOUSVIDE_PUBLIC_ORIGIN` auf die URL, die der Browser sieht, und starte
neu. Behalte die Loopback-Bindung, wenn ein Reverse Proxy auf demselben Host läuft. Die
[Anleitung zum Reverse Proxy](reverse-proxy.md) behandelt HTTPS und weitergeleitete Header. Für die
Administration führst du `bun run admin -- promote <username>` in `packages/app` aus, mit derselben
`.env` und Datenbank.

## Linux-systemd-Dienst

Dieses Beispiel nutzt einen eigenen Benutzer `sousvide`, einen gebauten Checkout unter
`/opt/sousvide`, Bun unter `/usr/local/bin/bun` und Daten unter `/var/lib/sousvide`. Prüfe
`command -v bun` und passe `ExecStart` an einen absoluten Pfad zu einer ausführbaren Datei an, die
der Dienstbenutzer lesen kann. Auf eine Bun-Installation in deinem eigenen Home-Verzeichnis hat
dieser Benutzer womöglich keinen Zugriff.

Bau den Checkout wie oben, bevor du den Dienst aktivierst. Halte den Checkout und seine
Abhängigkeiten für den Dienstbenutzer lesbar. Lege den Benutzer und das Datenverzeichnis an:

```sh
sudo useradd --system --home-dir /var/lib/sousvide --shell /usr/sbin/nologin sousvide
sudo install -d -o sousvide -g sousvide -m 0700 /var/lib/sousvide
```

Lege `/etc/sousvide.env` an, im Besitz von root und mit Modus `0600`:

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=/var/lib/sousvide/sousvide.db
SOUSVIDE_MIGRATIONS_PATH=/opt/sousvide/packages/app/src/db/migrations
SOUSVIDE_DATA_DIR=/var/lib/sousvide
SOUSVIDE_BACKUP_DIR=/var/lib/sousvide/backups
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Lege `/etc/systemd/system/sousvide.service` an:

```ini
[Unit]
Description=sousvide
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=sousvide
Group=sousvide
WorkingDirectory=/opt/sousvide/packages/app
EnvironmentFile=/etc/sousvide.env
ExecStart=/usr/local/bin/bun run start
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Starte den Dienst und sieh dir seine Logs an:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now sousvide
sudo systemctl status sousvide
sudo journalctl -u sousvide -n 100 --no-pager
curl --fail http://localhost:7676/healthz
```

Registriere den ersten Admin, solange der Zugriff lokal ist, wie oben beschrieben. Wenn du dich
schon mit der manuellen Einrichtung registriert hast, stoppe diesen Prozess und verschiebe den
Inhalt seines `.data`-Verzeichnisses (die Datenbank mit ihren `-wal`- und `-shm`-Dateien und den
Signaturschlüssel `auth-secret`) direkt nach `/var/lib/sousvide`, nicht das `.data`-Verzeichnis
selbst, bevor du systemd startest. Ändere den Besitzer auf `sousvide`.
Lass nie zwei Server mit derselben Datenbank laufen. Setze das endgültige `SOUSVIDE_PUBLIC_ORIGIN` in
`/etc/sousvide.env`, wenn du den Zugriff von außen konfigurierst, und führe dann
`sudo systemctl restart sousvide` aus.
