---
title: Endpoints
description: Os endpoints de saúde, métricas, documentação e llms.txt que uma instância expõe, e quem pode acessá-los.
---

Estes endpoints são destinados a operadores, monitoramento e ferramentas. Eles não são uma API pública
estável.

| Caminho                       | Finalidade                                                        | Acesso                                                     |
| ----------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------- |
| `/healthz`                    | Verificação de liveness usada pelo healthcheck do contêiner       | Sempre aberto, mesmo no modo privado                       |
| `/readyz`                     | Verificação de prontidão                                          | Sempre aberto; detalhes com o token de métricas            |
| `/metrics`                    | Métricas do Prometheus                                            | Bearer `SOUSVIDE_METRICS_TOKEN`; 404 sem token em produção |
| `/docs`                       | A documentação da versão que a instância roda                     | Administradores; todos com `SOUSVIDE_PUBLIC_DOCS=true`     |
| `/docs/<page>.md`             | Uma página da documentação em Markdown                            | Igual a `/docs`                                            |
| `/llms.txt`, `/llms-full.txt` | Índice e texto completo da documentação para modelos de linguagem | Igual a `/docs`                                            |

## /healthz

`GET /healthz` retorna `200` com `ok v<version>` quando o banco de dados está acessível e `503` com
`error v<version>` caso contrário. A imagem Docker o verifica a cada 30 segundos.

## /readyz

`GET /readyz` retorna `200` quando o banco de dados, as migrações, os circuitos upstream e o gerador
de tokens de reprodução estão prontos, ou `503` quando algum deles está degradado. Sem um token, o
corpo é só `ok` ou `degraded`. Com `Authorization: Bearer <SOUSVIDE_METRICS_TOKEN>`, ele retorna JSON
com `status` e um objeto `checks` (`database`, `migrations`, `upstreams`, `minter`). As respostas
nunca são armazenadas em cache.

## /metrics

`GET /metrics` serve métricas do Prometheus em formato texto. Com `SOUSVIDE_METRICS_TOKEN` definido,
envie `Authorization: Bearer <token>`. Sem um token, a produção retorna `404`; fora de produção, só
requisições diretas via loopback sem cabeçalhos de encaminhamento conseguem fazer a coleta. Veja
[monitoramento](../operate/monitoring.md) para um job de coleta, o painel do Grafana e os alertas.

## /docs

Toda instância serve em `/docs` a documentação da versão que roda. As páginas são empacotadas durante
o build, então sempre correspondem à versão em execução.

- Administradores sempre podem abrir `/docs`.
- Com `SOUSVIDE_PUBLIC_DOCS=true`, todos podem, incluindo visitantes sem login e instâncias no modo
  de acesso privado.
- Caso contrário, visitantes sem login são redirecionados para o login (os arquivos Markdown, de
  pesquisa e `llms` respondem 401 em vez disso), e usuários logados que não são administradores
  recebem um 404. Isso vale também no modo de acesso público.

Acrescente `.md` ao caminho de uma página para obter o código-fonte em Markdown dela, por exemplo
`/docs/install/docker.md`. Uma instância mostra sua documentação no idioma
da interface; páginas sem tradução aparecem em inglês.

## /llms.txt e /llms-full.txt

`/llms.txt` lista as páginas da documentação com uma descrição de uma linha para cada.
`/llms-full.txt` reúne todas as páginas em um único arquivo. Os dois seguem a convenção
[llms.txt](https://llmstxt.org/) e têm as mesmas regras de acesso que `/docs`. Veja
[llms.txt](../ai/llms-txt.md).
