---
title: llms.txt
description: Comment les modèles de langage et les assistants de code peuvent lire la documentation de sousvide en Markdown brut.
---

La documentation est disponible dans des formats destinés aux modèles de langage et aux assistants de
code, selon la convention [llms.txt](https://llmstxt.org/).

| Fichier           | Contenu                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| `/llms.txt`       | Un court résumé et un lien vers chaque page, avec une description d'une ligne pour chacune                         |
| `/llms-full.txt`  | Toutes les pages dans un seul fichier, dans l'ordre de la barre latérale, chacune avec son titre et son URL source |
| `/docs/<page>.md` | Une page en Markdown, avec son titre et sa description en tête                                                     |

Les liens de ces fichiers sont absolus. Dans `llms.txt` et dans les fichiers de page, ils pointent vers
la version `.md` de chaque page ; la ligne `Source:` de chaque page dans `llms-full.txt` donne son
adresse web.

## Sur le site web et sur une instance

Le site web sert ces fichiers pour la dernière version. Chaque instance sert les fichiers de la
version qu'elle exécute, aux mêmes chemins sur sa propre origine. Par exemple, une instance sur
`https://sousvide.example.com` sert `https://sousvide.example.com/llms.txt`.

L'accès aux fichiers d'une instance suit celui de `/docs` : les administrateurs peuvent toujours les
lire, et tout le monde le peut lorsque `SOUSVIDE_PUBLIC_DOCS=true`. Sinon, une requête non connectée
pour ces fichiers reçoit 401 (les pages redirigent plutôt vers la connexion), et un utilisateur
connecté qui n'est pas administrateur reçoit 404. Voir
[points d'accès](../reference/endpoints.md#docs).

## Les utiliser

- Indiquez à un assistant le `llms.txt` de l'instance que vous exécutez, pour que ses réponses
  correspondent à votre version.
- Donnez l'URL `.md` d'une seule page à un assistant lorsque vous n'avez besoin que d'un sujet.
- Pour un assistant capable d'exécuter des commandes sur votre serveur, installez plutôt les
  [Agent Skills](skills.md) ; elles lui indiquent comment déployer, configurer, exploiter et dépanner
  une instance.
