---
title: Zugang und Konten
description: Lege fest, wer stöbern und wer sich registrieren darf, erstelle Einladungen und verwalte Admins über die Kommandozeile.
---

Zugang und Registrierung sind zwei getrennte Einstellungen. Starte den Dienst neu, nachdem du eine davon
geändert hast. Unter [Umgebungsvariablen](../reference/environment-variables.md) steht, wie du Umgebungsvariablen übergibst.

## Zugangsmodi

| `SOUSVIDE_ACCESS`    | Verhalten                                                                                                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private` (Standard) | Stöbern und Abspielen erfordern eine Anmeldung. Anmeldung, Registrierung, Health-Checks und statische Assets bleiben erreichbar; signierte AirPlay-URLs bringen ihre eigenen Zugangsdaten mit. |
| `public`             | Besucher können ohne Konto stöbern und Videos ansehen. Persönliche Daten und Kontoänderungen erfordern weiterhin eine Anmeldung.                                                               |

Im privaten Modus werden anonyme Seitenbesucher zur Anmeldung umgeleitet, und geschützte APIs,
Player- und Bildanfragen antworten mit 401. Im öffentlichen Modus verlinken die Like- und Abo-Buttons
abgemeldeter Besucher auf die Anmeldung. Anonymes Abspielen erfordert kurzlebige signierte Tickets, die
eine Watch-Seite ausstellt, sodass ein abgemeldeter Besucher nur Videos abspielen kann, die er auf der
Instanz geöffnet hat.

Im öffentlichen Modus wird Video für anonyme Besucher über deinen Server weitergeleitet. Plane die
Bandbreite und die [Rate-Limits](../operate/limits.md) dafür ein. Eine private Playlist bleibt in beiden
Modi privat; öffentliche und nicht gelistete Playlists erlauben anonyme Zuschauer nur im öffentlichen Modus.

## Zugriff auf die Dokumentation

Die Instanzdokumentation unter `/docs` hat einen eigenen Schalter, `SOUSVIDE_PUBLIC_DOCS`, unabhängig vom Zugangsmodus.
Standardmäßig können nur Admins sie lesen, selbst auf einer `public`-Instanz: Abgemeldete Besucher werden zur
Anmeldung geschickt, und angemeldete Nutzer ohne Adminrechte bekommen ein 404. Mit `SOUSVIDE_PUBLIC_DOCS=true` kann jeder
`/docs`, `/llms.txt` und `/llms-full.txt` lesen, auch abgemeldet, und sonst wird nichts geöffnet. Siehe
[Endpunkte](../reference/endpoints.md#docs).

## Registrierung und der erste Admin

| `SOUSVIDE_REGISTRATION` | Verhalten nach dem ersten Konto                                                   |
| ----------------------- | --------------------------------------------------------------------------------- |
| `open`                  | Jeder kann sich registrieren.                                                     |
| `invite` (Standard)     | Die Registrierung erfordert einen unbenutzten, nicht abgelaufenen Einladungscode. |
| `closed`                | Neue Registrierungen sind deaktiviert, auch Registrierungen mit Einladung.        |

Auf einer leeren Instanz kann sich das erste Konto **in jedem Registrierungsmodus ohne Einladung**
registrieren, auch bei `closed`, und wird zum Admin. Halte den Server nur für dich erreichbar, bis du
`/signup` geöffnet und dieses Konto angelegt hast. Mach ihn danach mit der
[Anleitung zum Reverse Proxy](../install/reverse-proxy.md) erreichbar.

## Einladungen und die Admin-CLI

Einladungen sind Codes aus sechs Buchstaben (die Buchstaben `A–Z` ohne `I` und `O`; Groß- und Kleinschreibung
spielt keine Rolle). Jeder Code ist nur einmal verwendbar, läuft nach 72 Stunden ab und wird nur als
Keyed Hash gespeichert (HMAC-SHA-256 mit einem Schlüssel, der aus deinem Auth-Secret abgeleitet ist),
sodass sich mit einer Kopie der Datenbank keine Codes erraten lassen. Höchstens 20 Einladungen können
gleichzeitig aktiv sein; warte, bis eine benutzt wurde oder abgelaufen ist, bevor du weitere erstellst.
Gib den ausgegebenen Code privat an die Person weiter, die sich registriert und ihn auf der
Registrierungsseite eingibt oder den Link öffnet. Erstelle einen neuen Code, wenn einer abläuft oder
benutzt wurde.

Sechs Buchstaben sind viel leichter zu erraten als ein 128-Bit-Token, deshalb tragen die Limits den
Schutz. Das Prüfen eines Codes und das Registrieren mit einem Code teilen sich ein Budget von 5 Versuchen
pro Client-Adresse, das mit 10 pro Stunde wieder aufgefüllt wird, und die ganze Instanz akzeptiert
höchstens 100 Versuche mit sechsstelligen Codes pro Stunde. Diese Obergrenze stoppt jemanden, der über
viele Adressen verteilt rät, bedeutet aber auch, dass jemand, der sie ausschöpft, Registrierungen per
Einladung für bis zu eine Stunde lahmlegen kann (der Server protokolliert eine Warnung, wenn sie greift).
Bestehende Nutzer, offene Registrierung und das erste Konto sind nicht betroffen. Diese Limits liegen im
Speicher, ein Neustart setzt sie also zurück. Siehe [Rate- und Größenlimits](../operate/limits.md).

Einladungen werden mit dem Auth-Secret der Instanz als Schlüssel gehasht, daher braucht die Admin-CLI dieselben
`SOUSVIDE_AUTH_SECRETS` oder dasselbe `SOUSVIDE_DATA_DIR` mit `auth-secret` wie der laufende Server. Ohne
eines davon verweigert sie das Erstellen einer Einladung, statt ein Secret zu erzeugen, das der Server
nicht kennen würde.

Wenn du von der generierten Datei `auth-secret` auf `SOUSVIDE_AUTH_SECRETS` umsteigst oder die Secrets
rotierst, behalte das alte Secret in der Liste `SOUSVIDE_AUTH_SECRETS` (hinter dem neuen, das signiert),
solange damit erstellte Einladungen oder Sitzungen gültig bleiben müssen: unbenutzte sechsstellige
Einladungen bis zu 72 Stunden, angemeldete Sitzungen bis zu ihrem Ablauf. Ohne das alte Secret
funktionieren sie nicht mehr. Lies das Secret selbst aus der Datei und füge es nicht in Tickets, Logs
oder die Shell-History ein.

Für den Compose-Service aus dem Repository:

```sh
docker compose exec sousvide sousvide-admin create-invite
docker compose exec sousvide sousvide-admin promote alice
docker compose exec sousvide sousvide-admin reset-password alice
```

Für einen Container namens `sousvide`, der mit `docker run` gestartet wurde:

```sh
docker exec sousvide sousvide-admin create-invite
docker exec sousvide sousvide-admin promote alice
docker exec sousvide sousvide-admin reset-password alice
```

Aus dem Quellcode führst du die Befehle in `packages/app` mit derselben Umgebung und demselben
Datenbankpfad wie der Server aus:

```sh
bun run admin -- create-invite
bun run admin -- promote alice
bun run admin -- reset-password alice
```

`promote` macht einen bestehenden Nutzer zum Admin. Der laufende Server bemerkt das innerhalb von fünf
Minuten. `reset-password` gibt ein zufälliges temporäres Passwort aus und widerruft alle Sitzungen und
API-Tokens (verbundene Apps) dieses Nutzers. Schick das Passwort privat und lass den Nutzer es nach der
Anmeldung ändern. Ein laufender Server akzeptiert ein bereits ausgestelltes Access-Token noch bis zu zehn
Minuten lang, sodass ein angemeldeter Browser abgemeldet wird, wenn dieses Token abläuft; außerdem schließt
er eine TV-Anmeldung ab, die der Nutzer in den letzten zehn Minuten bestätigt hat, und akzeptiert ein
zwischengespeichertes API-Token oder Passwort bis zu fünf Minuten lang. Starte den Server neu, um all das
sofort zu beenden. Eine Wiederherstellung per E-Mail gibt es nicht. An diese Befehle übergebene
Nutzernamen werden getrimmt und in Kleinbuchstaben umgewandelt.

Die CLI arbeitet direkt auf `SOUSVIDE_DATABASE_PATH`; sie ruft nicht den Webserver auf. Ein falscher
Datenbankpfad kann eine separate, leere Datenbank anlegen. Läufe aus dem Quellcode müssen für das
Zurücksetzen von Passwörtern außerdem dasselbe `SOUSVIDE_DATA_DIR` und dieselben `SOUSVIDE_AUTH_SECRETS`
wie der Server verwenden. Exec-Befehle im Container erben die Umgebung und das persistente Volume des
Containers. Führe die CLI als Service-Nutzer aus, damit erzeugte Dateien die richtigen Besitzrechte behalten.

Der letzte Admin kann sein Konto nicht löschen; mach zuerst einen anderen Nutzer zum Admin.
