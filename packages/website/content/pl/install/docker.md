---
title: Docker i Compose
description: Uruchom sousvide przez docker run lub Compose, trzymaj dane na wolumenie i załóż pierwsze konto administratora.
---

Obraz to `ghcr.io/crutchcrew/sousvide:<version>`, dla `linux/amd64` i `linux/arm64`. Wybierz
wersję na [stronie GitHub Releases](https://github.com/crutchcrew/sousvide/releases) i użyj jej
tagu bez początkowego `v`. Tagi obrazu:

| Tag               | Wskazuje na                                                            |
| ----------------- | ---------------------------------------------------------------------- |
| `0.1.0`           | To konkretne wydanie. Przypnij właśnie ten tag.                        |
| `0.1`             | Najnowsze wydanie poprawkowe 0.1                                       |
| `latest`          | Najnowsze stabilne wydanie                                             |
| `0.1.1-nightly.3` | Jedno nocne wydanie wstępne, zbudowane z merge’a do `main`             |
| `nightly`         | Najnowsze nocne wydanie wstępne: niewydane zmiany, które mogą się psuć |
| `sha-<commit>`    | Nocny build jednego commita, po jego pierwszych siedmiu znakach        |

Przypnij konkretną wersję, żeby restart nie wybrał po cichu nowego wydania.

Obraz nasłuchuje na porcie **7676**, działa jako użytkownik bez uprawnień roota i przechowuje bazę
SQLite w `/data/sousvide.db`. Nazwany wolumen zamontowany w `/data` zachowuje bazę danych,
wygenerowany klucz podpisujący, pamięć podręczną obrazów i [kopie zapasowe](../operate/backups.md),
gdy kontener zostanie zastąpiony. Docker inicjalizuje nowy nazwany wolumen z właścicielem katalogu
takim jak w obrazie. Jeśli zamiast tego używasz katalogu hosta, najpierw nadaj użytkownikowi obrazu
prawo zapisu do niego.

Obraz tworzy `/data` z trybem `0700`, więc nowy nazwany wolumen od początku jest prywatny, a serwer
tworzy bazę danych, jej pliki `-wal` i `-shm` oraz każdą kopię zapasową z trybem `0600`. Nie zmienia
trybu katalogu hosta ani wolumenu, który już istnieje, także zamontowanego dla
`SOUSVIDE_BACKUP_DIR`: nadaj mu tryb `0700` sam. Jeśli inni użytkownicy mogą czytać istniejący
katalog kopii zapasowych, serwer raz zapisze ostrzeżenie w logu. Baza danych przywrócona ręcznie
zachowuje tryb skopiowanego pliku i przekazuje go swoim nowym plikom `-wal` i `-shm`, więc zostaw
przywrócone pliki z trybem `0600`.

## Z użyciem docker run

1. Zainstaluj Dockera i wybierz wersję obrazu na GitHub Releases:

   ```sh
   export SOUSVIDE_VERSION="<version>"
   docker pull "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

2. Uruchom kontener z trwałym magazynem danych i dostępem tylko lokalnym:

   ```sh
   docker run -d \
     --name sousvide \
     --restart unless-stopped \
     -p 127.0.0.1:7676:7676 \
     -v sousvide:/data \
     -e SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676 \
     -e SOUSVIDE_ACCESS=private \
     -e SOUSVIDE_REGISTRATION=invite \
     "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

3. Sprawdź uruchomienie:

   ```sh
   docker logs sousvide
   docker inspect --format '{{.State.Health.Status}}' sousvide
   curl --fail http://localhost:7676/healthz
   ```

   Pierwsze uruchomienie tworzy bazę danych i stosuje migracje. Obraz sprawdza `/healthz` co
   30 sekund, z 10-sekundowym okresem karencji przy starcie, 5-sekundowym limitem czasu i trzema
   ponownymi próbami. Poczekaj na `healthy`; jeśli uruchomienie się nie powiedzie, przejrzyj logi.
   Nie usuwaj wbudowanego healthchecka obrazu.

4. Wykonaj kroki z sekcji [Załóż pierwsze konto administratora](#załóż-pierwsze-konto-administratora)
   poniżej.

## Z użyciem Compose

1. Zainstaluj Docker Engine i wtyczkę Docker Compose. Pobierz `compose.yaml` z wybranego wydania
   do nowego katalogu przeznaczonego na instalację:

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. Utwórz plik `.env` obok `compose.yaml`:

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   SOUSVIDE_ACCESS=private
   SOUSVIDE_REGISTRATION=invite
   ```

   Compose używa tego pliku do uzupełnienia ustawień usługi. `private` wymaga zalogowania;
   `public` pozwala na anonimowe przeglądanie i odtwarzanie. Rejestracja może mieć wartość
   `invite`, `open` lub `closed`. Pierwsze konto może się zarejestrować w każdym trybie i zostaje
   kontem administratora.

3. Pobierz obraz i uruchom:

   ```sh
   docker compose config
   docker compose pull
   docker compose up -d --wait
   docker compose ps
   docker compose logs sousvide
   curl --fail http://localhost:7676/healthz
   ```

   Usługa dziedziczy healthcheck obrazu i używa nazwanego wolumenu dla `/data`.
   `docker compose down` zachowuje ten wolumen. `docker compose down --volumes` go usuwa, a wraz
   z nim twoje konta, bibliotekę, klucz podpisujący i kopie zapasowe; używaj tego tylko wtedy, gdy
   chcesz porzucić instancję.

4. Wykonaj poniższe kroki konfiguracji konta.

## Załóż pierwsze konto administratora

Otwórz `http://localhost:7676` i zarejestruj swoje konto. Na pustej instancji zaproszenie nie jest
wymagane. Pierwsze konto zostaje kontem administratora. Zrób to, dopóki usługa jest dostępna tylko
dla ciebie.

Na zdalnym hoście zostaw powiązanie z loopbackiem i połącz się ze swojego komputera przez tunel SSH:

```sh
ssh -N -L 7676:127.0.0.1:7676 user@your-server
```

Następnie otwórz `http://localhost:7676` na swoim komputerze i zarejestruj się tam.

Po rejestracji ustaw `SOUSVIDE_PUBLIC_ORIGIN` na dokładny URL, którego będą używać przeglądarki,
łącznie ze schematem i portem. Wysyłane formularze są z nim porównywane; za reverse proxy to
ustawienie jest wymagane. Aby korzystać z dostępu w sieci LAN z Compose, ustaw `SOUSVIDE_BIND_IP`
na adres IP serwera w sieci LAN i odtwórz usługę poleceniem `docker compose up -d`. Przy
`docker run` zatrzymaj i usuń kontener, a potem powtórz polecenie run z powiązaniem LAN i originem,
zachowując ten sam nazwany wolumen.

Zanim zaczniesz wysyłać dane logowania przez internet, włącz HTTPS. Jeśli dodasz reverse proxy,
skonfiguruj `SOUSVIDE_TRUST_PROXY` wyłącznie z jego łączącymi się adresami IP lub zakresami CIDR
i przekazuj nagłówki `Host`, `X-Forwarded-Proto` i `X-Forwarded-For`.
[Przewodnik po reverse proxy i HTTPS](reverse-proxy.md) zawiera szczegóły wdrożenia.

## Ogłaszanie w sieci lokalnej (Bonjour)

Ustaw `SOUSVIDE_ENABLE_BONJOUR=on` w środowisku kontenera i podaj
`SOUSVIDE_PUBLIC_ORIGIN` osiągalny z telewizora, np. `https://sousvide.home.arpa`. W przypadku
HTTPS certyfikat musi być prawidłowy dla tej nazwy i zaufany przez telewizor.
`SOUSVIDE_BONJOUR_NAME` ustawia nazwę wyświetlaną. Bonjour jest domyślnie wyłączone i działa
tylko po uruchomieniu przez `bun run start` lub z obrazu. Zobacz [zmienne środowiskowe](../reference/environment-variables.md).

Plik `compose.yaml` z repozytorium nie przekazuje żadnego ustawienia Bonjour, więc samo `SOUSVIDE_ENABLE_BONJOUR=on` w `.env` niczego nie ogłasza. Dodaj `SOUSVIDE_ENABLE_BONJOUR: 'on'` i opcjonalnie `SOUSVIDE_BONJOUR_NAME` w bloku `environment:` usługi, a potem utwórz kontener ponownie poleceniem `docker compose up -d`.

Bonjour ogłasza `_sousvide._tcp` przez multicast IPv4 ograniczony do łącza lokalnego
(`224.0.0.251`, UDP 5353). Urządzenia muszą być w tej samej sieci lokalnej. Sieci gościnne,
izolacja klientów Wi-Fi i oddzielne sieci VLAN blokują wykrywanie. Jeżeli host ma kilka interfejsów, system wybiera interfejs wychodzący dla multicastu. Ogłoszenie zawiera tylko adres IPv4 serwera na tym interfejsie, więc host w kilku sieciach (na przykład w sieci lokalnej, VPN i mostach Dockera) ogłasza wyłącznie ten adres. Jeśli system nie potrafi go ustalić, rekord adresu nie jest wysyłany. Unikaj Bonjour w kontenerze, którego VPN
zarządza domyślną trasą multicast. [RFC 6762](https://www.rfc-editor.org/rfc/rfc6762)

- **Domyślna sieć bridge Dockera.** Multicast lokalny dla łącza powinien pozostać wewnątrz sieci Dockera. Tej konfiguracji nie sprawdzono w rzeczywistej sieci lokalnej.
- **Sieć hosta w Linuksie.** Aby umieścić kontener w sieci lokalnej, ustaw `network_mode: host` i usuń `ports:`, ponieważ Docker ignoruje je w tym trybie. Aplikacja nasłuchuje bezpośrednio na hoście. Obraz ustawia `SOUSVIDE_HOST=0.0.0.0`, więc bez mapowania portów aplikacja nasłuchuje na wszystkich interfejsach hosta: ogranicz dostęp zaporą hosta. Nie ustawiaj `SOUSVIDE_HOST` na jeden adres, bo healthcheck obrazu odpytuje `localhost`, więc kontener stałby się niezdrowy, a `docker compose up -d --wait` zakończyłby się błędem. Jeśli mimo to to zrobisz, nadpisz `healthcheck.test`, aby odpytywał ten adres, na przykład `["CMD", "bun", "-e", "const r = await fetch('http://192.168.1.10:7676/healthz'); process.exit(r.ok ? 0 : 1)"]`. To nadpisanie nie było testowane i wymaga zmian dla TLS. Tej konfiguracji nie sprawdzono. W Docker Desktop na Macu i Windows sieć hosta jest opcjonalna od wersji 4.34 i działa w warstwie 4 bez bezpośredniego dostępu do interfejsów hosta. Wykrywanie Bonjour prawdopodobnie tam nie zadziała. [Sieć hosta w Dockerze](https://docs.docker.com/engine/network/drivers/host/)
- **Reflektor mDNS.** Na linuksowym hoście Dockera opcja Avahi `enable-reflector=yes` może przekazywać mDNS między mostem Dockera a siecią lokalną, ale nie sprawia, że instancja staje się osiągalna: gdy aplikacja działa w moście Dockera, adres jest ustalany wewnątrz kontenera, więc ogłaszany rekord A to adres kontenera w moście, do którego sieć lokalna nie dociera. Reflektor przekazuje pakiety, ale nie zmienia tego adresu. Użyj sieci hosta w Linuksie albo statycznego pliku usługi Avahi na hoście, który ogłasza własny adres hosta. Tej konfiguracji nie sprawdzono. [Konfiguracja demona Avahi](https://linux.die.net/man/5/avahi-daemon.conf)
- **Avahi na hoście lub w kontenerze z siecią hosta.** Pozostaw `SOUSVIDE_ENABLE_BONJOUR=off` i opublikuj `_sousvide._tcp` za pomocą statycznego pliku w `/etc/avahi/services/`. Podaj port i wartości TXT swojej instancji. Tego przykładu nie sprawdzono. [Statyczne usługi Avahi](https://github.com/avahi/avahi/blob/master/man/avahi.service.5.xml.in)

```xml
<service-group>
  <name>Living Room</name>
  <service>
    <type>_sousvide._tcp</type>
    <port>7676</port>
    <txt-record>origin=https://sousvide.home.arpa</txt-record>
    <txt-record>name=Living Room</txt-record>
  </service>
</service-group>
```

Współpracę z Avahi na tym samym hoście sprawdzono tylko podczas prototypowania w izolowanej
przestrzeni nazw sieci. Nie testowano Apple TV, macOS mDNSResponder ani rzeczywistej sieci lokalnej.
Jeśli nazwa jest zajęta przy uruchamianiu, etykieta DNS otrzymuje liczbowy przyrostek, a nazwa
wyświetlana zostaje bez zmian. Jednoczesne sondy nie rozstrzygają konfliktu. Konflikt po ogłoszeniu skutkuje wyłącznie ostrzeżeniem. Odpowiedź dostają tylko zapytania wysłane z portu UDP 5353; starsze zapytania unicast z innych portów pozostają bez odpowiedzi. Jeśli serwer nasłuchuje na porcie wybranym przez system (`PORT=0`), nic nie jest ogłaszane.

Włączenie Bonjour udostępnia urządzeniom w sieci lokalnej adres instancji, nazwę wyświetlaną i
adres IP serwera. Cel DNS otrzymuje wygenerowaną nazwę. Systemowa nazwa hosta i wersja
oprogramowania nie są wysyłane. Każdy w sieci lokalnej może ogłosić fałszywą instancję. Klienci muszą traktować wykryty adres tak samo jak wpisany ręcznie: przed parowaniem wywołać `GET /api/instance`. Wykrywanie po stronie klienta nie jest częścią tego wydania.
