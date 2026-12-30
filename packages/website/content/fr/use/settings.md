---
title: Paramètres
description: Les paramètres de profil, d'apparence, du lecteur, de sécurité, de données, de recommandations et de contenu masqué.
---

Ouvrez **Settings** depuis le menu utilisateur dans l'en-tête. Il comporte sept onglets. L'apparence
et les recommandations sont enregistrées dès que vous les modifiez ; les autres formulaires ont un
bouton d'enregistrement.

## Profil

Définissez votre nom d'affichage et une adresse e-mail facultative. Le profil contient aussi votre
avatar :

- Envoyez une image (JPEG, PNG, WebP, GIF ou AVIF). Le serveur la réencode en WebP, et les envois sont
  limités à 2 Mio.
- Ou importez votre Gravatar. Si vous vous inscrivez avec une adresse e-mail, le serveur cherche un
  Gravatar une fois. Sans image, vos initiales la remplacent.

## Apparence

- **Theme** : system, light ou dark. System suit votre appareil.

Le choix s'applique immédiatement et il est enregistré dans votre compte et dans un cookie, afin que
les pages hors connexion correspondent.

## Lecteur

- **Send playback diagnostics** : désactivé par défaut. Voir
  [problèmes de lecture](../troubleshooting/playback.md#envoyer-des-diagnostics-de-lecture).
- **Arrow key skip** : la distance de saut des flèches gauche et droite, et d'un double toucher de
  part et d'autre de la vidéo, de 5 à 60 secondes par pas de 5.
  La valeur par défaut est 10.
- **Keyboard shortcuts** : activé par défaut. Active ou désactive les touches de lettres, de
  chiffres et de ponctuation sur la page de lecture. Espace, Échap, Début, Fin et les flèches ne
  sont pas concernées. Voir [les commandes du lecteur](watching.md#commandes-du-lecteur).
- **Preferred quality** : Auto, une résolution de 144p à 2160p, ou Max. La valeur par défaut est
  Auto.
- **Preferred quality on cellular** : les mêmes choix, utilisés sur une connexion cellulaire.
- **Minimum offered quality** : la plus basse résolution, de 144p à 2160p, que propose le lecteur. La
  valeur par défaut est 144p.
- **Show dislikes** : activé par défaut. Affiche le nombre estimé de « je n'aime pas » fourni par
  Return YouTube Dislike à côté du bouton « je n'aime pas ». Voir
  [nombre de « je n'aime pas »](watching.md#nombre-de-je-naime-pas).
- **SponsorBlock** : un interrupteur pour utiliser les segments, un interrupteur
  **Show segments only on hover** (désactivé par défaut ; sur un écran tactile, les segments
  s'affichent chaque fois que les commandes du lecteur sont visibles), et deux cases à cocher par
  catégorie : **Segment** et **Skip button**. Par défaut, seul le bouton de saut est activé, pour les
  sponsors, les entractes et les intros, les cartes de fin et les génériques, les passages non
  musicaux et l'accès exclusif. Rien n'est sauté automatiquement. Voir
  [SponsorBlock](watching.md#sponsorblock).

Sélectionnez **Save player settings** pour conserver vos modifications.

## Sécurité

Changez votre mot de passe (au moins 8 caractères) ou supprimez votre compte. Changer de mot de passe
déconnecte vos autres navigateurs et toutes les applications connectées. Lorsque l'API compatible
Invidious est activée sur l'instance, **Connected apps** liste les applications auxquelles vous vous
êtes connecté avec un jeton ; révoquez-en une pour la déconnecter (voir
[connecter des applications](apps.md)).

Supprimer un compte efface définitivement
vos abonnements, playlists, vidéos de playlists, historique et j'aime. Le dernier administrateur ne
peut pas supprimer son compte ; promouvez d'abord un autre utilisateur.

## Données

Importez des abonnements, des playlists et l'historique de visionnage depuis Google Takeout,
TubeHaus, Invidious, NewPipe, FreeTube ou un fichier OPML. Voir
[importer vos données](subscriptions.md#importer-vos-données).

**Download backup** enregistre toute votre bibliothèque, sauf les groupes d'abonnements, dans un fichier que vous pouvez réimporter.
Voir [sauvegarder votre bibliothèque](library.md#sauvegarder-votre-bibliothèque).

La même section crée un fichier pour une autre application. Voir [exporter vers une autre
application](library.md#exporter-vers-une-autre-application).

## Recommandations

Choisissez quels types de vidéo peuvent apparaître dans vos recommandations : les VOD (directs
passés), les directs et les stations (flux 24 h/24). Les VOD et les stations sont activées par
défaut, les directs sont désactivés. Désactiver les VOD les retire aussi du fil d'accueil pour vos
abonnements ; la page **Live** les affiche toujours dans **Past streams**.

Sous **History**, **Watch History** et **Video watch progress** déterminent si les vidéos que vous
regardez et votre position dans celles-ci sont enregistrées. Les deux sont activés par défaut. Avec
**Watch History** activé, le fil d'accueil enregistre aussi les vidéos qu'il vous a montrées et
celles que vous avez ouvertes, et s'en sert pour ajuster vos recommandations ; ces enregistrements
sont supprimés au bout de 30 jours. Désactiver l'historique arrête les deux enregistrements et
conserve ce qui existe déjà. Les recommandations s'affichent toujours, et **Not interested** et
**Don't recommend channel** s'appliquent toujours, mais rien de nouveau n'est appris de ce que le fil
vous montre ni de ce que vous ouvrez. Effacer l'historique sur la page History supprime votre
historique de visionnage et les enregistrements du fil d'accueil ; les comptes déjà ajoutés aux
totaux quotidiens anonymes de l'instance restent.

Lorsque l'instance utilise l'[AiSList](../reference/environment-variables.md#filtre-aislist),
**Hide AI-generated channels** écarte de vos recommandations les chaînes figurant sur cette liste
communautaire de contenus générés par IA. C'est activé par défaut ; désactivez-le pour les revoir.
La case n'est pas affichée lorsque l'AiSList est désactivée sur l'instance.

**Search suggestions** propose des recherches pendant que vous tapez dans les champs de recherche du
site. C'est activé par défaut. Le serveur envoie alors la requête inachevée à YouTube, et votre
navigateur ne contacte que le serveur ; un lien YouTube collé, ou une adresse qui commence par
`http://` ou `https://`, n'est pas envoyé, mais toute autre adresse l'est. Désactivez l'option pour
que rien ne soit envoyé avant que vous lanciez la recherche. Sur une instance publique, les
visiteurs non connectés ont la même case en bas de chaque page, et leur choix est conservé dans leur
navigateur.

Cet onglet liste aussi les chaînes et les vidéos que vous avez demandé à sousvide de ne pas
recommander, avec une action **Allow** pour chacune.

## Contenu masqué

Les chaînes et vidéos masquées, avec une action pour rétablir chacune. Voir
[contenu masqué](library.md#contenu-masqué).
