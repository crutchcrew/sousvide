---
title: Bibliothèque
description: Historique de visionnage, vidéos aimées, À regarder plus tard, playlists et contenu masqué.
---

La barre latérale renvoie vers votre bibliothèque : **Playlists**, **Watch later** et **History**.
**Liked** ouvre la page Playlists, à côté de Watch later. Il faut un compte pour y accéder.

## Historique

**History** liste les vidéos que vous avez regardées, groupées par jour. Le champ de recherche
au-dessus de la liste retrouve les vidéos par titre ou par nom de chaîne. **Mark as watched**, dans
le menu d'une vidéo, ajoute une vidéo que vous avez vue ailleurs. Retirez une vidéo avec son bouton de
suppression, ou utilisez **Clear all history**. Le lecteur mémorise votre position pour qu'une vidéo
reprenne là où vous l'avez laissée.
Pour récupérer l'historique d'une autre application, voir
[importer vos données](subscriptions.md#importer-vos-données). Une instance conserve au plus 50 000
entrées d'historique par utilisateur, en gardant les plus récentes ; voir
[limites de débit et de taille](../operate/limits.md).

## Session privée

Pour regarder quelque chose sans l'enregistrer, ouvrez le menu du compte et choisissez **Start
private session**. La session ne concerne que cet onglet, d'une page à l'autre et après un
rechargement, jusqu'à ce que vous ouvriez **Private** (une icône de masque sur un écran étroit) dans
l'en-tête et choisissiez **End private session**. Vos paramètres ne changent pas et vos autres
onglets continuent d'enregistrer.

Pendant la session, les vidéos regardées ne sont pas ajoutées à l'historique, les positions
enregistrées restent telles quelles, et rien de ce que vous voyez ou ouvrez dans le fil d'accueil
n'influence vos recommandations. Ce qui était déjà en cours au début de la session, comme
l'enregistrement d'une position ou le chargement du fil d'accueil, est tout de même enregistré. Une
vidéo regardée pendant la session reste non enregistrée après sa fin, jusqu'à ce que vous l'ouvriez
de nouveau. Un lien ouvert dans un nouvel onglet n'est pas privé et est enregistré comme d'habitude.
Un onglet dupliqué peut aussi démarrer en privé : vérifiez si **Private** apparaît dans l'en-tête.

Si le navigateur bloque le stockage de l'onglet, l'application ne peut pas savoir si l'onglet est
privé. L'en-tête affiche alors **Not recording** (un point d'interrogation sur un écran étroit), et
rien n'est enregistré dans cet onglet jusqu'à ce que vous l'ouvriez et choisissiez **Record in this
tab**. Cela fonctionne dès que le navigateur autorise le stockage.

Une session privée ne vous rend pas anonyme. Elle ne couvre pas :

- L'historique de votre navigateur.
- Les journaux du serveur et d'un proxy placé devant lui, ni les détails des vidéos que le serveur met en
  cache pour tout le monde.
- Les requêtes du serveur vers YouTube et d'autres services.
- Ce que vous faites volontairement : enregistrer, aimer, masquer ou vous abonner, **Mark as watched**, et
  modifier les paramètres.

## J'aime et À regarder plus tard

Aimez une vidéo avec le bouton « j'aime » sous le lecteur. Les vidéos aimées sont listées sous
**Liked**. Mettez une vidéo de côté avec **Save to Watch later** sur la page de visionnage ou dans le
menu d'une vidéo ; elle est listée sous **Watch later**. Les deux s'ouvrent sur une page de playlist,
où vous pouvez retirer des vidéos.

## Playlists

Enregistrez une vidéo dans une playlist avec **Save to playlist** sur la page de visionnage ou dans
le menu d'une vidéo. La même boîte de dialogue permet de créer une nouvelle playlist. Sur
**Playlists**, chaque playlist indique son nombre de vidéos, sa confidentialité et sa dernière mise
à jour.

Sur une page de playlist, vous pouvez :

- la lire avec **Play**, ou en ordre aléatoire avec **Shuffle** ;
- modifier son nom et sa description ;
- régler sa confidentialité sur **private**, **unlisted** ou **public** (les nouvelles playlists sont
  privées) ;
- réordonner les vidéos en les faisant glisser, ou avec les flèches haut et bas ;
- retirer des vidéos, ou supprimer la playlist.

Une playlist privée reste privée quel que soit le mode d'accès. Les playlists publiques et non
répertoriées ne sont visibles des visiteurs anonymes que lorsque l'instance est en mode d'accès
public.

Vous pouvez aussi copier une playlist YouTube dans vos propres playlists avec
**Copy to my playlists**. Les mix radio de YouTube ne sont pas pris en charge.

## Contenu masqué

Masquez une vidéo ou une chaîne depuis le menu d'une vidéo. Dans **Settings → Hidden content**, les
chaînes et vidéos masquées sont listées, chacune avec une action pour la rétablir.

- Une chaîne masquée disparaît de votre fil des abonnements et des recommandations. Vous restez
  abonné, et ses vidéos récentes apparaissent dans l'onglet **Hidden** du
  [fil des abonnements](subscriptions.md#fil-des-abonnements).
- Une vidéo masquée disparaît de vos fils et de vos listes. Masquer une vidéo ne modifie pas vos
  recommandations.

**Not interested** et **Don't recommend channel** sont distincts : ils n'affectent que les
recommandations. Voir [paramètres de recommandation](settings.md#recommandations).

## Sauvegarder votre bibliothèque

Ouvrez **Settings → Data** et choisissez **Download backup** pour obtenir un seul fichier `.json`
avec toute votre bibliothèque : abonnements, playlists avec leur confidentialité, leur description
et leur ordre, Watch later, vidéos aimées et non aimées, historique avec votre position dans chaque
vidéo, chaînes et vidéos masquées. Les playlists privées sont incluses : gardez donc ce fichier pour
vous. Votre compte, vos paramètres, vos groupes d'abonnements et vos choix de recommandation (**Not interested**, **Don't
recommend channel**) n'y figurent pas.

Au départ, tout est coché. La sauvegarde ne contient que ce qui est coché : pour qu'elle soit
complète, laissez toutes les cases cochées.

Pour la restaurer, [importez le fichier](subscriptions.md#importer-vos-données) sur la même page,
sur ce serveur ou un autre. L'import n'ajoute que ce qui manque : vos votes actuels et les positions
plus récentes sont conservés, et les vidéos manquantes sont placées en haut de votre playlist du
même titre. Si cette playlist est partagée plus largement que celle de la sauvegarde, celle de la
sauvegarde est ajoutée séparément, avec « (imported) » dans son titre.

Un fichier venant d'une autre application n'ajoute jamais de vidéos à une playlist que vous partagez.
Si votre playlist du même titre est publique ou non listée, elles vont dans une playlist privée
distincte, avec « (imported) » dans son titre.

## Exporter vers une autre application

Pour emporter votre bibliothèque dans une autre application, choisissez son format dans la même
section de **Settings → Data**, décochez ce que vous ne voulez pas inclure et téléchargez le
fichier. Ce qu'un format ne peut pas contenir y est indiqué avec la raison.

| Format          | Pour                                                                      | Ce qu'il conserve                                                                                                                                                       |
| --------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| sousvide backup | sousvide, sur ce serveur ou un autre                                      | Tout sauf les groupes d'abonnements : abonnements, playlists, vidéos aimées et non aimées, Watch later, historique avec heures et positions, chaînes et vidéos masquées |
| Google Takeout  | Applications qui importent un Google Takeout, comme LibreTube et TubeHaus | Abonnements, playlists avec leur description et leur confidentialité, vidéos aimées, Watch later, historique avec heures mais sans positions                            |
| FreeTube        | FreeTube                                                                  | Abonnements, playlists avec leur description, vidéos aimées dans Favorites, Watch later, historique avec heures et positions                                            |
| Invidious       | Invidious                                                                 | Abonnements, playlists avec leur description et leur confidentialité, vidéos aimées et Watch later sous forme de playlists privées, historique sans heures ni positions |
| TubeHaus        | TubeHaus                                                                  | Abonnements, playlists, vidéos aimées et Watch later sous forme de playlists, historique sans heures ni positions                                                       |
| OPML            | Lecteurs de flux et toute application qui importe OPML                    | Abonnements uniquement                                                                                                                                                  |

Les formats pour NewPipe et Piped :

| Format                | Pour                      | Ce qu'il conserve                                                                                                 |
| --------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| NewPipe               | NewPipe 0.27 ou ultérieur | Abonnements, playlists, vidéos aimées et Watch later sous forme de playlists, historique avec heures et positions |
| NewPipe subscriptions | NewPipe                   | Abonnements uniquement                                                                                            |
| Piped                 | Piped                     | Abonnements, playlists, vidéos aimées et Watch later sous forme de playlists                                      |

L'import du fichier NewPipe remplace tous les abonnements, l'historique et les playlists de NewPipe,
même les types de données que vous n'avez pas inclus. Dans NewPipe, ouvrez **Settings → Backup and
restore**, choisissez **Export database** pour garder une copie, puis **Import database**. Le
fichier NewPipe subscriptions ne remplace rien : **Import subscriptions**, au même endroit, ajoute
ses chaînes aux vôtres.

Pour garder ce que NewPipe contient déjà, fusionnez-le d'abord avec votre bibliothèque :

1. Dans NewPipe, ouvrez **Settings → Backup and restore** et choisissez **Export database**.
2. [Importez ce ZIP](subscriptions.md#importer-vos-données) dans sousvide, qui l'ajoute à votre
   bibliothèque.
3. Exportez vers NewPipe en laissant tous les types de données cochés, puis importez ce fichier dans
   NewPipe.

Vous perdez tout de même les groupes de chaînes, les playlists en ligne enregistrées, l'historique
de recherche, le nombre de visionnages de chaque vidéo et tout ce qui vient d'autres services que
YouTube. Les playlists nommées « Watch later » ou « Liked videos » reviennent avec « (imported) » en
plus.

Le fichier Piped est un ZIP que Piped ne sait pas ouvrir : décompressez-le d'abord. Importez ensuite
`subscriptions.json` sur la page Subscriptions de Piped et `playlists.json` sur sa page Playlists.
Les playlists vides n'y figurent pas, et importer deux fois `playlists.json` crée ses playlists en
double.

Dans Invidious, ouvrez **Settings → Import/export data** et choisissez **Import Invidious JSON
data**. Par défaut, Invidious accepte au plus 500 vidéos par playlist : l'export divise donc une
playlist plus longue en plusieurs parties, comme « Mix » et « Mix (part 2) » ; pour TubeHaus, la
limite est de 5 000. Si la limite de votre serveur Invidious est plus basse, l'importation s'arrête
à la première playlist qui la dépasse. Importer deux fois le même fichier dans Invidious crée ses
playlists en double.

Les fichiers Google Takeout et FreeTube sont des archives ZIP. Décompressez-les d'abord : la plupart
des applications prennent les fichiers qu'elles contiennent un par un. Dans FreeTube, ouvrez
**Settings → Data** et choisissez `freetube-profiles.db` pour **Import Subscriptions**,
`freetube-playlists.db` pour **Import Playlists** et `freetube-history.db` pour **Import History**.
Une vidéo importée remplace son entrée dans l'historique de FreeTube, même si celle-ci est plus
récente : enregistrez d'abord une copie avec **Export History**.

Pour déplacer votre bibliothèque d'un serveur sousvide à un autre, utilisez la sauvegarde sousvide.
Réimporté dans sousvide, un fichier Google Takeout ou FreeTube perd les positions ainsi que la
description et la confidentialité des playlists : un Takeout n'a pas de positions, et sousvide ne
lit pas le reste. Il refuse aussi un Takeout de plus de 200 fichiers de playlists, en comptant Watch
later, les vidéos aimées et `playlists.csv`.
