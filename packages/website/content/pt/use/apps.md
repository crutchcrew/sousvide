---
title: Conecte apps
description: Use apps do Invidious como Yattee, Clipious e FreeTube com a sua instância por meio da API opcional compatível com o Invidious.
---

O sousvide ainda não tem um app próprio para celular ou TV; apps nativos para iOS e tvOS estão
planejados. Até lá, apps feitos para o [Invidious](https://invidious.io) podem usar a sua instância:
ela consegue responder à API do Invidious que esses apps falam, e eles transmitem o vídeo pelo seu
servidor do mesmo jeito que o app web.

## Ative a API

A API compatível com o Invidious vem desativada por padrão. Um administrador a ativa com
`SOUSVIDE_ENABLE_INVIDIOUS_API=on` (veja a
[configuração](../reference/environment-variables.md#api-compatível-com-o-invidious)). Com o arquivo
Compose do repositório, adicione-a em `environment` do serviço:

```yaml
services:
  sousvide:
    environment:
      SOUSVIDE_ENABLE_INVIDIOUS_API: 'on'
```

Depois recrie o contêiner, já que um simples restart mantém o ambiente antigo, espere até ele
informar que está saudável e confira se a API responde:

```sh
docker compose up -d --wait && curl -fsS https://sousvide.example.com/api/v1/stats
```

Com a API ativada, o `curl` imprime um documento JSON curto com `"branch":"sousvide"`; com ela
desativada, ele falha com um 404. Com `docker run`, adicione `-e SOUSVIDE_ENABLE_INVIDIOUS_API=on` e
recrie o contêiner do mesmo jeito.

Antes de ativá-la, saiba o seguinte:

- **Cada byte passa pelo seu servidor.** Vídeo, legendas e miniaturas são repassados para todos os
  apps, exatamente como para os navegadores, então planeje a banda.
- **Ela segue o seu modo de acesso.** Em uma instância privada, um app precisa fazer login com uma
  conta do sousvide. Em uma pública, ele pode navegar e reproduzir sem login, dentro dos
  [limites](../operate/limits.md) habituais.
- **Nem todo vídeo é reproduzido em um app.** Os apps precisam dos formatos de vídeo diretos que a API
  do Invidious descreve. Um vídeo que o YouTube só oferece por SABR, que o player web suporta, falha
  em um app com "No playable direct formats"; abra-o no navegador. Transmissões ao vivo podem
  falhar do mesmo jeito; quando a API retorna uma URL HLS para uma delas, os apps que suportam HLS a
  reproduzem.

## Configure um app

Use o endereço que você abre no navegador, como `https://sousvide.example.com`.

| App          | Onde                                                                   | Observações                                                                                                                                                         |
| ------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Yattee       | Locations, Add Location, Invidious e depois a URL da instância         | Em uma instância privada, adicione o seu nome de usuário e a sua senha do sousvide (autenticação Basic).                                                            |
| Clipious     | Settings, Servers, Add server e depois a URL da instância              | Em uma instância privada, use autenticação Basic com o seu nome de usuário e a sua senha do sousvide; um login só por token não consegue ler uma instância privada. |
| FreeTube     | Settings, General, API: Backend Invidious e depois a URL               | Funciona com instâncias privadas por meio de autenticação Basic.                                                                                                    |
| Materialious | A instância do Invidious no ambiente ou nas configurações dele         | Apenas instâncias públicas: ele só envia credenciais quando lê os dados da sua própria conta.                                                                       |
| LibRedirect  | Serviço YouTube, Invidious e depois a URL como instância personalizada | Envia links do YouTube para as próprias páginas do sousvide; funciona com ou sem a API ativada.                                                                     |

## Gerencie os apps conectados

Quando a API está ativada, **Settings → Security → Connected apps** lista os apps em que você fez
login com um token, com a data do último uso de cada um. Revogue um deles ali para desconectá-lo. Os
tokens também expiram depois de 180 dias sem uso, e alterar a sua senha desconecta todos os apps
conectados. Já os apps que usam autenticação Basic enviam a sua senha em cada requisição, então não
aparecem na lista; alterar a sua senha também os desconecta.

## O que funciona

Os apps podem pesquisar, abrir canais, playlists, comentários e os vídeos em alta, reproduzir vídeos e
transmissões ao vivo e, com login, ler e alterar as suas inscrições, playlists e histórico. Alguns
recursos do Invidious deliberadamente não são oferecidos, como a sincronização de preferências e a
exportação de dados; a [referência da API](../reference/api.md#api-compatível-com-invidious) lista todos os
endpoints e como cada um difere do Invidious.
