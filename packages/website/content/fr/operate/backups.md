---
title: Sauvegarde et restauration
description: Comment fonctionne la tâche de sauvegarde automatique, comment faire une copie cohérente à la main et comment la restaurer.
---

## Sauvegardes

SQLite fonctionne en mode WAL. Ne copiez pas simplement un `sousvide.db` en cours d'utilisation : des
données récemment validées peuvent encore se trouver dans `sousvide.db-wal`. Utilisez le mécanisme de
sauvegarde de SQLite, ou arrêtez tous les processus qui écrivent dans la base avant de copier le
répertoire de données. N'exécutez pas la CLI d'administration pendant une copie à froid.

La tâche de sauvegarde s'exécute une première fois une minute après le démarrage du serveur s'il
n'existe aucune sauvegarde, ou lorsque la sauvegarde la plus récente a 24 heures (au moins une minute
après le démarrage). Elle s'exécute ensuite environ toutes les 24 heures, avec une variation
aléatoire de ±10 %. Elle produit des copies cohérentes de la base avec `VACUUM INTO`, vérifie leur
intégrité et conserve les sept copies quotidiennes les plus récentes plus quatre copies du dimanche
(ces ensembles peuvent se recouper). Elles sont écrites dans `SOUSVIDE_BACKUP_DIR`, par défaut
`backups` à côté de la base de données. Surveillez les échecs de sauvegarde dans les journaux et
gardez des copies sur un autre disque ou un autre hôte ; une sauvegarde dans le même volume ne
protège pas contre la perte de ce volume. Ces copies de la base n'incluent ni la clé de signature
ni la configuration. Sauvegardez à la fois la base de données et le répertoire de données complet,
qui contient `SOUSVIDE_DATA_DIR/auth-secret` lorsque la clé y est générée.

Pour une instance installée depuis les sources et en cours d'exécution, installez la commande
`sqlite3` sur l'hôte et utilisez `.backup`. Lancez-la depuis `packages/app`, avec `db` réglé sur
votre `SOUSVIDE_DATABASE_PATH` (`.data/sousvide.db` dans le
[guide d'installation depuis les sources](../install/source.md)), et remplacez le chemin de la
sauvegarde si vous en voulez un autre. Avec `mode=rw`, `sqlite3` s'arrête sur une erreur si ce
fichier n'existe pas, au lieu de créer une base de données vide :

```sh
db=.data/sousvide.db
mkdir -p /srv/backups/sousvide
sqlite3 "file:$db?mode=rw" ".backup '/srv/backups/sousvide/sousvide.db'"
sqlite3 'file:/srv/backups/sousvide/sousvide.db?mode=rw' 'PRAGMA integrity_check; SELECT count(*) FROM users;'
```

La vérification doit afficher `ok`, puis le nombre de comptes. Une erreur comme
`no such table: users` signifie que la copie est vide ou provient du mauvais fichier : vérifiez `db`
et refaites la sauvegarde. Copiez aussi `SOUSVIDE_DATA_DIR/auth-secret` s'il a
été généré, et conservez en lieu sûr votre fichier d'environnement, les `SOUSVIDE_AUTH_SECRETS`
configurés, la configuration Compose et les éventuels fichiers TLS. L'image Docker n'inclut pas la
CLI `sqlite3`. Une copie à froid du conteneur ne nécessite aucun outil supplémentaire :

```sh
backup_dir="./sousvide-backup-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup_dir"
docker compose stop sousvide
docker cp "$(docker compose ps --all --quiet sousvide):/data" "$backup_dir/data"
docker compose start sousvide
```

Pour un conteneur nommé `sousvide` sans Compose, utilisez `docker stop sousvide`,
`docker cp sousvide:/data "$backup_dir/data"` et `docker start sousvide`. Conservez l'intégralité du
répertoire copié, y compris les éventuels fichiers WAL et SHM. Si votre `SOUSVIDE_DATA_DIR` ou votre
`SOUSVIDE_BACKUP_DIR` se trouve hors de `/data`, sauvegardez-le séparément.

## Restauration

1. Arrêtez le serveur et tous les processus de la CLI. Gardez une copie de ses données actuelles
   avant de remplacer quoi que ce soit.
2. Utilisez la version de l'application qui a créé la sauvegarde. Pour un `.backup` SQLite ou une
   copie automatique de la base, remplacez `SOUSVIDE_DATABASE_PATH` et supprimez les fichiers `-wal`
   et `-shm` de l'ancienne destination avant de démarrer. Ces fichiers périmés appartiennent à la
   base remplacée. Pour une copie à froid du répertoire, remplacez le répertoire entier, en gardant
   ensemble sa base de données et ses fichiers WAL et SHM correspondants.
3. Restaurez le `auth-secret` généré ou les `SOUSVIDE_AUTH_SECRETS` configurés, ainsi que les
   paramètres d'environnement. Remettez les fichiers aux chemins configurés. Assurez-vous que
   l'utilisateur du service peut lire et écrire dans le répertoire de données ; Docker s'exécute avec
   l'utilisateur non root `sousvide`, préservez donc ses droits de propriété et les permissions
   restreintes de la clé.
4. Démarrez le service. Vérifiez `/healthz`, `/readyz`, les journaux, la connexion, les abonnements
   et l'historique de visionnage.

Pour un conteneur Docker arrêté, `docker cp` peut copier les fichiers restaurés dans `/data` ; il ne
supprime pas les anciens fichiers de la destination, alors videz ou déplacez d'abord l'ancien contenu
après l'avoir sauvegardé. Ne mélangez pas une base de sauvegarde avec les fichiers WAL de
l'installation précédente. Testez régulièrement la restauration sur une instance isolée pour savoir
que vos sauvegardes sont utilisables.
