---
title: Démarrage rapide
description: Démarrez une instance avec Docker Compose, créez le premier compte administrateur et trouvez les étapes suivantes.
---

Il n'existe pas d'instance publique : vous hébergez la vôtre. Cette page utilise Docker Compose. Pour
`docker run`, une compilation depuis les sources ou un service exposé sur Internet, suivez les liens
en fin de page.

## Avant de commencer

Installez Docker avec le plugin Compose. Consultez les [prérequis](requirements.md) pour les besoins
en processeur, mémoire, disque et réseau. Choisissez une version sur la
[page GitHub Releases](https://github.com/crutchcrew/sousvide/releases) et utilisez son tag sans le
`v` initial. Épinglez une version explicite pour qu'un redémarrage ne sélectionne pas en silence une
nouvelle version ; les [tags d'image](../install/docker.md) comprennent `latest` pour la dernière
version stable et `nightly` pour la dernière compilation de `main`.

## Démarrer l'instance

1. Téléchargez le `compose.yaml` de la version dans un nouveau répertoire :

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. Créez un fichier `.env` à côté :

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   ```

3. Démarrez-la et vérifiez qu'elle est en bonne santé :

   ```sh
   docker compose up -d --wait
   curl --fail http://localhost:7676/healthz
   ```

   Le premier démarrage crée la base de données et applique les migrations. Le port reste lié à
   `127.0.0.1` tant que vous ne définissez pas `SOUSVIDE_BIND_IP`.

4. Ouvrez <http://localhost:7676> et inscrivez-vous. Sur une instance vide, le premier compte devient
   administrateur, sans invitation et quel que soit le mode d'inscription.

Faites-le tant que vous êtes seul à pouvoir joindre le service. Sur un hôte distant, utilisez le
tunnel SSH décrit dans [Docker et Compose](../install/docker.md#créer-le-premier-compte-administrateur).

## Étapes suivantes

- Créez des invitations pour d'autres personnes : voir [accès et comptes](../configure/access.md).
- Récupérez vos données : voir [abonnements](../use/subscriptions.md#importer-vos-données).
- Placez l'instance derrière HTTPS : voir [reverse proxies et HTTPS](../install/reverse-proxy.md),
  puis la [liste de vérification d'une instance publique](../configure/public-instance.md).
- Mettez en place les [sauvegardes](../operate/backups.md) et la [supervision](../operate/monitoring.md).
- Confiez l'installation à un assistant IA grâce aux [Agent Skills](../ai/skills.md).
