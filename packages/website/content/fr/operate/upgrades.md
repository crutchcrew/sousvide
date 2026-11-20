---
title: Mises à jour
description: Sauvegardez, mettez à jour l'image ou le checkout, et revenez en arrière si une mise à jour échoue.
---

## Avant de mettre à jour

Lisez d'abord les notes de la version cible sur la [page GitHub Releases](https://github.com/crutchcrew/sousvide/releases) et faites une sauvegarde cohérente des données, des clés et de la configuration.
Notez la version que vous exécutez actuellement (voir ci-dessous). Avant la v1, une version peut modifier le schéma d'une façon qui impose une
nouvelle base de données et un nouvel import de Takeout ; ne partez pas du principe que chaque version permet une mise à jour sur place.

### Vérifier la version en cours

- `GET /healthz` répond `ok v<version>`.
- Le lien vers le code source en pied de page indique « Release v<version> and source code ». Les utilisateurs connectés le trouvent en bas de la barre latérale.
- Pour le tag de l'image, lancez `docker compose images sousvide` ou `docker inspect --format '{{.Config.Image}}' sousvide`.

## Mettre à jour

Avec Compose, remplacez `SOUSVIDE_VERSION` dans le `.env` à la racine par le tag de la version
choisie, sans `v`, puis :

```sh
docker compose pull sousvide
docker compose up -d sousvide
docker compose logs --tail 100 sousvide
```

Les migrations s'exécutent au démarrage. Avec
`docker run`, récupérez `ghcr.io/crutchcrew/sousvide:<version>`, arrêtez et supprimez l'ancien conteneur, puis
recréez-le avec le même volume et le même environnement en suivant le [guide Docker](../install/docker.md). Ne supprimez pas
le volume de données. Depuis les sources, faites un checkout de la version, installez avec la version épinglée de Bun, recompilez,
puis redémarrez en suivant le [guide d'installation depuis les sources](../install/source.md).

## Vérifier

1. Attendez que le conteneur indique `healthy` : `docker compose ps sousvide` avec Compose, ou
   `docker inspect --format '{{.State.Health.Status}}' sousvide` avec `docker run`.
2. Vérifiez que `curl --fail http://localhost:7676/healthz` affiche la nouvelle version, et que `curl --fail http://localhost:7676/readyz` renvoie 200.
3. Parcourez les journaux de démarrage à la recherche d'erreurs, puis connectez-vous et ouvrez vos abonnements et votre historique.

## Revenir en arrière

Si une mise à jour échoue après avoir modifié la base de données, restaurez la sauvegarde d'avant la mise à jour (voir [restauration](backups.md#restauration)) et remettez `SOUSVIDE_VERSION`
sur le tag précédent avant de la redémarrer. Faire tourner une image plus ancienne sur une base déjà migrée n'est pas un retour en arrière fiable.
