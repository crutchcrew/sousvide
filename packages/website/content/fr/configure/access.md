---
title: Accès et comptes
description: Choisissez qui peut naviguer et qui peut s'inscrire, créez des invitations et gérez les administrateurs en ligne de commande.
---

L'accès et l'inscription sont deux réglages distincts. Redémarrez le service après avoir modifié l'un ou l'autre. Voir
[variables d'environnement](../reference/environment-variables.md) pour savoir comment transmettre les variables d'environnement.

## Modes d'accès

| `SOUSVIDE_ACCESS`      | Comportement                                                                                                                                                                                                         |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private` (par défaut) | La navigation et la lecture exigent une connexion. La connexion, l'inscription, les contrôles de santé et les ressources statiques restent accessibles ; les URL AirPlay signées portent leurs propres identifiants. |
| `public`               | Les visiteurs peuvent naviguer et regarder sans compte. Les données personnelles et les modifications de compte exigent toujours une connexion.                                                                      |

Le mode privé redirige les visiteurs anonymes des pages vers la connexion et renvoie 401 pour les API protégées
et les requêtes du lecteur et d'images. En mode public, les boutons J'aime et d'abonnement renvoient vers la connexion pour les visiteurs non connectés.
La lecture anonyme exige des tickets signés de courte durée que délivre une page de visionnage, si bien qu'un visiteur
non connecté ne peut lire que des vidéos qu'il a ouvertes sur l'instance.

Le mode public relaie la vidéo des visiteurs anonymes par votre serveur. Prévoyez la bande passante correspondante et les
[limites de débit](../operate/limits.md). Une playlist privée reste privée dans les deux
modes ; les playlists publiques et non répertoriées n'acceptent de spectateurs anonymes qu'en mode public.

## Accès à la documentation

La documentation de l'instance sur `/docs` a son propre interrupteur, `SOUSVIDE_PUBLIC_DOCS`, indépendant du mode d'accès.
Par défaut, seuls les administrateurs peuvent la lire, même sur une instance `public` : les visiteurs non connectés sont envoyés vers
la connexion, et les utilisateurs connectés qui ne sont pas administrateurs reçoivent un 404. Avec `SOUSVIDE_PUBLIC_DOCS=true`, tout le monde peut lire
`/docs`, `/llms.txt` et `/llms-full.txt`, y compris sans être connecté, et rien d'autre ne s'ouvre. Voir
[points d'accès](../reference/endpoints.md#docs).

## Inscription et premier administrateur

| `SOUSVIDE_REGISTRATION` | Comportement après le premier compte                                        |
| ----------------------- | --------------------------------------------------------------------------- |
| `open`                  | Tout le monde peut s'inscrire.                                              |
| `invite` (par défaut)   | L'inscription nécessite un code d'invitation inutilisé et non expiré.       |
| `closed`                | Les nouvelles inscriptions sont désactivées, y compris avec une invitation. |

Sur une instance vide, le premier compte peut s'inscrire **sans invitation, quel que soit le mode
d'inscription**, y compris `closed`, et devient administrateur. Gardez le serveur joignable par vous seul jusqu'à ce que vous
ayez ouvert `/signup` et créé ce compte. Exposez-le ensuite en suivant le
[guide du reverse proxy](../install/reverse-proxy.md).

## Invitations et CLI d'administration

Les invitations sont des codes de six lettres (les lettres `A–Z` sans `I` ni `O` ; la casse n'importe pas). Chacune est
à usage unique, expire au bout de 72 heures et n'est stockée que sous forme de hachage avec clé (HMAC-SHA-256 avec une clé dérivée
de votre secret d'authentification), si bien qu'une copie de la base de données ne permet pas de deviner les codes. Au plus 20 invitations peuvent
être actives en même temps ; attendez qu'une soit utilisée ou expire avant d'en créer d'autres. Transmettez le code affiché
en privé à la personne qui s'inscrit ; elle le saisit, ou ouvre le lien, sur la page d'inscription. Créez un
nouveau code si l'un d'eux expire ou a été utilisé.

Six lettres sont bien plus faciles à deviner qu'un jeton de 128 bits, ce sont donc les limites qui assurent la protection. Vérifier
un code et s'inscrire avec partagent un budget de 5 essais par adresse client, rechargé à raison de 10 par heure,
et l'instance entière accepte au plus 100 essais de codes à six lettres par heure. Ce plafond arrête quelqu'un qui devine depuis
de nombreuses adresses, mais il signifie aussi que quelqu'un qui l'épuise peut suspendre les inscriptions par invitation pendant
jusqu'à une heure (le serveur journalise un avertissement quand il se déclenche). Les utilisateurs existants, l'inscription ouverte et le premier
compte ne sont pas concernés. Ces limites sont en mémoire, un redémarrage les remet donc à zéro. Voir
[limites de débit et de taille](../operate/limits.md).

Les invitations sont dérivées du secret d'authentification de l'instance : la CLI d'administration a donc besoin des mêmes `SOUSVIDE_AUTH_SECRETS`, ou
du même `SOUSVIDE_DATA_DIR` contenant `auth-secret`, que le serveur en cours d'exécution. Sans eux, elle refuse de créer une invitation
plutôt que de générer un secret que le serveur ne connaîtrait pas.

Si vous passez du fichier `auth-secret` généré à `SOUSVIDE_AUTH_SECRETS`, ou si vous faites tourner les secrets, gardez
l'ancien secret dans la liste `SOUSVIDE_AUTH_SECRETS` (après le nouveau, qui signe) tant que les invitations ou
les sessions créées avec lui doivent rester valides : jusqu'à 72 heures pour les invitations à six lettres inutilisées, et jusqu'à leur expiration pour
les sessions connectées. Sans lui, elles cessent de fonctionner. Lisez vous-même le secret dans le fichier et
ne le collez pas dans des tickets, des journaux ou l'historique du shell.

Pour le service Compose du dépôt :

```sh
docker compose exec sousvide sousvide-admin create-invite
docker compose exec sousvide sousvide-admin promote alice
docker compose exec sousvide sousvide-admin reset-password alice
```

Pour un conteneur nommé `sousvide` démarré avec `docker run` :

```sh
docker exec sousvide sousvide-admin create-invite
docker exec sousvide sousvide-admin promote alice
docker exec sousvide sousvide-admin reset-password alice
```

Depuis les sources, exécutez dans `packages/app` avec le même environnement et le même chemin de base de données que le serveur :

```sh
bun run admin -- create-invite
bun run admin -- promote alice
bun run admin -- reset-password alice
```

`promote` fait d'un utilisateur existant un administrateur. Le serveur en cours d'exécution s'en aperçoit dans les cinq minutes.
`reset-password` affiche un mot de passe temporaire aléatoire et révoque toutes les sessions et tous les jetons d'API
(applications connectées) de cet utilisateur. Envoyez le mot de passe en privé et demandez à l'utilisateur de le changer après s'être connecté.
Un serveur en cours d'exécution accepte encore pendant dix minutes au plus un jeton d'accès qu'il a déjà émis, si bien qu'un
navigateur connecté est déconnecté à l'expiration de ce jeton ; il finalise aussi une connexion TV que l'utilisateur
a approuvée dans les dix dernières minutes, et accepte un jeton d'API ou un mot de passe en cache pendant cinq minutes au plus.
Redémarrez le serveur pour y mettre fin immédiatement. Il n'y a pas de récupération par e-mail.
Les noms d'utilisateur passés à ces commandes sont débarrassés des espaces en début et en fin et convertis en minuscules.

La CLI agit directement sur `SOUSVIDE_DATABASE_PATH` ; elle n'appelle pas le serveur web. Un mauvais chemin de base de données
peut créer une base de données vide distincte. Les exécutions depuis les sources doivent aussi utiliser les mêmes `SOUSVIDE_DATA_DIR` et
`SOUSVIDE_AUTH_SECRETS` que le serveur pour réinitialiser les mots de passe. Les commandes exec dans un conteneur héritent de l'environnement
et du volume persistant du conteneur. Exécutez la CLI avec l'utilisateur du service pour que les fichiers générés conservent
le bon propriétaire.

Le dernier administrateur ne peut pas supprimer son compte ; promouvez d'abord un autre utilisateur.
