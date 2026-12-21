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

Das Image legt `/data` mit Modus `0700` an, ein neues benanntes Volume ist also von Anfang an
privat, und der Server legt die Datenbank, ihre `-wal`- und `-shm`-Dateien und jedes Backup mit
Modus `0600` an. Den Modus eines bestehenden Host-Verzeichnisses oder Volumes ändert er nicht, auch
nicht bei einem, das für `SOUSVIDE_BACKUP_DIR` eingehängt ist: Gib ihm selbst Modus `0700`. Können
andere Benutzer ein bestehendes Backup-Verzeichnis lesen, schreibt der Server einmal eine Warnung
ins Log. Eine Datenbank, die du von Hand wiederherstellst, behält den Modus der kopierten Datei und
gibt ihn an ihre neuen `-wal`- und `-shm`-Dateien weiter; lass wiederhergestellte Dateien also bei
`0600`.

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

## Ankündigung im lokalen Netzwerk (Bonjour)

Setze `SOUSVIDE_ENABLE_BONJOUR=on` in der Container-Umgebung und wähle einen
`SOUSVIDE_PUBLIC_ORIGIN`, den der Fernseher erreichen kann, etwa `https://sousvide.home.arpa`.
Bei HTTPS muss das Zertifikat für diesen Namen gültig sein und der Fernseher muss ihm vertrauen.
Mit `SOUSVIDE_BONJOUR_NAME` legst du den Anzeigenamen fest. Bonjour ist standardmäßig deaktiviert
und läuft nur mit `bun run start` oder im Image. Siehe [Umgebungsvariablen](../reference/environment-variables.md).

Die `compose.yaml` des Repositorys reicht keine Bonjour-Einstellung durch, daher kündigt `SOUSVIDE_ENABLE_BONJOUR=on` allein in der `.env` nichts an. Trage `SOUSVIDE_ENABLE_BONJOUR: 'on'` und optional `SOUSVIDE_BONJOUR_NAME` im Block `environment:` des Dienstes ein und erstelle den Container mit `docker compose up -d` neu.

Bonjour kündigt `_sousvide._tcp` per linklokalem IPv4-Multicast an (`224.0.0.251`, UDP 5353).
Die Geräte müssen im selben lokalen Netzwerk sein. Gastnetze, WLAN-Client-Isolation und getrennte
VLANs verhindern die Erkennung. Bei mehreren Schnittstellen wählt das Betriebssystem die ausgehende Multicast-Schnittstelle. Die Ankündigung enthält nur die IPv4-Adresse des Servers an dieser Schnittstelle. Ein Host in mehreren Netzen (etwa LAN, VPN und Docker-Bridges) kündigt daher nur diese eine Adresse an. Kann das Betriebssystem sie nicht bestimmen, wird kein Adresseintrag gesendet. Vermeide Bonjour in einem Container, dessen VPN die
Standard-Multicast-Route steuert. [RFC 6762](https://www.rfc-editor.org/rfc/rfc6762)

- **Docker-Bridge im Standardbetrieb.** Der linklokale Multicast bleibt voraussichtlich im Docker-Netzwerk. Dieser Aufbau wurde in keinem realen LAN getestet.
- **Host-Netzwerk auf Linux.** Setze `network_mode: host`, um den Container ins LAN zu bringen, und entferne `ports:`, da Docker diese Einstellung in diesem Modus ignoriert. Die Anwendung bindet direkt auf dem Host. Das Image setzt `SOUSVIDE_HOST=0.0.0.0`, daher lauscht die Anwendung ohne Portzuordnung auf allen Host-Schnittstellen: Beschränke den Zugriff mit der Firewall des Hosts. Setze `SOUSVIDE_HOST` nicht auf eine einzelne Adresse, denn der Healthcheck des Images fragt `localhost` ab; der Container würde unhealthy, und `docker compose up -d --wait` schlüge fehl. Wenn du es doch tust, überschreibe `healthcheck.test` so, dass er diese Adresse abfragt, zum Beispiel `["CMD", "bun", "-e", "const r = await fetch('http://192.168.1.10:7676/healthz'); process.exit(r.ok ? 0 : 1)"]`. Diese Überschreibung wurde nicht getestet und muss für TLS angepasst werden. Dieser Aufbau wurde nicht getestet. Bei Docker Desktop für Mac und Windows ist Host-Netzwerk ab 4.34 optional und arbeitet auf Schicht 4 ohne direkten Zugriff auf Host-Schnittstellen. Dort ist keine Bonjour-Erkennung zu erwarten. [Docker-Host-Netzwerk](https://docs.docker.com/engine/network/drivers/host/)
- **mDNS-Reflektor.** Auf einem Linux-Docker-Host kann Avahi mit `enable-reflector=yes` mDNS zwischen der Docker-Bridge und dem LAN weiterleiten, macht die Instanz aber nicht erreichbar: Läuft die Anwendung in einer Docker-Bridge, wird die Adresse im Container ermittelt. Der angekündigte A-Eintrag ist daher die Bridge-Adresse des Containers, die das LAN nicht erreicht. Ein Reflektor leitet die Pakete weiter, ändert diese Adresse aber nicht. Nutze unter Linux das Host-Netzwerk oder eine statische Avahi-Dienstdatei auf dem Host, die die eigene Adresse des Hosts ankündigt. Dieser Aufbau wurde nicht getestet. [Avahi-Daemon-Konfiguration](https://linux.die.net/man/5/avahi-daemon.conf)
- **Avahi auf dem Host oder in einem Container mit Host-Netzwerk.** Lass `SOUSVIDE_ENABLE_BONJOUR=off` und veröffentliche `_sousvide._tcp` über eine statische Datei unter `/etc/avahi/services/`. Setze Port und TXT-Werte für deine Instanz. Dieses Beispiel wurde nicht getestet. [Statische Avahi-Dienste](https://github.com/avahi/avahi/blob/master/man/avahi.service.5.xml.in)

```xml
<service-group>
  <name>Living Room</name>
  <service>
    <type>_sousvide._tcp</type>
    <port>7676</port>
    <txt-record>origin=https://sousvide.home.arpa</txt-record>
    <txt-record>name=Living Room</txt-record>
  </service>
</service-group>
```

Das Zusammenspiel mit Avahi auf demselben Host wurde beim Prototyp nur in einem isolierten
Netzwerk-Namensraum geprüft. Für Apple TV, macOS mDNSResponder und ein reales LAN gibt es keine
Tests. Ist der Name beim Start bereits belegt, erhält das DNS-Label eine Nummer. Der Anzeigename
bleibt gleich. Gleichzeitige Namensprüfungen lösen Konflikte nicht auf. Nach der Ankündigung erzeugen Konflikte nur eine Warnung. Beantwortet werden nur Anfragen von UDP-Port 5353; Legacy-Unicast-Anfragen von anderen Ports bleiben unbeantwortet. Lauscht der Server auf einem vom Betriebssystem gewählten Port (`PORT=0`), wird nichts angekündigt.

Bonjour gibt die Origin, den Anzeigenamen und die Serveradresse an Geräte im LAN weiter.
Das DNS-Ziel erhält einen generierten Namen. System-Hostname und Softwareversion werden nicht
übermittelt. Jeder im LAN kann eine gefälschte Instanz ankündigen. Clients müssen eine gefundene Adresse wie eine von Hand eingegebene behandeln und vor dem Koppeln `GET /api/instance` aufrufen. Die Geräteerkennung in Clients ist nicht Teil dieses Releases.
