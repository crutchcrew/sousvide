---
title: Agent Skills
description: Installez les Agent Skills de sousvide pour qu'un assistant de code IA puisse déployer, configurer, exploiter et dépanner une instance.
---

Le dépôt fournit des Agent Skills au format [agentskills.io](https://agentskills.io). Un assistant de
code IA qui les prend en charge lit une skill lorsque votre demande y correspond : vous pouvez donc
lui demander en langage courant d'installer ou de réparer une instance.

## Les skills

| Skill                   | À utiliser pour                                                         |
| ----------------------- | ----------------------------------------------------------------------- |
| `sousvide-deploy`       | Installer sousvide avec Docker Compose ou depuis les sources            |
| `sousvide-configure`    | Choisir les réglages : accès, inscription, proxy, limites               |
| `sousvide-operate`      | Exploiter l'instance : supervision, sauvegardes, mises à jour           |
| `sousvide-troubleshoot` | Diagnostiquer les problèmes de lecture, de connectivité et de démarrage |

## Installation

Avec la commande `skills` :

```sh
npx skills add crutchcrew/sousvide
```

Avec la marketplace de plugins de Claude Code :

```text
/plugin marketplace add crutchcrew/sousvide
/plugin install sousvide@sousvide
```

## Les utiliser

Formulez la tâche avec vos propres mots, par exemple « déploie sousvide avec Docker Compose derrière
Caddy » ou « pourquoi la lecture s'arrête-t-elle au bout d'une minute ». L'assistant choisit la skill
correspondante. Relisez les commandes qu'il propose avant qu'il les exécute sur un serveur, en
particulier tout ce qui touche au volume de données.

Pour la documentation elle-même dans un format que les assistants lisent bien, voir
[llms.txt](llms-txt.md).
