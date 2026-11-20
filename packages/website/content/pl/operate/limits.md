---
title: Limity częstotliwości i rozmiaru
description: Limity częstotliwości dla poszczególnych tras, limity rozmiaru przesyłanych plików i blokady logowania oraz to, czego dotyczą te liczby.
---

Limity działają w obrębie procesu i są przechowywane w pamięci (restart je zeruje). Kubełki są kluczowane adresem IP klienta, a dla
tras wymagających zalogowania użytkownikiem; jak ustalany jest adres IP, opisuje [konfiguracja proxy](../reference/environment-variables.md#publiczny-url-proxy-i-https).
Po przekroczeniu limitu trasy JSON odpowiadają `429` z `Retry-After`; formularze logowania i
rejestracji przekierowują z powrotem z komunikatem o błędzie. Zobacz
[definicje limitów](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/limits.ts).

| Trasa                               | Limit                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Logowanie                           | 5 na minutę na IP i nazwę użytkownika, 30 na minutę na IP (zmiana hasła i usunięcie konta dzielą te limity i opisane niżej blokady); dla IPv6 dodatkowo 20 na minutę na /48 i nazwę użytkownika oraz 120 na minutę na /48                                                                                                                       |
| Rejestracja                         | 3 na godzinę na IP                                                                                                                                                                                                                                                                                                                              |
| Zaproszenia                         | Sprawdzanie kodu i rejestracja z kodem dzielą 5 prób na IP, uzupełnianych w tempie 10 na godzinę (dla IPv6 dodatkowo 20, uzupełnianych w tempie 40 na godzinę, na /48); liczą się też do limitu 100 na godzinę dla całej instancji, a po jego wyczerpaniu w logu zapisywane jest ostrzeżenie                                                    |
| Parowanie TV                        | Nowe kody: seria 10, potem 1 na minutę, na IP (dla IPv6 dodatkowo seria 40, potem 4 na minutę, na /48). Wyszukanie, zatwierdzenie lub odrzucenie kodu: seria 10, potem 1 na 10 sekund, na użytkownika i na IP. TV, który odpytuje częściej niż co 5 sekund, dostaje polecenie zwolnienia                                                        |
| Wyszukiwanie                        | seria 30, potem 1 na 2 sekundy, na użytkownika (na IP, jeśli niezalogowany)                                                                                                                                                                                                                                                                     |
| Zapis postępu oglądania             | seria 60, potem 1 na sekundę, na użytkownika; ciało najwyżej 1 KiB                                                                                                                                                                                                                                                                              |
| Importy                             | historia, eksport plików i przesyłane pliki Takeout 200 MiB (strumieniowane na dysk); pliki subskrypcji i playlist po 5 MiB; paczka playlist 50 MiB plus 64 KiB narzutu multipart; najwyżej 50 000 wpisów historii na użytkownika (zachowywane są najnowsze), dwa importy historii jednocześnie (503 z Retry-After: 30, gdy serwer jest zajęty) |
| Przesyłanie awatara                 | 2 MiB, odrzucane już w trakcie strumieniowania ciała; zapisany obraz jest ponownie kodowany do WebP                                                                                                                                                                                                                                             |
| Import z Gravatara                  | 10 na godzinę na użytkownika; serwer odczytuje z gravatar.com najwyżej 2 MiB, z timeoutem 5 s                                                                                                                                                                                                                                                   |
| Rozwiązywanie strumieni odtwarzacza | seria 20, potem 1 na 3 sekundy, na użytkownika (na IP, jeśli niezalogowany)                                                                                                                                                                                                                                                                     |
| Proxy odtwarzacza                   | seria 120 żądań, potem 4 na sekundę; 6 równoczesnych strumieni wideo i `SOUSVIDE_PROXY_DAILY_BYTES` na dobę na użytkownika (na IP, jeśli niezalogowany); ciało POST najwyżej 1 MiB                                                                                                                                                              |
| AirPlay i HLS                       | seria 500 żądań, potem 4 na sekundę, na IP, dla podpisanego HLS pobieranego przez odbiorniki AirPlay i rozwijane natywne aplikacje; obowiązują też limity strumieni i bajtów proxy odtwarzacza                                                                                                                                                  |
| Strony dla anonimowych              | Tylko tryb publiczny, niezalogowani odwiedzający, `/watch`, `/playlist`, `/@handle`, `/shorts`: seria 30, potem 1 na 2 sekundy na klienta, oraz seria 120, potem 2 na sekundę łącznie dla wszystkich anonimowych klientów. Po przekroczeniu: `429` z `Retry-After`                                                                              |
| Obrazy dla anonimowych              | Tylko tryb publiczny, niezalogowani odwiedzający, `/_image`: seria 300, potem 5 na sekundę na klienta, oraz seria 1000, potem 20 na sekundę łącznie dla wszystkich anonimowych klientów. Po przekroczeniu: `429`                                                                                                                                |

Tabele limitów częstotliwości i blokad mają maksymalnie 50 000 wpisów. Wpis, który nadal ogranicza, nigdy nie jest
usuwany: gdy tabela jest pełna aktywnych wpisów, nowy klient lub nazwa użytkownika jest odrzucany na kilka
sekund, dopóki któryś wpis nie stanie się bezczynny, więc zalew adresów (jedna sieć IPv6 /48 mieści 65 536 sieci /64) nie może wyzerować
niczyich liczników. W tabelach limitów częstotliwości każda sieć (IPv6 /48 albo jeden adres IPv4) lub
zalogowany użytkownik może zajmować najwyżej 1000 wpisów, więc jedna sieć nie zapełni tabeli wszystkim pozostałym.
Tabela blokad logowania ma tylko ogólny limit 50 000 wpisów.

Poza limitem częstotliwości logowanie ma dwie warstwy blokad (nieznane nazwy użytkowników zachowują się tak samo, więc żadna z nich
nie zdradza, które istnieją; obie odpowiadają tak jak przy limicie częstotliwości):

- **Na nazwę użytkownika i klienta.** Nazwa użytkownika, dla której logowanie z jednego klienta nie powiedzie się 10 razy w ciągu 15 minut
  (IPv6 liczone na /64), zostaje zablokowana dla tego klienta: na 30 sekund, a czas ten podwaja się z każdą kolejną
  nieudaną próbą, do 15 minut. Udane logowanie usuwa blokadę. Inne IP nie są objęte blokadą, więc jeden
  atakujący nie może zablokować prawdziwego użytkownika.
- **Na nazwę użytkownika, wszyscy klienci.** Powyżej 100 nieudanych prób w ciągu 15 minut ze wszystkich IP łącznie nazwa użytkownika
  przyjmuje jedną próbę na 5 sekund od każdego klienta, który wcześniej się na nią nie logował. Klient,
  który zalogował się na nią w ciągu ostatnich 30 dni, nigdy nie jest spowalniany. Te udane pary są przechowywane
  tylko w pamięci, więc po restarcie serwer o nich zapomina, dopóki właściciel ponownie się nie zaloguje.

Nieudane logowania są zapisywane w logu na potrzeby fail2ban; zobacz [nieudane logowania i fail2ban](monitoring.md#nieudane-logowania-i-fail2ban).
