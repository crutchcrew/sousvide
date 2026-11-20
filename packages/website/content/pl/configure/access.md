---
title: Dostęp i konta
description: Wybierz, kto może przeglądać instancję i kto może się rejestrować, twórz zaproszenia i zarządzaj administratorami z wiersza poleceń.
---

Dostęp i rejestracja to osobne ustawienia. Po zmianie któregokolwiek z nich zrestartuj usługę. Jak przekazywać
zmienne środowiskowe, opisują [zmienne środowiskowe](../reference/environment-variables.md).

## Tryby dostępu

| `SOUSVIDE_ACCESS`     | Działanie                                                                                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `private` (domyślnie) | Przeglądanie i odtwarzanie wymagają zalogowania. Logowanie, rejestracja, health checki i zasoby statyczne pozostają dostępne; podpisane adresy URL AirPlay zawierają własne poświadczenia. |
| `public`              | Odwiedzający mogą przeglądać i oglądać bez konta. Dane osobiste i zmiany w koncie nadal wymagają zalogowania.                                                                              |

Tryb prywatny przekierowuje anonimowych odwiedzających strony do logowania i zwraca 401 dla chronionych API
oraz żądań odtwarzacza i obrazów. W trybie publicznym przyciski polubienia i subskrypcji u niezalogowanych prowadzą do logowania.
Anonimowe odtwarzanie wymaga krótkotrwałych podpisanych biletów wydawanych przez stronę oglądania, więc niezalogowany
odwiedzający może odtwarzać tylko filmy, które otworzył na instancji.

Tryb publiczny przekazuje wideo anonimowym odwiedzającym przez twój serwer. Zaplanuj odpowiednią przepustowość i
[limity częstotliwości](../operate/limits.md). Prywatna playlista pozostaje prywatna w obu
trybach; playlisty publiczne i niepubliczne są dostępne dla anonimowych widzów tylko w trybie publicznym.

## Dostęp do dokumentacji

Dokumentacja instancji pod `/docs` ma własny przełącznik, `SOUSVIDE_PUBLIC_DOCS`, niezależny od trybu dostępu.
Domyślnie mogą ją czytać tylko administratorzy, nawet na instancji `public`: niezalogowani odwiedzający są kierowani do
logowania, a zalogowani użytkownicy, którzy nie są administratorami, dostają 404. Z `SOUSVIDE_PUBLIC_DOCS=true` wszyscy mogą czytać
`/docs`, `/llms.txt` i `/llms-full.txt`, także niezalogowani, i nic poza tym się nie otwiera. Zobacz
[endpointy](../reference/endpoints.md#docs).

## Rejestracja i pierwszy administrator

| `SOUSVIDE_REGISTRATION` | Działanie po utworzeniu pierwszego konta                         |
| ----------------------- | ---------------------------------------------------------------- |
| `open`                  | Każdy może się zarejestrować.                                    |
| `invite` (domyślnie)    | Rejestracja wymaga niewykorzystanego i ważnego kodu zaproszenia. |
| `closed`                | Nowe rejestracje są wyłączone, także te z zaproszeniem.          |

Na pustej instancji pierwsze konto można zarejestrować **bez zaproszenia w każdym trybie
rejestracji**, także `closed`, i staje się ono kontem administratora. Dopóki nie otworzysz `/signup` i nie utworzysz tego konta,
serwer powinien być dostępny tylko dla ciebie. Potem wystaw go zgodnie z
[przewodnikiem po reverse proxy](../install/reverse-proxy.md).

## Zaproszenia i CLI administratora

Zaproszenia to sześcioliterowe kody (litery `A–Z` bez `I` i `O`; wielkość liter nie ma znaczenia). Każdy jest
jednorazowy, wygasa po 72 godzinach i jest przechowywany wyłącznie jako hash z kluczem (HMAC-SHA-256 z kluczem wyprowadzonym
z twojego sekretu uwierzytelniania), więc kopii bazy danych nie da się użyć do odgadywania kodów. Jednocześnie aktywnych może być
najwyżej 20 zaproszeń; zanim utworzysz kolejne, poczekaj, aż któreś zostanie wykorzystane lub wygaśnie. Przekaż wydrukowany kod
prywatnie osobie, która się rejestruje; wpisuje go ona na stronie rejestracji albo otwiera link. Jeśli kod wygaśnie lub
zostanie wykorzystany, utwórz nowy.

Sześć liter odgadnąć znacznie łatwiej niż 128-bitowy token, więc ochronę zapewniają limity. Sprawdzanie
kodu i rejestracja z kodem dzielą budżet 5 prób na adres klienta, uzupełniany w tempie 10 na godzinę,
a cała instancja przyjmuje najwyżej 100 prób sześcioliterowych kodów na godzinę. Ten limit zatrzymuje kogoś, kto zgaduje
z wielu adresów, ale oznacza też, że ktoś, kto go wyczerpie, może wstrzymać rejestracje z zaproszeniem nawet
na godzinę (serwer zapisuje wtedy ostrzeżenie w logu). Nie dotyczy to istniejących użytkowników, otwartej rejestracji ani pierwszego
konta. Te limity są przechowywane w pamięci, więc restart je zeruje. Zobacz
[limity częstotliwości i rozmiaru](../operate/limits.md).

Zaproszenia są kluczowane sekretem uwierzytelniania instancji, więc CLI administratora potrzebuje tych samych `SOUSVIDE_AUTH_SECRETS` albo
tego samego `SOUSVIDE_DATA_DIR` z plikiem `auth-secret` co działający serwer. Bez sekretu odmawia utworzenia zaproszenia,
zamiast generować sekret, którego serwer by nie znał.

Jeśli przechodzisz z wygenerowanego pliku `auth-secret` na `SOUSVIDE_AUTH_SECRETS` albo rotujesz sekrety, zachowaj
stary sekret na liście `SOUSVIDE_AUTH_SECRETS` (za nowym, który podpisuje) tak długo, jak muszą pozostać ważne zaproszenia lub
sesje nim utworzone: niewykorzystane sześcioliterowe zaproszenia do 72 godzin, sesje zalogowanych
użytkowników do ich wygaśnięcia. Bez niego przestaną działać. Odczytaj sekret z pliku samodzielnie i
nie wklejaj go do zgłoszeń, logów ani historii powłoki.

Dla usługi Compose z repozytorium:

```sh
docker compose exec sousvide sousvide-admin create-invite
docker compose exec sousvide sousvide-admin promote alice
docker compose exec sousvide sousvide-admin reset-password alice
```

Dla kontenera o nazwie `sousvide` uruchomionego przez `docker run`:

```sh
docker exec sousvide sousvide-admin create-invite
docker exec sousvide sousvide-admin promote alice
docker exec sousvide sousvide-admin reset-password alice
```

Przy instalacji ze źródeł uruchom w `packages/app`, z tym samym środowiskiem i ścieżką do bazy danych co serwer:

```sh
bun run admin -- create-invite
bun run admin -- promote alice
bun run admin -- reset-password alice
```

`promote` nadaje istniejącemu użytkownikowi uprawnienia administratora. Działający serwer zauważa to w ciągu pięciu minut.
`reset-password` wypisuje losowe hasło tymczasowe i unieważnia wszystkie sesje i tokeny API tego użytkownika
(podłączone aplikacje). Przekaż hasło prywatnie i poproś użytkownika, aby zmienił je po zalogowaniu.
Działający serwer nadal przez maksymalnie dziesięć minut akceptuje token dostępu, który już wydał, więc
zalogowana przeglądarka zostaje wylogowana, gdy ten token wygaśnie; serwer kończy też logowanie na TV, które użytkownik
zatwierdził w ciągu ostatnich dziesięciu minut, i przez maksymalnie pięć minut akceptuje zbuforowany token API lub hasło.
Zrestartuj serwer, aby zakończyć je od razu. Nie ma odzyskiwania konta przez e-mail.
Nazwy użytkowników przekazywane do tych poleceń są przycinane i zamieniane na małe litery.

CLI działa bezpośrednio na `SOUSVIDE_DATABASE_PATH`; nie wywołuje serwera WWW. Błędna ścieżka do bazy danych
może utworzyć osobną, pustą bazę. Uruchomienia ze źródeł muszą też przy resetowaniu haseł używać tych samych `SOUSVIDE_DATA_DIR` i
`SOUSVIDE_AUTH_SECRETS` co serwer. Polecenia exec w kontenerze dziedziczą środowisko kontenera
i jego trwały wolumen. Uruchamiaj CLI jako użytkownik usługi, aby wygenerowane pliki miały
właściwego właściciela.

Ostatni administrator nie może usunąć swojego konta; najpierw nadaj uprawnienia administratora innemu użytkownikowi.
