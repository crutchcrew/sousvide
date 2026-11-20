---
title: Lista kontrolna instancji publicznej
sidebarLabel: Instancja publiczna
description: Co ustawić i sprawdzić, zanim instancja stanie się dostępna z internetu.
---

Przejdź przez tę listę, zanim wystawisz instancję. Każdy punkt prowadzi do strony ze szczegółami.

## Zanim stanie się dostępna

1. **Załóż pierwsze konto administratora.** Pierwsze konto na pustej instancji zostaje kontem
   administratora, nawet gdy rejestracja jest zamknięta. Zarejestruj się, dopóki usługa jest dostępna
   tylko dla ciebie. Zobacz [dostęp i konta](access.md#rejestracja-i-pierwszy-administrator).
2. **Wybierz tryb dostępu.** `SOUSVIDE_ACCESS=private` (domyślnie) wymaga zalogowania. Używaj
   `public` tylko wtedy, gdy chcesz obsługiwać anonimowych gości: publiczne odtwarzanie przekazuje
   wideo przez adres IP i łącze twojego serwera. Zobacz [tryby dostępu](access.md#tryby-dostępu).
3. **Wybierz tryb rejestracji.** Najlepiej `SOUSVIDE_REGISTRATION=invite` (domyślnie). Twórz
   zaproszenia za pomocą [CLI administratora](../reference/admin-cli.md#create-invite).
4. **Używaj HTTPS.** Terminuj TLS w reverse proxy albo za pomocą wbudowanych opcji TLS. Zobacz
   [reverse proxy i HTTPS](../install/reverse-proxy.md).
5. **Ustaw publiczny URL.** Ustaw `SOUSVIDE_PUBLIC_ORIGIN` na dokładny URL HTTPS, którego używają
   przeglądarki, bez ścieżki i końcowego ukośnika. Wysyłane formularze są z nim porównywane.
6. **Ufaj tylko swojemu proxy.** Ustaw `SOUSVIDE_TRUST_PROXY` na łączące się adresy IP lub zakresy
   CIDR proxy i przekazuj nagłówki `Host`, `X-Forwarded-Proto` i `X-Forwarded-For`. Limity liczby
   żądań używają ustalonego w ten sposób adresu IP klienta.
   Zobacz [publiczny URL, proxy i HTTPS](../reference/environment-variables.md#publiczny-url-proxy-i-https).
7. **Sprawdź HSTS.** Serwer domyślnie wysyła `Strict-Transport-Security` przez HTTPS
   (`SOUSVIDE_HSTS=on`, jeden rok). Ustaw `SOUSVIDE_HSTS=off`, jeśli twoje proxy już go wysyła,
   a `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS=true` tylko wtedy, gdy każda subdomena używa HTTPS.

## Limity i przepustowość

Limity liczby żądań i dzienne budżety przekazywania obowiązują na każdej instancji. Porównaj je
z przepustowością swojego łącza: `SOUSVIDE_PROXY_DAILY_BYTES` ustala liczbę bajtów przekazywanego
wideo na użytkownika (albo na adres IP, gdy ktoś nie jest zalogowany) na dobę UTC.
Zobacz [limity liczby żądań i rozmiaru](../operate/limits.md). Aby blokować nadużycia przy
logowaniu, użyj [filtra fail2ban](../operate/monitoring.md#nieudane-logowania-i-fail2ban).

## Sekrety i dane

- Wolumen danych i kopie zapasowe muszą pozostać prywatne. Wygenerowany `auth-secret`
  w `SOUSVIDE_DATA_DIR` pozwala sfałszować sesje, a kopie zapasowe bazy danych go nie zawierają.
- Uruchamiaj obraz jako jego domyślny użytkownik bez uprawnień roota.
- Aby zrotować klucze podpisujące, zobacz [działanie w internecie](../install/reverse-proxy.md#udostępnianie-w-internecie).
- Ustaw `SOUSVIDE_METRICS_TOKEN` (co najmniej 32 znaki), jeśli potrzebujesz metryk, albo zablokuj
  `/metrics` na proxy. Bez tokenu `/metrics` zwraca w produkcji 404. Zobacz
  [monitorowanie](../operate/monitoring.md).

## Dokumentacja na instancji

Każda instancja serwuje własną dokumentację pod `/docs`. Domyślnie jest dostępna dla administratorów.
Ustaw `SOUSVIDE_PUBLIC_DOCS=true`, aby udostępnić ją wszystkim, także niezalogowanym gościom, nawet na
prywatnej instancji. Jest to niezależne od `SOUSVIDE_ACCESS`; reszta instancji pozostaje chroniona.
Zobacz [dostęp i konta](access.md#dostęp-do-dokumentacji) oraz [endpointy](../reference/endpoints.md#docs).

## Po uruchomieniu

- Wykonaj kontrole opisane w [weryfikacji wdrożenia](../install/reverse-proxy.md#sprawdzenie-wdrożenia).
- Skonfiguruj [kopie zapasowe](../operate/backups.md) i przetestuj przywracanie.
- Przeczytaj [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md), żeby
  wiedzieć, jak zgłaszać podatności.
