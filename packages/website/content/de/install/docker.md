---
title: Docker und Compose
description: Betreib sousvide mit docker run oder Compose, behalte seine Daten auf einem Volume und lege das erste Admin-Konto an.
---

Das Image ist `ghcr.io/crutchcrew/sousvide:<version>`, für `linux/amd64` und `linux/arm64`. Wähle
eine Version auf der [GitHub-Releases-Seite](https://github.com/crutchcrew/sousvide/releases) und
nutze ihren Tag ohne das führende `v`. Die Image-Tags:

| Tag               | Verweist auf                                                                   |
| ----------------- | ------------------------------------------------------------------------------ |
| `0.1.0`           | Genau dieses Release. Leg dich auf dieses fest.                                |
| `0.1`             | Das neueste Patch-Release von 0.1                                              |
| `latest`          | Das neueste stabile Release                                                    |
| `0.1.1-nightly.3` | Ein einzelnes Nightly-Prerelease, gebaut aus einem Merge in `main`             |
| `nightly`         | Das neueste Nightly-Prerelease: unveröffentlichte Arbeit, die kaputtgehen kann |
| `sha-<commit>`    | Das Nightly eines Commits, anhand seiner ersten sieben Zeichen                 |

Lege eine explizite Version fest, damit ein Neustart nicht stillschweigend ein neues Release wählt.

Das Image lauscht auf Port **7676**, läuft als Nicht-root-Benutzer und speichert die
SQLite-Datenbank unter `/data/sousvide.db`. Ein benanntes Volume, das unter `/data` eingehängt ist,
bewahrt Datenbank, erzeugten Signaturschlüssel, Bild-Cache und [Backups](../operate/backups.md) auf,
wenn der Container ersetzt wird. Docker initialisiert ein neues benanntes Volume mit den
Verzeichnisrechten des Images. Wenn du stattdessen ein Host-Verzeichnis nutzt, mach es vorher für den
Benutzer des Images beschreibbar.

## Mit docker run

1. Installiere Docker und wähle die Image-Version aus den GitHub Releases:

   ```sh
   export SOUSVIDE_VERSION="<version>"
   docker pull "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

2. Starte den Container mit dauerhaftem Speicher und nur lokalem Zugriff:

   ```sh
   docker run -d \
     --name sousvide \
     --restart unless-stopped \
     -p 127.0.0.1:7676:7676 \
     -v sousvide:/data \
     -e SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676 \
     -e SOUSVIDE_ACCESS=private \
     -e SOUSVIDE_REGISTRATION=invite \
     "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

3. Prüfe den Start:

   ```sh
   docker logs sousvide
   docker inspect --format '{{.State.Health.Status}}' sousvide
   curl --fail http://localhost:7676/healthz
   ```

   Der erste Start legt die Datenbank an und führt die Migrationen aus. Das Image prüft `/healthz`
   alle 30 Sekunden, mit 10 Sekunden Schonfrist beim Start, 5 Sekunden Timeout und drei
   Wiederholungen. Warte auf `healthy`; sieh dir die Logs an, wenn der Start fehlschlägt. Behalte
   den eingebauten Healthcheck des Images bei.

4. Folge unten [Das erste Admin-Konto anlegen](#das-erste-admin-konto-anlegen).

## Mit Compose

1. Installiere Docker Engine und das Docker-Compose-Plugin. Lade die `compose.yaml` des gewählten
   Releases in ein neues Verzeichnis für die Installation herunter:

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. Lege neben `compose.yaml` eine `.env`-Datei an:

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   SOUSVIDE_ACCESS=private
   SOUSVIDE_REGISTRATION=invite
   ```

   Compose füllt mit dieser Datei die Einstellungen des Dienstes aus. `private` verlangt eine
   Anmeldung; `public` erlaubt anonymes Surfen und Abspielen. Die Registrierung kann `invite`,
   `open` oder `closed` sein. Das erste Konto kann sich in jedem Modus registrieren und wird Admin.

3. Herunterladen und starten:

   ```sh
   docker compose config
   docker compose pull
   docker compose up -d --wait
   docker compose ps
   docker compose logs sousvide
   curl --fail http://localhost:7676/healthz
   ```

   Der Dienst übernimmt den Healthcheck des Images und nutzt ein benanntes Volume für `/data`.
   `docker compose down` behält dieses Volume. `docker compose down --volumes` löscht es und
   entfernt damit deine Konten, die Bibliothek, den Signaturschlüssel und die Backups; nutze das nur,
   wenn du die Instanz verwerfen willst.

4. Folge der Kontoeinrichtung unten.

## Das erste Admin-Konto anlegen

Öffne `http://localhost:7676` und registriere dein Konto. Auf einer leeren Instanz brauchst du keine
Einladung. Das erste Konto wird Admin. Mach das, solange nur du den Dienst erreichen kannst.

Auf einem entfernten Host behältst du die Loopback-Bindung bei und verbindest dich von deinem
Rechner aus über einen SSH-Tunnel:

```sh
ssh -N -L 7676:127.0.0.1:7676 user@your-server
```

Öffne dann `http://localhost:7676` auf deinem Rechner und registriere dich dort.

Setze nach der Registrierung `SOUSVIDE_PUBLIC_ORIGIN` auf die exakte URL, die deine Browser nutzen
werden, einschließlich Schema und Port. Formular-Posts werden dagegen geprüft; hinter einem Reverse
Proxy ist diese Einstellung Pflicht. Für Zugriff im LAN mit Compose setzt du `SOUSVIDE_BIND_IP` auf
die LAN-IP des Servers und erstellst den Dienst mit `docker compose up -d` neu. Mit `docker run`
stoppst und entfernst du den Container und wiederholst dann den Run-Befehl mit der LAN-Bindung und
dem Origin, mit demselben benannten Volume.

Nutze HTTPS, bevor du Zugangsdaten über das Internet schickst. Wenn du einen Reverse Proxy
davorsetzt, konfiguriere `SOUSVIDE_TRUST_PROXY` nur mit dessen verbindenden IPs oder CIDRs und leite
`Host`, `X-Forwarded-Proto` und `X-Forwarded-For` weiter. Die
[Anleitung zu Reverse Proxy und HTTPS](reverse-proxy.md) enthält die Details zum Deployment.
