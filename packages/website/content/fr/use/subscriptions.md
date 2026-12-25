---
title: Abonnements et fil d'accueil
sidebarLabel: Abonnements
description: Abonnez-vous à des chaînes, consultez le fil d'accueil et le fil des abonnements, et importez vos abonnements depuis d'autres applications.
---

## S'abonner

Utilisez le bouton d'abonnement sur une page de chaîne, une vidéo ou un résultat de recherche. Les abonnements sont listés dans la barre latérale et sur
la page **Subscriptions**, qui indique le nombre de chaînes. Il faut un compte pour s'abonner.

Après l'inscription, un court parcours de bienvenue vous permet de choisir un nom d'affichage et une
photo, d'importer des abonnements, de définir les réglages de lecture par défaut, et de décider ce
que le fil d'accueil recommande et quel historique est conservé. Chaque étape peut être passée, et
**Skip setup** quitte immédiatement. Le parcours s'affiche jusqu'à ce que vous le terminiez ou le
passiez ; un parcours inachevé reprend à votre prochaine connexion, et tout peut être modifié plus
tard dans Settings.

## Fil d'accueil

La page d'accueil mêle des vidéos populaires de vos abonnements que vous n'avez pas encore vues à des
recommandations : des vidéos liées à ce que vous regardez et aimez, qui peuvent provenir de chaînes
auxquelles vous n'êtes pas abonné. Quand il n'y a rien de nouveau, la page l'indique et renvoie vers
la recherche et vos abonnements. Sans abonnement, elle vous suggère de vous abonner ou d'importer.

Les chaînes figurant sur l'[AiSList](../reference/environment-variables.md#filtre-aislist)
communautaire des contenus générés par IA ne sont pas recommandées, sauf si vous désactivez
**Hide AI-generated channels** dans les [paramètres de recommandation](settings.md#recommandations) ;
si vous êtes abonné à l'une d'elles, ses vidéos apparaissent toujours dans vos abonnements.

Pour écarter un type de vidéo du fil, utilisez les
[paramètres de recommandation](settings.md#recommandations). Pour retirer une seule vidéo ou chaîne,
utilisez **Not interested** ou **Don't recommend channel** dans le menu d'une vidéo.

## Fil des abonnements

La page **Subscriptions** liste les dernières mises en ligne de vos chaînes, sur deux onglets :

- **Latest videos** : les mises en ligne récentes.
- **Hidden** : les vidéos récentes des chaînes que vous avez masquées. Masquer une chaîne la retire
  du fil des abonnements principal et des recommandations, et vous restez abonné. Voir
  [contenu masqué](library.md#contenu-masqué).

Cochez **Hide watched** à côté des onglets pour exclure les vidéos que vous avez regardées (lues à
80 % ou plus, ou toute vidéo de votre historique lorsque les positions ne sont pas enregistrées). Ce
choix s'applique aux deux onglets ainsi qu'aux directs passés de la page Live, et il est conservé
sur votre compte.

Pour suivre un sujet à la fois, sélectionnez **New group**, nommez le groupe et cochez ses chaînes. Une
chaîne peut être dans plusieurs groupes. Les liens au-dessus des onglets affichent alors toutes les
chaînes (**All**), celles sans groupe (**Ungrouped**) ou un seul groupe, sur les deux onglets.
**Edit group** renomme le groupe affiché, modifie ses chaînes ou le supprime. Supprimer un groupe ne vous
désabonne jamais, et se désabonner retire la chaîne de ses groupes. Les groupes sont conservés sur votre
compte.

La page **Live**, accessible depuis la barre latérale, regroupe les directs : **Live now** pour les
chaînes en train de diffuser, dont le nombre s'affiche à côté du lien de la barre latérale, et
**Past streams** pour celles dont le direct s'est terminé récemment.

## Recherche et chaînes

Recherchez sur YouTube depuis le champ de recherche. Filtrez les résultats par vidéos, chaînes,
shorts, playlists ou directs. Une page de chaîne propose les onglets qu'offre la chaîne (vidéos,
directs, shorts, playlists, podcasts, sorties, émissions, cours et posts), une recherche au sein de
la chaîne et une section « à propos ». Les shorts s'ouvrent dans le lecteur classique ; il n'y a pas
encore de lecteur vertical pour les shorts.

## Importer vos données

Allez dans **Settings → Data** pour importer des abonnements, des playlists et l'historique de
visionnage. Les fichiers sont traités sur votre serveur et ne sont jamais envoyés ailleurs. Il n'y a
pas de source à choisir : déposez ou sélectionnez le fichier d'export, et le serveur reconnaît son
format d'après son contenu. Il affiche ensuite ce que contient le fichier (chaînes, playlists et
vidéos, uniquement les types qui ne sont pas vides) ; rien n'est importé tant que vous n'appuyez pas
sur le bouton d'import, et vous choisissez les types à importer lorsqu'il en contient plusieurs. Un
fichier qu'aucun importateur ne reconnaît est signalé par « Data format is not recognized », et rien
n'est ajouté. Les exports à apporter :

| Format         | Quoi exporter                                                                                                                                                                                                                                                                              | Ce que cela apporte                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| sousvide       | Dans sousvide, ouvrez Settings → Data et choisissez **Download backup**. Envoyez le fichier `.json`. Voir [sauvegarder votre bibliothèque](library.md#sauvegarder-votre-bibliothèque).                                                                                                     | Toute votre bibliothèque sauf les groupes d'abonnements                                      |
| Google Takeout | Sur [Google Takeout](https://takeout.google.com), choisissez YouTube et YouTube Music, puis abonnements, playlists et historique, avec JSON comme format d'historique. Envoyez le `.zip` complet, ou `subscriptions.csv`, les fichiers de playlist `… videos.csv` ou `watch-history.json`. | Abonnements, playlists, historique de visionnage                                             |
| TubeHaus       | Choisissez **TubeHaus backup** et envoyez le fichier `.json` de version 1. La sauvegarde conserve les dates de visionnage et les positions de reprise qui manquent dans l’export Invidious.                                                                                                | Abonnements, playlists, historique, Watch later, votes, chaînes masquées                     |
| Invidious      | Sur votre instance Invidious, ouvrez Settings → Import/Export data → Export data as JSON. Envoyez le fichier `.json`.                                                                                                                                                                      | Abonnements, playlists, historique de visionnage                                             |
| NewPipe        | Dans NewPipe, ouvrez Settings → Backup and restore → Export database, ou exportez les abonnements depuis l'onglet Subscriptions. Envoyez le `.zip` de la base de données ou le `.json` des abonnements.                                                                                    | Abonnements, playlists, historique avec positions (base de données) ou abonnements (`.json`) |
| FreeTube       | Dans FreeTube, ouvrez Settings → Data Settings et exportez les abonnements, les playlists ou l'historique. Envoyez un seul fichier `.db` exporté.                                                                                                                                          | L'un des trois : abonnements, playlists ou historique                                        |
| OPML           | Exportez les abonnements au format OPML depuis n'importe quel lecteur de flux qui le permet. Envoyez le fichier `.opml` ou `.xml`.                                                                                                                                                         | Abonnements uniquement                                                                       |

Pendant un import, le fil affiche sa progression. Les limites de taille des envois et le plafond
d'historique par utilisateur sont indiqués dans [limites de débit et de taille](../operate/limits.md).

Pour emporter votre bibliothèque de sousvide dans une autre application, voir [exporter vers une
autre application](library.md#exporter-vers-une-autre-application).
