---
title: Início rápido
description: Suba uma instância com Docker Compose, crie a primeira conta de administrador e descubra os próximos passos.
---

Não existe instância pública: você roda a sua. Esta página usa Docker Compose. Para `docker run`, um
build a partir do código-fonte ou um serviço na internet, siga os links no final.

## Antes de começar

Instale o Docker com o plugin Compose. Veja os [requisitos](requirements.md) de CPU, memória, disco e
rede. Escolha uma versão na
[página de Releases do GitHub](https://github.com/crutchcrew/sousvide/releases) e use a tag dela sem o
`v` inicial. Fixe uma versão explícita para que uma reinicialização não selecione silenciosamente uma
versão nova; as [tags da imagem](../install/docker.md) incluem `latest` para a versão estável mais
recente e `nightly` para o build mais recente de `main`.

## Inicie a instância

1. Baixe o `compose.yaml` da versão para um diretório novo:

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. Crie um arquivo `.env` ao lado dele:

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   ```

3. Inicie e verifique se está saudável:

   ```sh
   docker compose up -d --wait
   curl --fail http://localhost:7676/healthz
   ```

   A primeira inicialização cria o banco de dados e aplica as migrações. A porta fica vinculada a
   `127.0.0.1` até você definir `SOUSVIDE_BIND_IP`.

4. Abra <http://localhost:7676> e cadastre-se. Em uma instância vazia, a primeira conta vira a de
   administrador, sem convite e em qualquer modo de cadastro.

Faça isso enquanto só você consegue acessar o serviço. Em um host remoto, use o túnel SSH descrito em
[Docker e Compose](../install/docker.md#crie-a-primeira-conta-de-administrador).

## Próximos passos

- Crie convites para outras pessoas: veja [acesso e contas](../configure/access.md).
- Traga seus dados: veja [inscrições](../use/subscriptions.md#importe-seus-dados).
- Coloque a instância atrás de HTTPS: veja [proxies reversos e HTTPS](../install/reverse-proxy.md) e
  depois o [checklist de instância pública](../configure/public-instance.md).
- Configure [backups](../operate/backups.md) e [monitoramento](../operate/monitoring.md).
- Deixe um assistente de IA fazer a configuração com as [Agent Skills](../ai/skills.md).
