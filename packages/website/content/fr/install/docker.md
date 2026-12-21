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

L'image crée `/data` avec le mode `0700`, si bien qu'un nouveau volume nommé est privé dès le
départ, et le serveur crée la base de données, ses fichiers `-wal` et `-shm` et chaque sauvegarde
avec le mode `0600`. Il ne change pas le mode d'un répertoire de l'hôte ou d'un volume qui existe
déjà, y compris celui monté pour `SOUSVIDE_BACKUP_DIR` : donnez-lui vous-même le mode `0700`. Si
d'autres utilisateurs peuvent lire un répertoire de sauvegardes existant, le serveur l'indique une
fois dans le journal. Une base de données que vous restaurez à la main garde le mode du fichier
copié et le transmet à ses nouveaux fichiers `-wal` et `-shm` : gardez donc les fichiers restaurés
en `0600`.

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

## Annonce sur le réseau local (Bonjour)

Définissez `SOUSVIDE_ENABLE_BONJOUR=on` dans l’environnement du conteneur et choisissez un
`SOUSVIDE_PUBLIC_ORIGIN` accessible depuis le téléviseur, par exemple `https://sousvide.home.arpa`.
En HTTPS, le certificat doit être valide pour ce nom et reconnu par le téléviseur.
`SOUSVIDE_BONJOUR_NAME` définit le nom affiché. Bonjour est désactivé par défaut et fonctionne
uniquement avec `bun run start` ou dans l’image. Voir les [variables d’environnement](../reference/environment-variables.md).

Le `compose.yaml` du dépôt ne transmet aucun réglage Bonjour : `SOUSVIDE_ENABLE_BONJOUR=on` dans `.env` seul n’annonce donc rien. Ajoutez `SOUSVIDE_ENABLE_BONJOUR: 'on'` et, au besoin, `SOUSVIDE_BONJOUR_NAME` dans le bloc `environment:` du service, puis recréez le conteneur avec `docker compose up -d`.

Bonjour annonce `_sousvide._tcp` par multidiffusion IPv4 locale au lien (`224.0.0.251`, UDP 5353).
Les appareils doivent partager le réseau local. Les réseaux invités, l’isolation des clients
Wi-Fi et les VLAN distincts empêchent la découverte. Sur un hôte à plusieurs interfaces, le système choisit l’interface de multidiffusion sortante. L’annonce ne contient que l’adresse IPv4 du serveur sur cette interface : un hôte relié à plusieurs réseaux (par exemple le réseau local, un VPN et des ponts Docker) n’annonce que cette adresse. Si le système ne peut pas la déterminer, aucun enregistrement d’adresse n’est envoyé. Évitez Bonjour dans un
conteneur dont le VPN contrôle la route de multidiffusion par défaut. [RFC 6762](https://www.rfc-editor.org/rfc/rfc6762)

- **Réseau bridge Docker par défaut.** La multidiffusion locale au lien devrait rester dans le réseau Docker. Cette configuration n’a pas été testée sur un réseau local réel.
- **Réseau de l’hôte sous Linux.** Pour placer le conteneur sur le réseau local, utilisez `network_mode: host` et retirez `ports:`, que Docker ignore dans ce mode. L’application écoute directement sur l’hôte. L’image définit `SOUSVIDE_HOST=0.0.0.0` ; sans le mappage de ports, l’application écoute donc sur toutes les interfaces de l’hôte : limitez l’accès avec le pare-feu de l’hôte. Ne fixez pas `SOUSVIDE_HOST` à une seule adresse : le healthcheck de l’image interroge `localhost`, le conteneur deviendrait donc non sain et `docker compose up -d --wait` échouerait. Si vous le faites, remplacez `healthcheck.test` par une commande qui interroge cette adresse, par exemple `["CMD", "bun", "-e", "const r = await fetch('http://192.168.1.10:7676/healthz'); process.exit(r.ok ? 0 : 1)"]`. Ce remplacement n’a pas été testé et doit être adapté pour TLS. Cette configuration n’a pas été testée. Sous Docker Desktop pour Mac et Windows, ce mode est facultatif à partir de la version 4.34 et fonctionne en couche 4 sans accès direct aux interfaces de l’hôte. La découverte Bonjour devrait y échouer. [Réseau de l’hôte Docker](https://docs.docker.com/engine/network/drivers/host/)
- **Réflecteur mDNS.** Sur un hôte Docker Linux, l’option Avahi `enable-reflector=yes` peut relayer le mDNS entre le pont Docker et le réseau local, mais cela ne rend pas l’instance joignable : lorsque l’application tourne sur un pont Docker, l’adresse est déterminée dans le conteneur, et l’enregistrement A annoncé est donc l’adresse du conteneur sur le pont, que le réseau local ne peut pas atteindre. Un réflecteur transmet les paquets sans changer cette adresse. Utilisez le réseau de l’hôte sous Linux ou un fichier de service Avahi statique sur l’hôte, qui annonce l’adresse propre de l’hôte. Cette configuration n’a pas été testée. [Configuration du démon Avahi](https://linux.die.net/man/5/avahi-daemon.conf)
- **Avahi sur l’hôte ou dans un conteneur en réseau hôte.** Gardez `SOUSVIDE_ENABLE_BONJOUR=off` et publiez `_sousvide._tcp` avec un fichier statique dans `/etc/avahi/services/`. Indiquez le port et les valeurs TXT de votre instance. Cet exemple n’a pas été testé. [Services statiques Avahi](https://github.com/avahi/avahi/blob/master/man/avahi.service.5.xml.in)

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

La coexistence avec Avahi sur le même hôte a été vérifiée uniquement pendant le prototypage dans
un espace de noms réseau isolé. Apple TV, macOS mDNSResponder et un réseau local réel n’ont pas
été testés. Si le nom est déjà pris au démarrage, le libellé DNS reçoit un suffixe numérique
et le nom affiché reste identique. Les sondes simultanées ne départagent pas les instances.
Après l’annonce, un conflit déclenche uniquement un avertissement. Seules les requêtes envoyées depuis le port UDP 5353 reçoivent une réponse ; les requêtes unicast héritées émises depuis d’autres ports n’en reçoivent pas. Si le serveur écoute sur un port choisi par le système (`PORT=0`), rien n’est annoncé.

Activer Bonjour communique l’origine, le nom affiché et l’adresse du serveur aux appareils du
réseau local. La cible DNS utilise un nom généré. Le nom d’hôte du système et la version du logiciel
ne sont pas transmis. Tout appareil du réseau local peut annoncer une fausse instance. Les clients doivent traiter une adresse découverte comme une adresse saisie à la main : appeler `GET /api/instance` avant l’appairage. La découverte côté client ne fait pas partie de cette version.
