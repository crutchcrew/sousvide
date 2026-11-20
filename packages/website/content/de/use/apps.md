---
title: Apps verbinden
description: Nutze Invidious-Apps wie Yattee, Clipious und FreeTube mit deiner Instanz über die optionale Invidious-kompatible API.
---

sousvide hat noch keine eigene App für Mobilgeräte oder Fernseher; native Apps für iOS und tvOS sind
geplant. Bis dahin können Apps, die für [Invidious](https://invidious.io) geschrieben wurden, deine
Instanz nutzen: Sie kann die Invidious-API beantworten, die diese Apps sprechen, und die Apps streamen
Videos über deinen Server, genau wie die Web-App.

## Die API einschalten

Die Invidious-kompatible API ist standardmäßig aus. Ein Administrator schaltet sie mit
`SOUSVIDE_ENABLE_INVIDIOUS_API=on` ein (siehe
[Konfiguration](../reference/environment-variables.md#invidious-kompatible-api)). Mit der
Compose-Datei aus dem Repository trägst du sie unter `environment` des Dienstes ein:

```yaml
services:
  sousvide:
    environment:
      SOUSVIDE_ENABLE_INVIDIOUS_API: 'on'
```

Erstelle den Container danach neu, denn ein einfacher Neustart behält die alte Umgebung, warte, bis er
als healthy gemeldet wird, und prüfe, ob die API antwortet:

```sh
docker compose up -d --wait && curl -fsS https://sousvide.example.com/api/v1/stats
```

Ist die API eingeschaltet, gibt `curl` ein kurzes JSON-Dokument mit `"branch":"sousvide"` aus; ist sie
aus, schlägt es mit 404 fehl. Mit `docker run` fügst du `-e SOUSVIDE_ENABLE_INVIDIOUS_API=on` hinzu und
erstellst den Container auf dieselbe Weise neu.

Bevor du sie einschaltest, solltest du Folgendes wissen:

- **Jedes Byte läuft über deinen Server.** Video, Untertitel und Vorschaubilder werden für jede App
  weitergeleitet, genau wie für Browser, also plane die Bandbreite ein.
- **Sie richtet sich nach deinem Zugriffsmodus.** Auf einer privaten Instanz muss sich eine App mit
  einem sousvide-Konto anmelden. Auf einer öffentlichen kann sie ohne Anmeldung surfen und abspielen,
  innerhalb der üblichen [Limits](../operate/limits.md).
- **Nicht jedes Video läuft in einer App.** Apps brauchen die direkten Videoformate, die die
  Invidious-API beschreibt. Ein Video, das YouTube nur über SABR anbietet, mit dem der Web-Player
  umgehen kann, schlägt in einer App mit „No playable direct formats“ fehl; öffne es stattdessen im
  Browser. Livestreams können auf dieselbe Weise fehlschlagen; liefert die API für einen davon eine
  HLS-URL, spielen Apps mit HLS-Unterstützung ihn ab.

## Eine App einrichten

Nutze die Adresse, die du im Browser öffnest, etwa `https://sousvide.example.com`.

| App          | Wo                                                                 | Hinweise                                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Yattee       | Locations, Add Location, Invidious, dann die URL der Instanz       | Auf einer privaten Instanz trägst du deinen sousvide-Benutzernamen und dein Passwort ein (Basic-Authentifizierung).                                                        |
| Clipious     | Settings, Servers, Add server, dann die URL der Instanz            | Nutze auf einer privaten Instanz Basic-Authentifizierung mit deinem sousvide-Benutzernamen und Passwort; eine reine Token-Anmeldung kann eine private Instanz nicht lesen. |
| FreeTube     | Settings, General, API: Backend Invidious, dann die URL            | Funktioniert mit privaten Instanzen über Basic-Authentifizierung.                                                                                                          |
| Materialious | Die Invidious-Instanz in seiner Umgebung oder seinen Einstellungen | Nur öffentliche Instanzen: Es sendet Zugangsdaten nur, wenn es die eigenen Daten deines Kontos liest.                                                                      |
| LibRedirect  | YouTube-Dienst, Invidious, dann die URL als eigene Instanz         | Leitet YouTube-Links auf die eigenen Seiten von sousvide; funktioniert mit und ohne eingeschaltete API.                                                                    |

## Verbundene Apps verwalten

Wenn die API eingeschaltet ist, listet **Settings → Security → Connected apps** die Apps, die du mit
einem Token angemeldet hast, jeweils mit dem Zeitpunkt der letzten Nutzung. Widerrufe dort eines, um
die App abzumelden. Tokens laufen außerdem nach 180 Tagen ohne Nutzung ab, und wenn du dein Passwort
änderst, wird jede verbundene App abgemeldet. Apps mit Basic-Authentifizierung senden stattdessen
bei jeder Anfrage dein Passwort mit und erscheinen deshalb nicht in der Liste; wenn du dein Passwort
änderst, werden auch sie abgemeldet.

## Was funktioniert

Apps können suchen, Kanäle, Playlists, Kommentare und Trends öffnen, Videos und Livestreams abspielen
und, wenn sie angemeldet sind, deine Abos, Playlists und deinen Wiedergabeverlauf lesen und ändern.
Ein paar Invidious-Funktionen werden bewusst nicht bereitgestellt, etwa die Synchronisierung von
Einstellungen und der Datenexport; die [API-Referenz](../reference/api.md#invidious-kompatible-api)
listet jeden Endpunkt auf und wie er sich von Invidious unterscheidet.
