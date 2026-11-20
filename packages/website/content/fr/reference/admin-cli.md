---
title: CLI d'administration
description: Les commandes qui créent des invitations, promeuvent des utilisateurs et réinitialisent des mots de passe, depuis les sources et depuis l'image Docker.
---

La CLI d'administration gère une instance depuis la ligne de commande. Elle propose trois commandes.
Elle agit directement sur la base de données située à `SOUSVIDE_DATABASE_PATH` ; elle n'appelle pas le
serveur web.

## Lancer la CLI

L'image Docker inclut `sousvide-admin`. Pour le service Compose du dépôt :

```sh
docker compose exec sousvide sousvide-admin <command>
```

Pour un conteneur nommé `sousvide` démarré avec `docker run` :

```sh
docker exec sousvide sousvide-admin <command>
```

Depuis les sources, lancez-la dans `packages/app` avec le même environnement et le même chemin de base
de données que le serveur :

```sh
bun run admin -- <command>
```

Les commandes exécutées dans le conteneur héritent de son environnement et de son volume persistant.
Lancez la CLI avec l'utilisateur du service pour que les fichiers générés gardent les bons
propriétaires. Un `SOUSVIDE_DATABASE_PATH` erroné peut créer une base de données distincte et vide.
Pour les réinitialisations de mot de passe, une installation depuis les sources doit aussi utiliser
les mêmes `SOUSVIDE_DATA_DIR` et `SOUSVIDE_AUTH_SECRETS` que le serveur.

Sans commande, ou avec une commande inconnue, la CLI affiche son mode d'emploi et se termine avec le
statut 1. Elle se termine aussi avec le statut 1 lorsqu'un utilisateur n'existe pas ou qu'aucun nom
d'utilisateur n'est fourni.

## create-invite

```sh
sousvide-admin create-invite
sousvide-admin create-invite --link
```

Affiche un code d'invitation à usage unique de six lettres, valable 72 heures. Le code n'est affiché
qu'une fois ; seule une empreinte à clé est stockée. Au plus 20 invitations peuvent être actives en
même temps ; la commande échoue lorsque ce nombre d'invitations est inutilisé et non expiré.
Transmettez le code en privé à la personne qui s'inscrit, qui le saisit sur la page d'inscription.
`--link` affiche à la place le lien d'inscription contenant le code (par exemple
`https://sousvide.example/signup?invitation=ABCDEF`) ; il nécessite `SOUSVIDE_PUBLIC_ORIGIN`. Créez un
nouveau code si l'un d'eux expire ou est utilisé. Les invitations ont un effet lorsque
`SOUSVIDE_REGISTRATION` vaut `invite`, la valeur par défaut.

La commande a besoin du secret d'authentification de l'instance, `SOUSVIDE_AUTH_SECRETS` ou le
fichier `auth-secret` dans `SOUSVIDE_DATA_DIR`, car l'empreinte est calculée avec cette clé. Sans
secret, elle se termine avec le statut 1 plutôt que de créer un secret que le serveur ne connaîtrait
pas. Voir [accès et comptes](../configure/access.md#invitations-et-cli-dadministration).

## promote

```sh
sousvide-admin promote <username>
```

Fait d'un utilisateur existant un administrateur. Un serveur en cours d'exécution s'en aperçoit en
moins de cinq minutes.

## reset-password

```sh
sousvide-admin reset-password <username>
```

Définit un mot de passe temporaire aléatoire, l'affiche et révoque toutes les sessions et tous les
jetons d'API de cet utilisateur (applications connectées). Transmettez le mot de passe en privé et
demandez à l'utilisateur de le changer après s'être connecté. Un serveur en cours d'exécution
accepte encore pendant dix minutes au plus un jeton d'accès qu'il a déjà émis : un navigateur
connecté est donc déconnecté à l'expiration de ce jeton ; il finalise aussi une connexion TV que
l'utilisateur a approuvée au cours des dix dernières minutes, et accepte un jeton d'API ou un mot de
passe en cache pendant cinq minutes au plus. Redémarrez le serveur pour y mettre fin immédiatement.
Il n'existe pas d'étape de récupération par e-mail.

## Noms d'utilisateur

Les noms d'utilisateur passés à `promote` et `reset-password` sont débarrassés des espaces en début et
en fin, et convertis en minuscules.

## Voir aussi

- [Accès et comptes](../configure/access.md) : les modes d'inscription et le premier administrateur.
- [Variables d'environnement](environment-variables.md) : `SOUSVIDE_DATABASE_PATH`, `SOUSVIDE_DATA_DIR` et `SOUSVIDE_AUTH_SECRETS`.
