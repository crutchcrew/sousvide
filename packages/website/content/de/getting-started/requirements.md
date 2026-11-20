---
title: Anforderungen
description: Was eine Instanz an CPU, Arbeitsspeicher, Speicherplatz, Architektur, Laufzeit und Netzwerk braucht.
---

Ein kleiner Haushalt braucht 2 CPU-Kerne, 1 GB RAM und etwa 1 GB Speicherplatz pro Benutzer. Betreib
es mit Docker auf einem Linux-Host (`amd64` oder `arm64`), der ausgehendes IPv4-HTTPS zu YouTube und
seinen Medien-Hosts hat. Die Details und die Begründung folgen.

- **CPU:** Fang für einen kleinen Haushalt mit zwei CPU-Kernen an. Videos werden ohne Transcoding
  weitergeleitet; Importe, Metadaten-Aktualisierungen und Bildverarbeitung brauchen trotzdem CPU.
  Das ist eine Schätzung für die Planung, kein gemessenes Minimum.
- **RAM:** Plane 1 GB für eine kleine Instanz ein, und 2 GB oder mehr, wenn du aus dem Quellcode
  baust oder große Importe machst. Metadaten werden im Arbeitsspeicher zwischengespeichert, daher
  wächst der Verbrauch mit der Aktivität. Das sind Startwerte; beobachte deine Last, bevor du die
  Zahl der Benutzer erhöhst.
- **Speicherplatz:** Plane als Startbudget 1 GB Anwendungsdaten pro Benutzer ein, plus Platz für
  das Image oder den Quellcode-Checkout und die Abhängigkeiten. Das geht von etwa 10.000
  verschiedenen Videos pro Benutzer aus: grob 1 KB pro Video für gemeinsam genutzte Video- und
  Kanal-Metadaten und Indizes, grob 200 Byte pro Playlist-Eintrag und weitere 50 MB für
  Beschreibungen, Watch-Page-JSON, Avatare und Feed-Ereignisse. Das ergibt etwa 60–70 MB Live-Daten.
  Mit Budget für die Live-Datenbank, das WAL, bis zu 11 aufbewahrte tägliche/wöchentliche
  Backup-Kopien und temporäre Arbeit rundet sich das auf etwa 1 GB auf. Diese Schätzung stammt aus
  dem [Datenbankschema](https://github.com/crutchcrew/sousvide/tree/main/packages/app/src/server/db/schema)
  und der [Backup-Aufbewahrung](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/jobs/backup.ts),
  nicht aus einem Benchmark. Gemeinsam genutzte Videos verringern die Summe; lange Beschreibungen,
  große Importe und viele Abos erhöhen sie. Rechne pro Instanz bis zu 512 MiB für den
  Vorschaubild-Cache im Datenverzeichnis dazu; seine Größe und sein Ort sind Einstellungen
  (`SOUSVIDE_IMAGE_CACHE_BYTES`, `SOUSVIDE_IMAGE_CACHE_DIR`, siehe
  [Konfiguration](../reference/environment-variables.md)).
- **Architektur:** Der Release-Workflow veröffentlicht Linux-Images für `amd64` und `arm64`. Nutze
  einen Docker-Host, der Linux-Container auf einer dieser Architekturen ausführen kann. Builds aus
  dem Quellcode brauchen außerdem eine Plattform, die von Bun und den nativen Abhängigkeiten des
  Projekts unterstützt wird.
- **Laufzeit:** Die Container enthalten Bun. Builds aus dem Quellcode nutzen **Bun 1.4.5**, wie in
  [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json) festgelegt. Git
  brauchst du, um den Quellcode zu klonen. Docker-Installationen brauchen Docker Engine und, für
  Compose, das Docker-Compose-Plugin.
- **Netzwerk:** Funktionierendes DNS und ausgehendes HTTPS (TCP 443) zu YouTube und seinen
  Medien-Hosts sind Pflicht. Erlaube `youtube.com` und seine Subdomains, `*.googlevideo.com`
  (einschließlich `manifest.googlevideo.com`) und Bild-Hosts wie `i.ytimg.com`, `*.ggpht.com` und
  `yt3.googleusercontent.com`.
  Die Erzeugung der Playback-Tokens nutzt außerdem Google-Endpunkte wie `www.google.com` und
  `jnn-pa.googleapis.com`. Die Hostnamen für Medien wechseln; wenn du nur einen beobachteten
  Medien-Hostnamen erlaubst, gehen andere Videos kaputt. Sorge für genug Bandbreite für jeden
  gleichzeitigen Stream: Der Server empfängt jeden Stream von YouTube und sendet ihn an den
  Zuschauer.

Videosegmente und über den Proxy geladene Vorschaubilder werden gestreamt, nicht als Videoarchiv
gespeichert. Das Speicherbudget deckt Metadaten, Benutzerdaten und Backups ab; es wächst nicht um
die Größe jedes angesehenen Videos. Halte das Datenverzeichnis privat: Es enthält auch den erzeugten
Signaturschlüssel `auth-secret`.
