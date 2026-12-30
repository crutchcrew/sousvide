---
title: Einstellungen
description: Einstellungen für Profil, Darstellung, Player, Sicherheit, Daten, Empfehlungen und ausgeblendete Inhalte.
---

Öffne **Settings** über das Benutzermenü in der Kopfzeile. Es hat sieben Tabs. Darstellung und
Empfehlungen werden gespeichert, sobald du sie änderst; die anderen Formulare haben eine
Speichern-Schaltfläche.

## Profil

Lege deinen Anzeigenamen und eine optionale E-Mail-Adresse fest. Zum Profil gehört außerdem dein
Avatar:

- Lade ein Bild hoch (JPEG, PNG, WebP, GIF oder AVIF). Der Server kodiert es neu als WebP, und
  Uploads sind auf 2 MiB begrenzt.
- Oder importiere dein Gravatar. Wenn du dich mit einer E-Mail-Adresse registrierst, sucht der
  Server einmal nach einem Gravatar. Ohne Bild stehen deine Initialen an seiner Stelle.

## Darstellung

- **Theme**: system, light oder dark. System folgt deinem Gerät.

Die Auswahl gilt sofort und wird in deinem Konto und in einem Cookie gespeichert, sodass auch Seiten
ohne Anmeldung dazu passen.

## Player

- **Send playback diagnostics**: standardmäßig aus. Siehe
  [Probleme bei der Wiedergabe](../troubleshooting/playback.md#wiedergabe-diagnosen-senden).
- **Arrow key skip**: wie weit die linke und rechte Pfeiltaste und ein Doppeltippen auf eine der
  beiden Seiten des Videos springen, von 5 bis 60 Sekunden in Schritten von 5.
  Der Standard ist 10.
- **Keyboard shortcuts**: standardmäßig an. Schaltet die Buchstaben-, Ziffern- und Satzzeichentasten
  auf der Wiedergabeseite ein oder aus. Leertaste, Esc, Home, End und die Pfeiltasten sind davon
  nicht betroffen. Siehe [Player-Steuerung](watching.md#player-steuerung).
- **Preferred quality**: Auto, eine Auflösung von 144p bis 2160p oder Max. Der Standard ist Auto.
- **Preferred quality on cellular**: dieselben Optionen, genutzt bei einer Mobilfunkverbindung.
- **Minimum offered quality**: die niedrigste Auflösung von 144p bis 2160p, die der Player anbietet.
  Der Standard ist 144p.
- **Show dislikes**: standardmäßig an. Zeigt die geschätzte Dislike-Zahl von Return YouTube Dislike
  neben der Dislike-Schaltfläche. Siehe [Dislike-Zahlen](watching.md#dislike-zahlen).
- **SponsorBlock**: ein Schalter, um Segmente zu nutzen, ein Schalter
  **Show segments only on hover** (standardmäßig aus; auf einem Touchscreen sind die Segmente immer
  dann zu sehen, wenn auch die Steuerung des Players eingeblendet ist) und zwei Checkboxen pro
  Kategorie: **Segment** und **Skip button**. Standardmäßig ist nur die Überspringen-Schaltfläche an,
  und zwar für Sponsoren, Pausen und Intros, Endcards und Abspann, Nicht-Musik-Abschnitte und
  Exclusive Access. Nichts wird automatisch übersprungen. Siehe [SponsorBlock](watching.md#sponsorblock).

Wähle **Save player settings**, um deine Änderungen zu behalten.

## Sicherheit

Ändere dein Passwort (mindestens 8 Zeichen) oder lösche dein Konto. Wenn du dein Passwort änderst,
werden deine anderen Browser und jede verbundene App abgemeldet. Wenn auf der Instanz die
Invidious-kompatible API eingeschaltet ist, listet **Connected apps** die Apps, die du mit einem
Token angemeldet hast; widerrufe eines, um die App abzumelden (siehe [Apps verbinden](apps.md)).

Wenn du ein Konto löschst, werden deine Abos, Playlists, Playlist-Videos, dein Verlauf und deine
Likes dauerhaft entfernt. Der letzte Admin kann sein Konto nicht löschen; befördere zuerst einen
anderen Benutzer.

## Daten

Importiere Abos, Playlists und Wiedergabeverlauf aus Google Takeout, TubeHaus, Invidious, NewPipe, FreeTube
oder einer OPML-Datei. Siehe [Deine Daten importieren](subscriptions.md#deine-daten-importieren).

**Download backup** speichert deine ganze Bibliothek außer Abo-Gruppen in einer Datei, die du wieder importieren
kannst. Siehe [Deine Bibliothek sichern](library.md#deine-bibliothek-sichern).

Derselbe Abschnitt erstellt auch eine Datei für eine andere App. Siehe [In eine andere App
exportieren](library.md#in-eine-andere-app-exportieren).

## Empfehlungen

Wähle, welche Arten von Videos in deinen Empfehlungen auftauchen dürfen: VODs (vergangene
Livestreams), Livestreams und Stations (24/7-Streams). VODs und Stations sind standardmäßig an,
Livestreams sind aus. Sind VODs aus, verschwinden auch die VODs deiner Abos aus dem
Startseiten-Feed; die Seite **Live** listet sie weiterhin unter **Past streams**.

Unter **History** entscheiden **Watch History** und **Video watch progress**, ob die Videos, die du
schaust, und deine Position darin gespeichert werden. Beide sind standardmäßig an. Mit **Watch
History** hält der Startseiten-Feed außerdem fest, welche Videos er dir gezeigt hat und welche du
geöffnet hast, und passt damit deine Empfehlungen an; diese Einträge werden nach 30 Tagen gelöscht.
Schaltest du den Verlauf aus, wird beides nicht mehr gespeichert, und was schon da ist, bleibt.
Empfehlungen erscheinen weiter, und **Not interested** und **Don't recommend channel** wirken weiter,
aber aus dem, was der Feed dir zeigt und was du öffnest, lernt er nichts Neues. Löschst du den
Verlauf auf der Seite History, werden dein Wiedergabeverlauf und die Einträge des Startseiten-Feeds
gelöscht; Zahlen, die schon in die anonymen Tagessummen der Instanz eingeflossen sind, bleiben.

Wenn die Instanz die [AiSList](../reference/environment-variables.md#aislist-filter) nutzt, hält
**Hide AI-generated channels** Kanäle von dieser Community-Liste mit KI-generierten Inhalten aus
deinen Empfehlungen heraus. Das ist standardmäßig an; schalte es aus, um sie wieder zu sehen. Die
Checkbox wird nicht angezeigt, wenn die AiSList auf der Instanz abgeschaltet ist.

**Search suggestions** schlägt Suchanfragen vor, während du in den Suchfeldern der Seite tippst. Das
ist standardmäßig an. Der Server sendet dann die unfertige Suchanfrage an YouTube, und dein Browser
kontaktiert nur den Server; ein eingefügter YouTube-Link oder eine Adresse, die mit `http://` oder
`https://` beginnt, wird nicht gesendet, jede andere Adresse schon. Schalte es aus, damit vor dem
Absenden der Suche nichts gesendet wird. Auf einer öffentlichen Instanz haben Besucher ohne
Anmeldung dieselbe Checkbox unten auf jeder Seite; ihre Wahl bleibt in ihrem Browser gespeichert.

Dieser Tab listet außerdem die Kanäle und Videos, die sousvide dir nicht empfehlen soll, jeweils mit
einer Aktion **Allow**.

## Ausgeblendete Inhalte

Ausgeblendete Kanäle und Videos, jeweils mit einer Aktion, um sie zurückzuholen. Siehe
[ausgeblendete Inhalte](library.md#ausgeblendete-inhalte).
