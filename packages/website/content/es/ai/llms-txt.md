---
title: llms.txt
description: Cómo los modelos de lenguaje y los asistentes de programación pueden leer la documentación de sousvide como Markdown sin formato.
---

La documentación está disponible en formatos pensados para modelos de lenguaje y asistentes de
programación, siguiendo la convención [llms.txt](https://llmstxt.org/).

| Archivo           | Contenido                                                                                                        |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| `/llms.txt`       | Un breve resumen y un enlace a cada página, con una descripción de una línea para cada una                       |
| `/llms-full.txt`  | Todas las páginas en un solo archivo, en el orden de la barra lateral, cada una con su título y la URL de origen |
| `/docs/<page>.md` | Una página en Markdown, con su título y su descripción al principio                                              |

Los enlaces de estos archivos son absolutos. En `llms.txt` y en los archivos de cada página apuntan a
la versión `.md` de cada página; la línea `Source:` de cada página en `llms-full.txt` indica su
dirección web.

## En el sitio web y en una instancia

El sitio web sirve estos archivos para la última versión. Cada instancia sirve los archivos de la
versión que ejecuta, en las mismas rutas de su propio origen. Por ejemplo, una instancia en
`https://sousvide.example.com` sirve `https://sousvide.example.com/llms.txt`.

El acceso a los archivos de una instancia sigue al de `/docs`: la administración siempre puede
leerlos, y todo el mundo puede cuando `SOUSVIDE_PUBLIC_DOCS=true`. En caso contrario, una petición
sin sesión iniciada para estos archivos recibe 401 (las páginas, en cambio, redirigen al inicio de
sesión), y un usuario con sesión iniciada que no es administrador recibe 404. Consulta
[endpoints](../reference/endpoints.md#docs).

## Cómo usarlos

- Apunta un asistente al `llms.txt` de la instancia que ejecutas, para que sus respuestas
  correspondan a tu versión.
- Da a un asistente la URL `.md` de una sola página cuando solo necesites un tema.
- Para un asistente que pueda ejecutar comandos en tu servidor, instala en su lugar las
  [Agent Skills](skills.md); le indican cómo desplegar, configurar, operar y diagnosticar una
  instancia.
