---
title: Docker et Compose
description: Lancez sousvide avec docker run ou Compose, conservez ses données sur un volume et créez le premier compte administrateur.
---

L'image est `ghcr.io/crutchcrew/sousvide:<version>`, pour `linux/amd64` et `linux/arm64`. Choisissez
une version sur la [page GitHub Releases](https://github.com/crutchcrew/sousvide/releases) et
utilisez son tag sans le `v` initial. Les tags de l'image :

| Tag               | Pointe vers                                                               |
| ----------------- | ------------------------------------------------------------------------- |
| `0.1.0`           | Cette version précise. C'est celle-ci qu'il faut épingler.                |
| `0.1`             | La dernière version corrective de la 0.1                                  |
| `latest`          | La dernière version stable                                                |
| `0.1.1-nightly.3` | Une préversion nightly donnée, compilée à partir d'une fusion dans `main` |
| `nightly`         | La dernière préversion nightly : du travail non publié, qui peut casser   |
| `sha-<commit>`    | La nightly d'un commit, désigné par ses sept premiers caractères          |

Épinglez une version explicite pour qu'un redémarrage ne sélectionne pas en silence une nouvelle
version.

L'image écoute sur le port **7676**, s'exécute avec un utilisateur non root et stocke la base de
données SQLite dans `/data/sousvide.db`. Un volume nommé monté sur `/data` préserve la base de
données, la clé de signature générée, le cache d'images et les [sauvegardes](../operate/backups.md)
lorsque le conteneur est remplacé. Docker initialise un nouveau volume nommé avec les propriétaires
des répertoires de l'image. Si vous utilisez plutôt un répertoire de l'hôte, rendez-le d'abord
accessible en écriture à l'utilisateur de l'image.

## Avec docker run

1. Installez Docker et choisissez la version de l'image sur GitHub Releases :

   ```sh
   export SOUSVIDE_VERSION="<version>"
   docker pull "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

2. Démarrez le conteneur avec un stockage persistant et un accès uniquement local :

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

3. Vérifiez le démarrage :

   ```sh
   docker logs sousvide
   docker inspect --format '{{.State.Health.Status}}' sousvide
   curl --fail http://localhost:7676/healthz
   ```

   Le premier démarrage crée la base de données et applique les migrations. L'image vérifie
   `/healthz` toutes les 30 secondes, avec un délai de grâce de 10 secondes au démarrage, un délai
   d'expiration de 5 secondes et trois tentatives. Attendez `healthy` ; consultez les journaux si le
   démarrage échoue. Conservez le healthcheck intégré à l'image.

4. Suivez [Créer le premier compte administrateur](#créer-le-premier-compte-administrateur) ci-dessous.

## Avec Compose

1. Installez Docker Engine et le plugin Docker Compose. Téléchargez le `compose.yaml` de la version
   choisie dans un nouveau répertoire dédié à l'installation :

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. Créez un fichier `.env` à côté de `compose.yaml` :

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   SOUSVIDE_ACCESS=private
   SOUSVIDE_REGISTRATION=invite
   ```

   Compose utilise ce fichier pour renseigner les paramètres du service. `private` impose la
   connexion ; `public` autorise la navigation et la lecture anonymes. L'inscription peut valoir
   `invite`, `open` ou `closed`. Le premier compte peut s'inscrire quel que soit le mode et devient
   administrateur.

3. Récupérez l'image et démarrez :

   ```sh
   docker compose config
   docker compose pull
   docker compose up -d --wait
   docker compose ps
   docker compose logs sousvide
   curl --fail http://localhost:7676/healthz
   ```

   Le service hérite du healthcheck de l'image et utilise un volume nommé pour `/data`.
   `docker compose down` préserve ce volume. `docker compose down --volumes` le supprime, ainsi que
   vos comptes, votre bibliothèque, la clé de signature et les sauvegardes ; ne l'utilisez que pour
   abandonner l'instance.

4. Suivez la création de compte ci-dessous.

## Créer le premier compte administrateur

Ouvrez `http://localhost:7676` et inscrivez votre compte. Aucune invitation n'est nécessaire sur une
instance vide. Le premier compte devient administrateur. Faites-le tant que vous êtes seul à pouvoir
joindre le service.

Sur un hôte distant, gardez la liaison sur l'interface de bouclage et connectez-vous via un tunnel SSH
depuis votre ordinateur :

```sh
ssh -N -L 7676:127.0.0.1:7676 user@your-server
```

Ouvrez ensuite `http://localhost:7676` sur votre ordinateur et inscrivez-vous depuis celui-ci.

Après l'inscription, définissez `SOUSVIDE_PUBLIC_ORIGIN` sur l'URL exacte qu'utiliseront vos
navigateurs, schéma et port compris. Les envois de formulaires sont vérifiés par rapport à elle ;
derrière un reverse proxy, ce paramètre est obligatoire. Pour un accès depuis le réseau local avec
Compose, définissez `SOUSVIDE_BIND_IP` sur l'IP locale du serveur et recréez le service avec
`docker compose up -d`. Avec `docker run`, arrêtez et supprimez le conteneur, puis relancez la
commande run avec la liaison réseau local et l'origine, en gardant le même volume nommé.

Passez à HTTPS avant d'envoyer des identifiants sur Internet. Si vous ajoutez un reverse proxy,
configurez `SOUSVIDE_TRUST_PROXY` avec uniquement les IP ou CIDR depuis lesquels il se connecte, et
transmettez `Host`, `X-Forwarded-Proto` et `X-Forwarded-For`. Le
[guide reverse proxy et HTTPS](reverse-proxy.md) contient les détails du déploiement.
