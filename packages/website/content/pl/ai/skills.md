---
title: Agent Skills
description: Zainstaluj Agent Skills sousvide, żeby asystent AI do programowania mógł wdrażać, konfigurować, utrzymywać i diagnozować instancję.
---

Repozytorium zawiera Agent Skills w formacie [agentskills.io](https://agentskills.io). Asystent AI
do programowania, który je obsługuje, wczytuje skill, gdy twoja prośba do niego pasuje, więc możesz
zwykłym językiem poprosić go o skonfigurowanie lub naprawienie instancji.

## Skille

| Skill                   | Do czego służy                                                     |
| ----------------------- | ------------------------------------------------------------------ |
| `sousvide-deploy`       | Instalacja sousvide z Docker Compose lub ze źródeł                 |
| `sousvide-configure`    | Wybór ustawień: dostęp, rejestracja, proxy, limity                 |
| `sousvide-operate`      | Utrzymanie instancji: monitorowanie, kopie zapasowe, aktualizacje  |
| `sousvide-troubleshoot` | Diagnozowanie problemów z odtwarzaniem, łącznością i uruchamianiem |

## Instalacja

Za pomocą polecenia `skills`:

```sh
npx skills add crutchcrew/sousvide
```

Za pomocą marketplace’u wtyczek Claude Code:

```text
/plugin marketplace add crutchcrew/sousvide
/plugin install sousvide@sousvide
```

## Używanie

Poproś o zadanie własnymi słowami, na przykład „wdróż sousvide z Docker Compose za Caddy” albo
„dlaczego odtwarzanie zatrzymuje się po minucie”. Asystent wybierze pasujący skill. Przejrzyj
proponowane przez niego polecenia, zanim uruchomi je na serwerze, zwłaszcza wszystko, co dotyka
wolumenu danych.

Samą dokumentację w formacie, który asystenci dobrze czytają, znajdziesz w [llms.txt](llms-txt.md).
