---
title: Agent Skills
description: Instala las Agent Skills de sousvide para que un asistente de programación con IA pueda desplegar, configurar, operar y diagnosticar una instancia.
---

El repositorio incluye Agent Skills en el formato de [agentskills.io](https://agentskills.io). Un
asistente de programación con IA que las admita lee una skill cuando tu petición encaja con ella,
así que puedes pedirle en lenguaje natural que configure o arregle una instancia.

## Las skills

| Skill                   | Úsala para                                                                |
| ----------------------- | ------------------------------------------------------------------------- |
| `sousvide-deploy`       | Instalar sousvide con Docker Compose o desde el código fuente             |
| `sousvide-configure`    | Elegir ajustes: acceso, registro, proxy, límites                          |
| `sousvide-operate`      | Operar la instancia: monitorización, copias de seguridad, actualizaciones |
| `sousvide-troubleshoot` | Diagnosticar problemas de reproducción, conectividad y arranque           |

## Instalación

Con el comando `skills`:

```sh
npx skills add crutchcrew/sousvide
```

Con el marketplace de plugins de Claude Code:

```text
/plugin marketplace add crutchcrew/sousvide
/plugin install sousvide@sousvide
```

## Úsalas

Pide la tarea con tus propias palabras, por ejemplo «despliega sousvide con Docker Compose detrás de
Caddy» o «por qué se detiene la reproducción después de un minuto». El asistente elige la skill
correspondiente. Revisa los comandos que propone antes de que los ejecute en un servidor, sobre todo
cualquier cosa que afecte al volumen de datos.

Para la documentación en sí, en un formato que los asistentes leen bien, consulta
[llms.txt](llms-txt.md).
