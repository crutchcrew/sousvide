---
title: Admin-CLI
description: Die Befehle, die Einladungen erstellen, Benutzer befördern und Passwörter zurücksetzen, aus dem Quellcode und aus dem Docker-Image.
---

Mit der Admin-CLI verwaltest du eine Instanz von der Kommandozeile aus. Sie hat drei Befehle. Sie
arbeitet direkt auf der Datenbank unter `SOUSVIDE_DATABASE_PATH`; den Webserver ruft sie nicht auf.

## Die CLI ausführen

Das Docker-Image enthält `sousvide-admin`. Für den Compose-Dienst aus dem Repository:

```sh
docker compose exec sousvide sousvide-admin <command>
```

Für einen Container namens `sousvide`, der mit `docker run` gestartet wurde:

```sh
docker exec sousvide sousvide-admin <command>
```

Aus dem Quellcode führst du sie in `packages/app` mit derselben Umgebung und demselben
Datenbankpfad wie den Server aus:

```sh
bun run admin -- <command>
```

Befehle im Container übernehmen die Umgebung und das dauerhafte Volume des Containers. Führe die CLI
als Dienstbenutzer aus, damit erzeugte Dateien die richtigen Besitzrechte behalten. Ein falscher
`SOUSVIDE_DATABASE_PATH` kann eine separate, leere Datenbank anlegen. Läufe aus dem Quellcode müssen
für das Zurücksetzen von Passwörtern außerdem dasselbe `SOUSVIDE_DATA_DIR` und dieselben
`SOUSVIDE_AUTH_SECRETS` wie der Server nutzen.

Ohne Befehl oder mit einem unbekannten gibt die CLI ihre Hilfe aus und beendet sich mit Status 1.
Mit Status 1 beendet sie sich außerdem, wenn ein Benutzer nicht existiert oder kein Benutzername
angegeben ist.

## create-invite

```sh
sousvide-admin create-invite
sousvide-admin create-invite --link
```

Gibt einen einmalig nutzbaren, sechsbuchstabigen Einladungscode aus, der 72 Stunden gültig ist. Der
Code wird einmal angezeigt; gespeichert wird nur ein schlüsselbasierter Hash. Höchstens 20
Einladungen können gleichzeitig aktiv sein; der Befehl schlägt fehl, wenn so viele unbenutzt und
nicht abgelaufen sind. Gib den Code privat an die Person weiter, die sich registriert und ihn auf der
Registrierungsseite eingibt. `--link` gibt stattdessen den Registrierungslink mit dem Code aus (zum
Beispiel `https://sousvide.example/signup?invitation=ABCDEF`); dafür braucht es
`SOUSVIDE_PUBLIC_ORIGIN`. Erstelle einen neuen Code, wenn einer abläuft oder benutzt wurde.
Einladungen spielen eine Rolle, wenn `SOUSVIDE_REGISTRATION` auf `invite` steht, dem Standard.

Der Befehl braucht das Auth-Secret der Instanz, `SOUSVIDE_AUTH_SECRETS` oder die Datei `auth-secret`
in `SOUSVIDE_DATA_DIR`, weil der Hash mit ihm als Schlüssel gebildet wird. Ohne eines beendet er sich mit Status
1, statt ein Secret anzulegen, das der Server nicht kennen würde. Siehe
[Zugriff und Konten](../configure/access.md#einladungen-und-die-admin-cli).

## promote

```sh
sousvide-admin promote <username>
```

Macht einen bestehenden Benutzer zum Admin. Ein laufender Server bemerkt das innerhalb von fünf
Minuten.

## reset-password

```sh
sousvide-admin reset-password <username>
```

Setzt ein zufälliges temporäres Passwort, gibt es aus und widerruft alle Sitzungen und API-Tokens
(verbundene Apps) dieses Benutzers. Schick das Passwort privat und lass den Benutzer es nach der
Anmeldung ändern. Ein laufender Server akzeptiert ein Access-Token, das er schon ausgestellt hat,
noch bis zu zehn Minuten lang, sodass ein angemeldeter Browser abgemeldet wird, wenn dieses Token
abläuft; außerdem schließt er eine TV-Anmeldung ab, die der Benutzer in den letzten zehn Minuten
bestätigt hat, und akzeptiert ein zwischengespeichertes API-Token oder Passwort noch bis zu fünf
Minuten lang. Starte den Server neu, um das sofort zu beenden. Eine Wiederherstellung per E-Mail
gibt es nicht.

## Benutzernamen

Benutzernamen, die an `promote` und `reset-password` übergeben werden, werden von Leerzeichen am
Rand befreit und in Kleinbuchstaben umgewandelt.

## Siehe auch

- [Zugriff und Konten](../configure/access.md): Registrierungsmodi und der erste Admin.
- [Umgebungsvariablen](environment-variables.md): `SOUSVIDE_DATABASE_PATH`, `SOUSVIDE_DATA_DIR` und
  `SOUSVIDE_AUTH_SECRETS`.
