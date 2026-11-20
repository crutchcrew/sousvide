---
title: Atualizações
description: Faça backup, atualize a imagem ou o checkout e volte atrás se uma atualização falhar.
---

## Antes de atualizar

Leia as notas da versão de destino na [página de Releases do GitHub](https://github.com/crutchcrew/sousvide/releases) e faça antes um backup consistente dos dados, das chaves e da configuração.
Anote a versão que você roda agora (veja abaixo). Antes da v1, uma versão pode mudar o esquema de
formas que exigem um banco de dados novo e uma nova importação do Takeout; não presuma que toda versão
suporta atualização no lugar.

### Confira a versão em execução

- `GET /healthz` responde `ok v<version>`.
- O link para o código-fonte no rodapé da página diz "Release v<version> and source code". Usuários com login o encontram no fim da barra lateral.
- Para a tag da imagem, rode `docker compose images sousvide` ou `docker inspect --format '{{.Config.Image}}' sousvide`.

## Atualize

Com Compose, atualize `SOUSVIDE_VERSION` no `.env` da raiz para a tag da versão escolhida, sem o `v`,
e depois:

```sh
docker compose pull sousvide
docker compose up -d sousvide
docker compose logs --tail 100 sousvide
```

As migrações rodam na inicialização. Com
`docker run`, baixe `ghcr.io/crutchcrew/sousvide:<version>`, pare e remova o contêiner antigo e depois
recrie-o com o mesmo volume e o mesmo ambiente seguindo o [guia do Docker](../install/docker.md). Não
remova o volume de dados. A partir do código-fonte, faça checkout da versão, instale com a versão
fixada do Bun, refaça o build e reinicie seguindo o [guia do código-fonte](../install/source.md).

## Verifique

1. Espere o contêiner informar `healthy`: `docker compose ps sousvide` com Compose, ou
   `docker inspect --format '{{.State.Health.Status}}' sousvide` com `docker run`.
2. Confira se `curl --fail http://localhost:7676/healthz` mostra a nova versão e se `curl --fail http://localhost:7676/readyz` retorna 200.
3. Leia os logs de inicialização em busca de erros, depois faça login e abra suas inscrições e seu histórico.

## Volte atrás

Se uma atualização falhar depois de alterar o banco de dados, restaure o backup anterior à atualização (veja [restauração](backups.md#restauração)) e volte `SOUSVIDE_VERSION`
para a tag anterior antes de iniciar. Rodar uma imagem mais antiga sobre um banco de dados já migrado não é uma forma confiável de voltar atrás.
