---
title: Checkliste für öffentliche Instanzen
sidebarLabel: Öffentliche Instanz
description: Was du einstellen und prüfen solltest, bevor eine Instanz aus dem Internet erreichbar ist.
---

Arbeite diese Liste ab, bevor du eine Instanz freigibst. Jeder Punkt verlinkt auf die Seite mit den
Details.

## Bevor sie erreichbar ist

1. **Leg den ersten Admin an.** Das erste Konto auf einer leeren Instanz wird Admin, selbst wenn die
   Registrierung geschlossen ist. Registriere dich, solange nur du den Dienst erreichen kannst.
   Siehe [Zugriff und Konten](access.md#registrierung-und-der-erste-admin).
2. **Wähle den Zugriffsmodus.** `SOUSVIDE_ACCESS=private` (der Standard) verlangt eine Anmeldung.
   Nutze `public` nur, wenn du wirklich anonyme Besucher bedienen willst: Öffentliche Wiedergabe
   leitet Video über die IP und die Bandbreite deines Servers. Siehe
   [Zugriffsmodi](access.md#zugangsmodi).
3. **Wähle den Registrierungsmodus.** Nimm am besten `SOUSVIDE_REGISTRATION=invite` (der Standard).
   Einladungen erstellst du mit der [Admin-CLI](../reference/admin-cli.md#create-invite).
4. **Nutze HTTPS.** Terminiere TLS in einem Reverse Proxy oder mit den eingebauten TLS-Optionen.
   Siehe [Reverse Proxys und HTTPS](../install/reverse-proxy.md).
5. **Setze die öffentliche URL.** Setze `SOUSVIDE_PUBLIC_ORIGIN` auf die exakte HTTPS-URL, die
   Browser nutzen, ohne Pfad und ohne abschließenden Schrägstrich. Formular-Posts werden dagegen
   geprüft.
6. **Vertrau nur deinem Proxy.** Setze `SOUSVIDE_TRUST_PROXY` auf die verbindenden IPs oder CIDRs des
   Proxys und leite `Host`, `X-Forwarded-Proto` und `X-Forwarded-For` weiter. Rate-Limits nutzen die
   Client-IP, die auf diese Weise ermittelt wird. Siehe
   [Öffentliche URL, Proxys und HTTPS](../reference/environment-variables.md#öffentliche-url-proxys-und-https).
7. **Prüfe HSTS.** Der Server sendet über HTTPS standardmäßig `Strict-Transport-Security`
   (`SOUSVIDE_HSTS=on`, ein Jahr). Setze `SOUSVIDE_HSTS=off`, wenn dein Proxy den Header schon sendet,
   und `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS=true` nur, wenn jede Subdomain HTTPS nutzt.

## Limits und Bandbreite

Rate-Limits und tägliche Relay-Budgets gelten für jede Instanz. Gleich sie mit deiner Bandbreite ab:
`SOUSVIDE_PROXY_DAILY_BYTES` legt die weitergeleiteten Video-Bytes pro Benutzer fest, oder pro IP für
Abgemeldete, jeweils pro UTC-Tag. Siehe [Rate- und Größenlimits](../operate/limits.md). Um
missbräuchliche Anmeldeversuche zu sperren, nutze den
[fail2ban-Filter](../operate/monitoring.md#fehlgeschlagene-anmeldungen-und-fail2ban).

## Geheimnisse und Daten

- Halte das Daten-Volume und die Backups privat. Mit dem erzeugten `auth-secret` in
  `SOUSVIDE_DATA_DIR` lassen sich Sitzungen fälschen, und Datenbank-Backups enthalten es nicht.
- Führe das Image als seinen standardmäßigen Nicht-root-Benutzer aus.
- Wie du Signaturschlüssel rotierst, steht unter
  [Betrieb im Internet](../install/reverse-proxy.md#betrieb-im-internet).
- Setze `SOUSVIDE_METRICS_TOKEN` (mindestens 32 Zeichen), wenn du Metriken brauchst, oder blockiere
  `/metrics` am Proxy. Ohne Token liefert `/metrics` im Produktivbetrieb 404. Siehe
  [Monitoring](../operate/monitoring.md).

## Dokumentation auf der Instanz

Jede Instanz liefert ihre eigene Dokumentation unter `/docs` aus. Standardmäßig steht sie
Administratoren zur Verfügung. Setze `SOUSVIDE_PUBLIC_DOCS=true`, um sie für alle verfügbar zu
machen, auch für abgemeldete Besucher und auch auf einer privaten Instanz. Das ist unabhängig von
`SOUSVIDE_ACCESS`; der Rest der Instanz bleibt geschützt. Siehe
[Zugriff und Konten](access.md#zugriff-auf-die-dokumentation) und [Endpunkte](../reference/endpoints.md#docs).

## Wenn sie läuft

- Führe die Prüfungen aus [Das Deployment prüfen](../install/reverse-proxy.md#deployment-überprüfen)
  durch.
- Richte [Backups](../operate/backups.md) ein und teste eine Wiederherstellung.
- Lies [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md), damit du weißt,
  wie du Sicherheitslücken meldest.
