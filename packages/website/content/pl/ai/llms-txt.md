---
title: llms.txt
description: Jak modele językowe i asystenci do programowania mogą czytać dokumentację sousvide jako zwykły Markdown.
---

Dokumentacja jest dostępna w formatach przeznaczonych dla modeli językowych i asystentów do
programowania, zgodnie z konwencją [llms.txt](https://llmstxt.org/).

| Plik              | Zawartość                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------- |
| `/llms.txt`       | Krótkie podsumowanie i link do każdej strony, z jednolinijkowym opisem każdej                   |
| `/llms-full.txt`  | Wszystkie strony w jednym pliku, w kolejności z paska bocznego, każda z tytułem i źródłowym URL |
| `/docs/<page>.md` | Jedna strona jako Markdown, z tytułem i opisem na górze                                         |

Linki w tych plikach są bezwzględne. W `llms.txt` i plikach stron wskazują na wersję `.md` każdej
strony; linia `Source:` każdej strony w `llms-full.txt` podaje jej adres w sieci.

## Na stronie projektu i na instancji

Strona projektu serwuje te pliki dla najnowszego wydania. Każda instancja serwuje pliki dla wersji,
którą uruchamia, pod tymi samymi ścieżkami we własnym originie. Na przykład instancja pod
`https://sousvide.example.com` serwuje `https://sousvide.example.com/llms.txt`.

Dostęp do plików instancji działa tak jak w `/docs`: administratorzy zawsze mogą je czytać, a wszyscy
mogą, gdy ustawione jest `SOUSVIDE_PUBLIC_DOCS=true`. W przeciwnym razie niezalogowane żądanie tych
plików dostaje 401 (strony przekierowują zamiast tego do logowania), a zalogowany użytkownik, który
nie jest administratorem, dostaje 404. Zobacz [endpointy](../reference/endpoints.md#docs).

## Jak z nich korzystać

- Wskaż asystentowi `llms.txt` instancji, którą uruchamiasz, żeby jego odpowiedzi pasowały do twojej
  wersji.
- Podaj asystentowi URL `.md` pojedynczej strony, gdy potrzebujesz tylko jednego tematu.
- Dla asystenta, który może uruchamiać polecenia na twoim serwerze, zainstaluj zamiast tego
  [Agent Skills](skills.md); mówią mu, jak wdrażać, konfigurować, utrzymywać i diagnozować instancję.
