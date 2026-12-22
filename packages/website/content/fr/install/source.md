---
title: Depuis les sources
description: Compilez sousvide avec Bun, démarrez-le en production et exécutez-le comme service systemd sous Linux.
---

Utilisez **Bun 1.4.5**, la version épinglée dans [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json). Installez Git et Bun
avant de commencer. Prévoyez au moins 2 Go de RAM pour la compilation, à titre d'estimation. Lancez
les commandes de l'application avec un utilisateur ordinaire.

## Cloner et compiler

```sh
git clone https://github.com/crutchcrew/sousvide.git
cd sousvide
git checkout "v<version>"
bun --version
bun install --frozen-lockfile
bun run build:app
```

Choisissez une version sur la [page GitHub Releases](https://github.com/crutchcrew/sousvide/releases)
et remplacez `<version>` par la version du tag, sans son `v` initial. Lancez l'installation depuis
la racine du dépôt : un seul lockfile couvre tous les paquets du workspace. La commande de
compilation à la racine compile l'application web dans `packages/app`.

## Configurer et lancer

Placez-vous dans le répertoire de l'application et créez son fichier d'environnement :

```sh
cd packages/app
cp .env.example .env
mkdir -p .data
chmod 700 .data
chmod 600 .env
```

Modifiez `.env` avec ces paramètres initiaux, en conservant les autres paramètres dont vous avez
besoin :

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=.data/sousvide.db
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Bun charge `.env` depuis le répertoire de travail. Les chemins relatifs de la base de données et des
migrations sont résolus depuis ce répertoire. Laissez `SOUSVIDE_MIGRATIONS_PATH=src/db/migrations`
pour cette organisation. Le répertoire de données est par défaut celui de la base de données : `.data`
contient donc la base et la clé de signature générée ; les sauvegardes de la base vont par défaut dans
`.data/backups`. La tâche de sauvegarde s'exécute une première fois une minute après le démarrage du
serveur s'il n'existe aucune sauvegarde, ou lorsque la sauvegarde la plus récente a 24 heures, puis
environ toutes les 24 heures avec une variation aléatoire de ±10 % tant que le serveur tourne. Ces
sauvegardes de la base n'incluent pas la clé de signature ; conservez-les et faites aussi une copie
complète de `.data`, qui contient la clé.

Le serveur garde privées sa base de données et ses sauvegardes, quel que soit l'umask du processus :
il crée un répertoire de données ou de sauvegardes manquant avec le mode `0700`, et la base de
données, ses fichiers `-wal` et `-shm` et chaque sauvegarde avec le mode `0600`. Il ne change pas le
mode d'un répertoire ou d'un fichier qui existe déjà : donnez donc les chemins que vous gérez
vous-même, comme un `SOUSVIDE_BACKUP_DIR` sur un autre disque, à l'utilisateur du service avec le
mode `0700`. Si d'autres utilisateurs peuvent lire un répertoire de sauvegardes existant, le serveur
l'indique une fois dans le journal. Une base de données que vous restaurez à la main garde le mode
du fichier copié et le transmet à ses nouveaux fichiers `-wal` et `-shm` : gardez donc les fichiers
restaurés en `0600`.

```sh
bun run start
```

Le démarrage crée la base de données et exécute les migrations. Depuis un autre terminal, vérifiez
`curl --fail http://localhost:7676/healthz`, puis ouvrez `http://localhost:7676` et inscrivez-vous.
Le premier compte devient administrateur sans invitation, même si les inscriptions sont fermées. Sur
un hôte distant, utilisez l'[exemple de tunnel SSH](docker.md#créer-le-premier-compte-administrateur) pour
vous inscrire avant d'exposer le service.

Après l'inscription, définissez `SOUSVIDE_PUBLIC_ORIGIN` sur l'URL vue par les navigateurs et
redémarrez. Gardez la liaison sur l'interface de bouclage lorsqu'un reverse proxy tourne sur le même
hôte. Le [guide reverse proxy](reverse-proxy.md) couvre HTTPS et les en-têtes transmis. Pour
l'administration, lancez `bun run admin -- promote <username>` depuis `packages/app`, avec le même
`.env` et la même base de données.

## Service systemd sous Linux

Cet exemple utilise un utilisateur dédié `sousvide`, un checkout compilé dans `/opt/sousvide`, Bun
dans `/usr/local/bin/bun` et les données dans `/var/lib/sousvide`. Vérifiez `command -v bun` et
ajustez `ExecStart` avec un chemin d'exécutable absolu lisible par l'utilisateur du service. Une
installation de Bun dans votre propre répertoire personnel peut ne pas être accessible à cet
utilisateur.

Compilez le checkout comme ci-dessus avant d'activer le service. Laissez le checkout et ses
dépendances lisibles par l'utilisateur du service. Créez l'utilisateur et le répertoire de données :

```sh
sudo useradd --system --home-dir /var/lib/sousvide --shell /usr/sbin/nologin sousvide
sudo install -d -o sousvide -g sousvide -m 0700 /var/lib/sousvide
```

Créez `/etc/sousvide.env`, appartenant à root, avec le mode `0600` :

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=/var/lib/sousvide/sousvide.db
SOUSVIDE_MIGRATIONS_PATH=/opt/sousvide/packages/app/src/db/migrations
SOUSVIDE_DATA_DIR=/var/lib/sousvide
SOUSVIDE_BACKUP_DIR=/var/lib/sousvide/backups
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Créez `/etc/systemd/system/sousvide.service` :

```ini
[Unit]
Description=sousvide
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=sousvide
Group=sousvide
WorkingDirectory=/opt/sousvide/packages/app
EnvironmentFile=/etc/sousvide.env
ExecStart=/usr/local/bin/bun run start
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Démarrez le service et consultez ses journaux :

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now sousvide
sudo systemctl status sousvide
sudo journalctl -u sousvide -n 100 --no-pager
curl --fail http://localhost:7676/healthz
```

Inscrivez le premier administrateur tant que l'accès est local, comme décrit plus haut. Si vous vous
êtes déjà inscrit avec l'installation manuelle, arrêtez ce processus et déplacez le contenu de son
répertoire `.data` (la base de données avec ses fichiers `-wal` et `-shm`, et la clé de signature
`auth-secret`) directement dans `/var/lib/sousvide`, et non le répertoire `.data` lui-même, avant de
démarrer systemd. Attribuez-en la propriété à `sousvide`.
Ne faites pas tourner deux serveurs sur la même base de données. Définissez la valeur finale de
`SOUSVIDE_PUBLIC_ORIGIN` dans `/etc/sousvide.env` lorsque vous configurez l'accès externe, puis lancez
`sudo systemctl restart sousvide`.
