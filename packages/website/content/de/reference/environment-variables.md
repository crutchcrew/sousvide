---
title: Umgebungsvariablen
description: Jede Variable, die der Server liest, mit Standardwerten und Hinweisen, wann du sie ändern solltest.
---

Setze Umgebungsvariablen für den Serverprozess und starte ihn dann neu. Installationen aus dem Quellcode
können `packages/app/.env` verwenden; Container brauchen die Variablen im `environment` des
Compose-Service oder in den `--env`-Optionen von Docker. Die `.env` im Wurzelverzeichnis für Compose
liefert Ersetzungen für [compose.yaml](https://github.com/crutchcrew/sousvide/blob/main/compose.yaml);
eine Variable, die du dort hinzufügst, landet nur dann im Container, wenn der Service auf sie verweist.

Die Tabellen unten decken jede Variable ab, die
[`config.ts`](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/config.ts) liest.
Die Standardwerte gelten für Installationen aus dem Quellcode, sofern kein abweichender Wert für das
Image angegeben ist. Leere Werte gelten als nicht gesetzt. Eine ungültige Konfiguration verhindert den
Start in Produktion; außerhalb der Produktion wird eine Warnung protokolliert, und für ungültige
Variablen gelten die Standardwerte. Pfade sind relativ zum Arbeitsverzeichnis des Prozesses, sofern sie
nicht absolut sind.

## Speicher und Laufzeit

| Variable                     | Standard                                                              | Zweck und wann du sie ändern solltest                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_DATABASE_PATH`     | `sousvide.db`; Image: `/data/sousvide.db`                             | SQLite-Datei. Ändere sie, um die Datenbank auf persistenten Speicher zu legen. Halte ihre WAL- und SHM-Dateien im selben Verzeichnis.                                                                                                                                                                                                                                  |
| `SOUSVIDE_MIGRATIONS_PATH`   | `src/db/migrations`; Image: `/app/packages/app/src/db/migrations`     | Verzeichnis der Migrationen. Ändere es nur, wenn du die mitgelieferten Migrationsdateien verschiebst.                                                                                                                                                                                                                                                                  |
| `SOUSVIDE_DATA_DIR`          | Verzeichnis, das `SOUSVIDE_DATABASE_PATH` enthält (standardmäßig `.`) | Anwendungsdaten, einschließlich des generierten `auth-secret`. Ändere es, um diese Daten zu verlagern; lege vorher ein beschreibbares Verzeichnis an.                                                                                                                                                                                                                  |
| `SOUSVIDE_BACKUP_DIR`        | `<database directory>/backups`                                        | Datenbankkopien werden etwa alle 24 Stunden (±10 % Jitter) erstellt, solange der Server läuft; die erste eine Minute nach dem Start, wenn noch kein Backup existiert oder das neueste 24 Stunden alt ist. Sie enthalten den Signaturschlüssel nicht; sichere `SOUSVIDE_DATA_DIR` separat. Ändere es für separaten Backup-Speicher; unabhängig von `SOUSVIDE_DATA_DIR`. |
| `SOUSVIDE_IMAGE_CACHE_DIR`   | `<SOUSVIDE_DATA_DIR>/image-cache`                                     | Wo umgewandelte Thumbnails auf der Festplatte zwischengespeichert werden, damit jedes nur einmal abgerufen und neu kodiert wird. Der Cache übersteht Neustarts und darf gelöscht werden. Ändere es, um den Cache auf separaten Speicher zu legen; lege vorher ein beschreibbares Verzeichnis an.                                                                       |
| `SOUSVIDE_IMAGE_CACHE_BYTES` | `536870912` (512 MiB)                                                 | Größenlimit dieses Caches in Bytes, eine positive Ganzzahl. Die am längsten nicht genutzten Thumbnails werden zuerst entfernt. Erhöhe es für große Bibliotheken; verringere es bei kleinen Festplatten.                                                                                                                                                                |
| `SOUSVIDE_HOST`              | Nicht gesetzt; Image: `0.0.0.0`                                       | Adresse, auf der gelauscht wird. Das Image lauscht auf allen Interfaces; aus dem Quellcode lauscht der Server auf `localhost`, sofern das nicht gesetzt ist.                                                                                                                                                                                                           |
| `SOUSVIDE_PORT`              | In der Konfiguration nicht gesetzt; Server und Image: `7676`          | Port, auf dem gelauscht wird, Ganzzahl 1–65535. Ändere ihn für einen anderen lokalen Port; passe auch Port-Mappings und Health-Checks an.                                                                                                                                                                                                                              |
| `NODE_ENV`                   | Nicht gesetzt; Image: `production`                                    | `production` macht eine ungültige Konfiguration fatal. Setze es für Produktionsläufe aus dem Quellcode; es steuert auch den Zugriff auf Metriken.                                                                                                                                                                                                                      |

Das Image bindet an `0.0.0.0`; setze `SOUSVIDE_HOST=127.0.0.1` für einen Server aus dem Quellcode, der nur
lokale Verbindungen annehmen soll.

## Zugang und Authentifizierung

| Variable                        | Standard    | Zweck und wann du sie ändern solltest                                                                                                                                                                                                                                                                                                              |
| ------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ACCESS`               | `private`   | `private` erfordert eine Anmeldung; `public` erlaubt anonymes Stöbern und Abspielen. Ändere es nur, wenn du anonyme Nutzer bedienen willst.                                                                                                                                                                                                        |
| `SOUSVIDE_REGISTRATION`         | `invite`    | `open`, `invite` oder `closed`. Legt fest, wer nach dem ersten Admin Konten anlegen darf.                                                                                                                                                                                                                                                          |
| `SOUSVIDE_ENABLE_INVIDIOUS_API` | `off`       | Optional (`on`/`off`): stellt die Invidious-kompatible API `/api/v1/*` für Yattee, FreeTube und Materialious bereit. Ausgeschaltet antwortet sie mit einem JSON-404. Signierte Medienrouten funktionieren in beiden Fällen. Siehe [Invidious-kompatible API](#invidious-kompatible-api).                                                           |
| `SOUSVIDE_PUBLIC_DOCS`          | `false`     | `true` liefert `/docs`, `/llms.txt` und `/llms-full.txt` an alle aus, auch an abgemeldete Besucher einer privaten Instanz. Andernfalls können nur Admins sie lesen.                                                                                                                                                                                |
| `SOUSVIDE_AUTH_SECRETS`         | Leere Liste | Kommagetrennte Signatur-Secrets mit jeweils mindestens 32 Zeichen. Ist die Variable nicht gesetzt, wird `SOUSVIDE_DATA_DIR/auth-secret` erzeugt und gespeichert. Setze sie für verwaltete Secrets oder Rotation: Das erste signiert, alle verifizieren. Behalte beim Rotieren das bestehende Secret, wenn bestehende Tokens gültig bleiben sollen. |

Unter [Zugang und Konten](../configure/access.md) findest du die Einrichtung des ersten Kontos, Einladungen
und Befehle zur Wiederherstellung, und unter [Endpunkte](endpoints.md#docs), wer die Dokumentation lesen
kann. Halte Signatur-Secrets privat; Datenbank-Backups enthalten `SOUSVIDE_DATA_DIR/auth-secret` nicht,
sichere also sowohl die Datenbank als auch das gesamte Datenverzeichnis.

## Öffentliche URL, Proxys und HTTPS

| Variable                           | Standard      | Zweck und wann du sie ändern solltest                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PUBLIC_ORIGIN`           | Nicht gesetzt | Genaue URL, die der Browser sieht, einschließlich Schema und Nicht-Standard-Port. Hinter einem Reverse Proxy Pflicht, weil Formular-Posts dagegen geprüft werden. Außerdem der Origin der absoluten Links in `/llms.txt`, `/llms-full.txt` und den Markdown-Seiten unter `/docs`, setze ihn also immer, wenn die Instanz unter einem anderen Namen erreicht wird. Verwende einen Origin ohne Pfad und ohne abschließenden Schrägstrich. |
| `SOUSVIDE_TRUST_PROXY`             | Leere Liste   | Kommagetrennte Proxy-IPs oder CIDRs, IPv4 oder IPv6. Nur gelistete verbindende Peers dürfen vertrauenswürdige `X-Forwarded-For`-Adressen für Limits liefern. Setze es auf die Adresse deines Proxys; vertraue keinen fremden Clients.                                                                                                                                                                                                   |
| `SOUSVIDE_TLS_CERT_PATH`           | Nicht gesetzt | PEM-Zertifikatskette für eingebautes HTTPS. Setze es zusammen mit `SOUSVIDE_TLS_KEY_PATH` nur, wenn die App TLS terminiert. Beide Dateien müssen beim Start lesbar sein; starte nach Erneuerungen neu.                                                                                                                                                                                                                                  |
| `SOUSVIDE_TLS_KEY_PATH`            | Nicht gesetzt | Privater PEM-Schlüssel für eingebautes HTTPS. Setze es zusammen mit `SOUSVIDE_TLS_CERT_PATH`.                                                                                                                                                                                                                                                                                                                                           |
| `SOUSVIDE_HTTP_REDIRECT_PORT`      | Nicht gesetzt | Optionaler Listener für einfaches HTTP, der mit 308-Weiterleitungen auf `SOUSVIDE_PUBLIC_ORIGIN` antwortet. Erfordert eingebautes TLS, einen öffentlichen Origin mit `https:` und einen anderen Port als `SOUSVIDE_PORT`; Bereich 1–65535.                                                                                                                                                                                              |
| `SOUSVIDE_HSTS`                    | `on`          | Sendet Strict-Transport-Security über HTTPS (eingebautes TLS oder ein öffentlicher HTTPS-Origin). Setze `off`, wenn dein Proxy den Header bereits sendet.                                                                                                                                                                                                                                                                               |
| `SOUSVIDE_HSTS_MAX_AGE`            | `31536000`    | Gültigkeitsdauer von HSTS in Sekunden, standardmäßig ein Jahr; nicht negativ. Ändere sie, um festzulegen, wie lange Browser HTTPS verlangen.                                                                                                                                                                                                                                                                                            |
| `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS` | `false`       | Setze `true`, um `includeSubDomains` hinzuzufügen, aber nur, wenn jede Subdomain HTTPS nutzt.                                                                                                                                                                                                                                                                                                                                           |

Vollständige Deployment-Beispiele findest du unter [Reverse Proxies und HTTPS](../install/reverse-proxy.md).

## Ankündigung im lokalen Netzwerk (Bonjour)

| Variable                  | Standard   | Zweck und wann ändern                                                                                                                                                                                           |
| ------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ENABLE_BONJOUR` | `off`      | Kündigt die Instanz per IPv4-mDNS an. Setze `on` nur mit einer aus dem LAN erreichbaren HTTP(S)-Adresse als `SOUSVIDE_PUBLIC_ORIGIN`. Der normalisierte TXT-Eintrag `origin=` darf höchstens 255 Bytes belegen. |
| `SOUSVIDE_BONJOUR_NAME`   | `sousvide` | Im LAN angekündigter Name mit 1–63 UTF-8-Bytes. Punkte und Steuerzeichen sind auch bei deaktiviertem Bonjour unzulässig.                                                                                        |

## Limits und Monitoring

| Variable                        | Standard               | Zweck und wann du sie ändern solltest                                                                                                                                                                                                                                                                                                               |
| ------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PROXY_DAILY_BYTES`    | `53687091200` (50 GiB) | Positive Ganzzahl: weitergeleitete Video-Bytes pro Nutzer, oder pro IP bei abgemeldeten Besuchern, pro UTC-Tag. Passe es an dein Bandbreitenbudget an. Die Zähler werden bei einem Neustart zurückgesetzt.                                                                                                                                          |
| `SOUSVIDE_PASSWORD_CONCURRENCY` | `2`                    | Positive Ganzzahl: Passwort-Hashes und -Prüfungen (Anmeldung, Registrierung, Passwortänderung), die gleichzeitig laufen. Jede braucht etwa 64 MiB, damit Anmeldewellen den Speicher nicht erschöpfen können; weitere Versuche warten, und ab mehr als 32 wartenden bekommen sie ein 503 mit `Retry-After`. Erhöhe es auf Hosts mit freiem Speicher. |
| `SOUSVIDE_METRICS_TOKEN`        | Nicht gesetzt          | Mindestens 32 Zeichen. Aktiviert den Zugriff per Bearer-Token auf `/metrics` und detaillierte `/readyz`-Prüfungen. Für Metriken in Produktion erforderlich; nicht gesetzt bedeutet 404 in Produktion und Zugriff nur über Loopback außerhalb der Produktion.                                                                                        |
| `SOUSVIDE_CANARY_WEBHOOK_URL`   | Nicht gesetzt          | Optionale URL. Wenn sich der Status einer Canary-Prüfung ändert, sendet der stündliche Canary per POST einen JSON-Bericht (`check`, `reason`, `at`, `sample`) an sie.                                                                                                                                                                               |

Siehe [Rate- und Größenlimits](../operate/limits.md), [Monitoring](../operate/monitoring.md), [Backups](../operate/backups.md) und [Upgrades](../operate/upgrades.md).

## Ausgehender Proxy für YouTube

| Variable                            | Standard      | Zweck und wann du sie ändern solltest                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_YOUTUBE_PROXY`            | Nicht gesetzt | Absolute `http://`-URL eines HTTP-Proxys, der CONNECT unterstützt, ohne Zugangsdaten, zum Beispiel `http://proxy:3128`. Jede Anfrage an Google- und YouTube-Hosts läuft über ihn. SponsorBlock, Return YouTube Dislike und der AiSList-Download bleiben direkt. Nicht gesetzt: direkte Verbindung.                                                                                                                                |
| `SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` | Nicht gesetzt | Absolute `http://`- oder `https://`-URL ohne Zugangsdaten, an die sousvide einen POST sendet, um eine neue Adresse zu bekommen, wenn YouTube den Bot-Check zeigt oder eine Suche ablehnt, nachdem 15 Minuten lang niemand ein Video geöffnet oder abgespielt hat. Braucht `SOUSVIDE_YOUTUBE_PROXY`. Mindestens 60 Sekunden Abstand, höchstens drei in 30 Minuten. Setze sie nur für einen Proxy, der seine Adresse wechseln kann. |

Die meisten Installationen brauchen keine von beiden. Ein Fehler in einer der beiden stoppt sousvide beim Start, auch außerhalb der Produktion: Es weicht nicht auf eine direkte Verbindung aus. Unter [Betrieb auf einer Cloud-Adresse](../troubleshooting/connectivity.md#betrieb-auf-einer-cloud-adresse) steht, was der Proxy leisten muss und was die Rotation tut.

## SponsorBlock

| Variable                    | Standard                   | Zweck und wann du sie ändern solltest                                                                                                                                                                                                                                                 |
| --------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_SPONSORBLOCK_URL` | `https://sponsor.ajay.app` | Basis-URL des SponsorBlock-Servers, der die Segmente liefert. Lass sie auf deinen eigenen Mirror zeigen oder setze einen leeren Wert, um die Funktion abzuschalten: Die Instanz stellt dann keine Anfragen, und der SponsorBlock-Abschnitt verschwindet aus den Player-Einstellungen. |

Der Server schlägt die Segmente nach; Browser kontaktieren SponsorBlock nie. Nur die ersten vier
Hex-Zeichen des SHA-256 der Video-ID verlassen den Server, ohne Nutzerdaten, und es wird nichts
zurückgesendet. Die Daten von SponsorBlock stehen unter der Lizenz
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), was in den Player-Einstellungen
vermerkt ist.

## YouTube-Dislikes

| Variable                                 | Standard                                              | Zweck und wann du sie ändern solltest                                                                                                                                                                                                                            |
| ---------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_YOUTUBE_DISLIKES_ENABLED`      | `true`                                                | `true` oder `false`. Setze `false`, um Dislike-Zahlen abzuschalten: Die Instanz kontaktiert die Dislike-Quelle dann nie, und die Einstellung Show dislikes verschwindet aus den Kontoeinstellungen.                                                              |
| `SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE` | Nicht gesetzt (`https://returnyoutubedislikeapi.com`) | Basis-URL eines Servers, der `/votes?videoId=` im Format von Return YouTube Dislike beantwortet, etwa ein Caching-Proxy, den du betreibst. Ist sie nicht gesetzt, wird die API von Return YouTube Dislike verwendet. Eine `http(s)`-URL ohne Query und Fragment. |

Der Server schlägt die Zahlen nach; Browser kontaktieren die Dislike-Quelle nie. Nur die Video-ID
verlässt den Server, ohne Nutzerdaten. Die Zahlen sind Schätzungen von
[Return YouTube Dislike](https://returnyoutubedislike.com), und der Dislike-Button funktioniert auch
ohne sie als Bewertung.

## AiSList-Filter

| Variable                  | Standard                                                                                       | Zweck und wann du sie ändern solltest                                                                                                                                                                                                                                           |
| ------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ENABLE_AISLIST` | `on`                                                                                           | `on` oder `off`. Ausgeschaltet lädt die Instanz die Liste nicht herunter und filtert keine Empfehlungen. Eingeschaltet kann jeder Nutzer den Filter unter Settings → Recommendations für sich selbst abschalten.                                                                |
| `SOUSVIDE_AISLIST_URL`    | `https://raw.githubusercontent.com/crutchcrew/sousvide/main/packages/aislist/data/aislist.csv` | URL der Kanalliste, eine CSV mit der Kopfzeile `handle,channelId`. Lass sie auf deine eigene Kopie zeigen, um die Liste selbst zu pflegen. Schlägt der Download fehl, solange die Instanz noch keine Liste hat, initialisiert sie sich mit der Kopie, die dem Release beiliegt. |

[AiSList](https://github.com/Override92/AiSList) ist eine Community-Liste von YouTube-Kanälen, bei denen
bestätigt ist, dass sie KI-generierte Inhalte veröffentlichen. Der Filter hält diese Kanäle nur aus
Empfehlungen heraus: aus dem Startseiten-Feed, ähnlichen Videos, `GET /api/v1/popular` und
`GET /api/v1/trending` sowie aus dem Teil `related` von `GET /api/watch/:id` und `recommendedVideos` von
`GET /api/v1/videos/:id`. Deine Abos, Suchergebnisse, Kanalseiten und direkten Videolinks sind nie
betroffen. Angemeldete Nutzer können den Filter mit **Hide AI-generated channels** unter
Settings → Recommendations für sich selbst abschalten; Anfragen ohne angemeldeten Nutzer folgen der
Einstellung der Instanz.

Die Instanz lädt die Liste etwa einmal täglich herunter. Die Liste im Repository wird täglich durch
einen Pull Request aktualisiert. Sie steht unter der Lizenz
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/): nur für nicht kommerzielle
Nutzung, daher setzen Betreiber kommerzieller Dienste `SOUSVIDE_ENABLE_AISLIST=off`.

## Invidious-kompatible API

`SOUSVIDE_ENABLE_INVIDIOUS_API=on` stellt `/api/v1/*` und das unsignierte DASH-Manifest bereit, das
Invidious-Clients erwarten. Die signierten Medienrouten (`/videoplayback`, `/vi`, `/ggpht`, `/sb`,
signierte Manifeste) werden unabhängig vom Flag ausgeliefert, weil die native API sie nutzt. Die
Endpunkte stehen in der [API-Referenz](api.md#invidious-kompatible-api); die Einrichtung der Clients
unter [Apps verbinden](../use/apps.md).

- **Bandbreite.** Video, HLS/DASH, Untertitel und Bilder werden für jeden Client über diese Instanz
  weitergeleitet. Plane diesen Datenverkehr ein; der öffentliche Modus erlaubt anonymes Abspielen
  innerhalb der bestehenden Proxy-Budgets.
- **Anmeldung.** Clients können `/login`, Basic-Authentifizierung oder ein API-Token nutzen, das unter
  `/authorize_token` autorisiert wurde. Wenn du dein Passwort änderst, werden verbundene Apps abgemeldet.
- **Widerruf von Tokens.** Verwalte und widerrufe Tokens unter Settings → Security → Connected apps.
  Tokens laufen nach 180 Tagen ohne Nutzung ab; eine Zustimmungsanfrage kann mit `expire` (Sekunden ab
  der Autorisierung) einen absoluten Ablaufzeitpunkt festlegen.
- **Einschränkungen im privaten Modus.** Yattee muss Basic-Authentifizierung verwenden
  oder mit einer öffentlichen Instanz arbeiten. Materialious sendet Zugangsdaten nur bei `auth/*` und
  unterstützt Basic nicht, daher schlagen seine lesenden Endpunkte auf privaten Instanzen fehl.
