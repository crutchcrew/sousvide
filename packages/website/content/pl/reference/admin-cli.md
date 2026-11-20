---
title: CLI administratora
description: Polecenia do tworzenia zaproszeń, nadawania uprawnień administratora i resetowania haseł, ze źródeł i z obrazu Dockera.
---

CLI administratora zarządza instancją z wiersza poleceń. Ma trzy polecenia. Działa bezpośrednio na
bazie danych wskazanej przez `SOUSVIDE_DATABASE_PATH`; nie wywołuje serwera WWW.

## Uruchamianie CLI

Obraz Dockera zawiera `sousvide-admin`. Dla usługi Compose z repozytorium:

```sh
docker compose exec sousvide sousvide-admin <command>
```

Dla kontenera o nazwie `sousvide` uruchomionego przez `docker run`:

```sh
docker exec sousvide sousvide-admin <command>
```

Przy instalacji ze źródeł uruchamiaj je w `packages/app` z tym samym środowiskiem i tą samą ścieżką
bazy danych co serwer:

```sh
bun run admin -- <command>
```

Polecenia w kontenerze dziedziczą środowisko i trwały wolumen kontenera. Uruchamiaj CLI jako
użytkownik usługi, żeby wygenerowane pliki miały właściwego właściciela. Błędna wartość
`SOUSVIDE_DATABASE_PATH` może utworzyć osobną, pustą bazę danych. Przy resetowaniu haseł uruchomienia
ze źródeł muszą też używać tych samych `SOUSVIDE_DATA_DIR` i `SOUSVIDE_AUTH_SECRETS` co serwer.

Bez polecenia albo z nieznanym poleceniem CLI wypisuje instrukcję użycia i kończy działanie ze
statusem 1. Kończy się też ze statusem 1, gdy użytkownik nie istnieje lub nie podano nazwy
użytkownika.

## create-invite

```sh
sousvide-admin create-invite
sousvide-admin create-invite --link
```

Wypisuje jednorazowy, sześcioliterowy kod zaproszenia ważny przez 72 godziny. Kod jest pokazywany
tylko raz; przechowywany jest wyłącznie jego hash z kluczem. Jednocześnie może być aktywnych najwyżej
20 zaproszeń; polecenie kończy się błędem, gdy tyle jest niewykorzystanych i niewygasłych. Przekaż kod
prywatnie osobie, która się rejestruje; wpisuje go ona na stronie rejestracji. `--link` wypisuje
zamiast tego link do rejestracji z kodem (na przykład
`https://sousvide.example/signup?invitation=ABCDEF`); wymaga `SOUSVIDE_PUBLIC_ORIGIN`. Utwórz nowy kod,
jeśli poprzedni wygaśnie lub zostanie wykorzystany. Zaproszenia mają znaczenie, gdy
`SOUSVIDE_REGISTRATION` ma wartość `invite`, czyli domyślną.

Polecenie potrzebuje sekretu uwierzytelniania instancji, `SOUSVIDE_AUTH_SECRETS` lub pliku `auth-secret`
w `SOUSVIDE_DATA_DIR`, bo hash jest tworzony z tym kluczem. Bez niego kończy działanie ze statusem 1,
zamiast tworzyć sekret, którego serwer by nie znał. Zobacz
[dostęp i konta](../configure/access.md#zaproszenia-i-cli-administratora).

## promote

```sh
sousvide-admin promote <username>
```

Nadaje istniejącemu użytkownikowi uprawnienia administratora. Działający serwer zauważy to w ciągu
pięciu minut.

## reset-password

```sh
sousvide-admin reset-password <username>
```

Ustawia losowe hasło tymczasowe, wypisuje je i unieważnia wszystkie sesje i tokeny API tego
użytkownika (połączone aplikacje). Przekaż hasło prywatnie i poproś użytkownika, żeby zmienił je po
zalogowaniu. Działający serwer nadal akceptuje wydany już token dostępu przez maksymalnie dziesięć
minut, więc zalogowana przeglądarka zostaje wylogowana, gdy ten token wygaśnie; serwer dokończy też
logowanie na telewizorze zatwierdzone przez użytkownika w ciągu ostatnich dziesięciu minut
i zaakceptuje zbuforowany token API lub hasło przez maksymalnie pięć. Zrestartuj serwer, żeby
zakończyć je natychmiast. Nie ma kroku odzyskiwania przez e-mail.

## Nazwy użytkowników

Nazwy użytkowników przekazane do `promote` i `reset-password` są przycinane z białych znaków
i zamieniane na małe litery.

## Powiązane

- [Dostęp i konta](../configure/access.md): tryby rejestracji i pierwszy administrator.
- [Zmienne środowiskowe](environment-variables.md): `SOUSVIDE_DATABASE_PATH`, `SOUSVIDE_DATA_DIR` i `SOUSVIDE_AUTH_SECRETS`.
