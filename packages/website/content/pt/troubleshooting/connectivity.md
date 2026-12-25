---
title: Conectividade com o YouTube
description: Por que o YouTube pode bloquear o endereço de um servidor e por que o sousvide fixa o tráfego upstream em IPv4.
---

O YouTube pode bloquear ou desafiar o IP de saída de um servidor. Endereços de datacenter podem passar
por isso mesmo quando a reprodução funciona a partir de uma conexão residencial. Um endereço
residencial não garante acesso, e o sousvide não pode garantir que o IP de um provedor de hospedagem
vá funcionar.

O IPv6 não é uma alternativa no caminho de reprodução atual. O sousvide fixa o transporte upstream
compartilhado em IPv4 para que a requisição do player e as requisições de mídia usem o mesmo
endereço: as URLs de vídeo do Google ficam atreladas ao IP que as solicitou. Isso evita travamentos
causados pela troca entre IPv4 e IPv6; não elimina um bloqueio de IP. O caminho de reprodução precisa
de IPv4 de saída funcionando mesmo em um host dual-stack.

## Como saber se o YouTube está bloqueando o seu servidor

Procure estes sinais:

- **Uma página de vídeo diz "YouTube is blocking this server".** O servidor recebeu a verificação
  anti-bot do YouTube ("Sign in to confirm you're not a bot") para o vídeo. A API do player responde
  `503` com `blocked`. A página diz que isso normalmente se resolve sozinho em algumas horas.
- **Um banner diz "YouTube is unreachable right now. Showing saved data."** O circuito de feeds ou de
  navegação está aberto depois de falhas repetidas. O log tem
  `[upstream] <name>: open (<n> failures)` quando ele abre e uma linha para cada mudança de estado
  depois disso. O `/readyz` informa `upstreams` como false enquanto o circuito de navegação ou do
  player estiver aberto; use o [token de métricas](../operate/monitoring.md) para ver os detalhes.
- **Administradores veem "YouTube changed: <check> parser(s) failing".** Uma verificação canário que
  roda de hora em hora encontrou uma resposta que não consegue mais interpretar, e o log tem
  `[canary] <check>: shape changed`. Isso indica uma mudança no YouTube, e não no seu IP.

Para verificar se o host consegue alcançar o YouTube por IPv4, rode isto no servidor:

```sh
curl -4 -sS -o /dev/null -w '%{http_code}\n' https://www.youtube.com/
```

Um `200` significa que o HTTPS de saída por IPv4 funciona. Isso não prova que o YouTube vai servir
vídeo para o endereço, porque a verificação anti-bot é aplicada às requisições do player.

## O que fazer

1. Espere algumas horas e tente de novo; os bloqueios costumam se resolver sozinhos.
2. Garanta que o IPv4 de saída funciona e que nada no host faz o tráfego do seu servidor sair por
   endereços diferentes.
3. Mova o servidor para outra rede ou outro endereço, por exemplo de um datacenter para uma conexão
   doméstica, ou
   [envie o tráfego dele para o YouTube por um proxy](#rodando-em-um-endereço-de-nuvem). Nenhuma
   dessas opções tem funcionamento garantido.
4. Atualize para a [versão mais recente](../operate/upgrades.md) se o canário informar uma mudança no
   parser.
5. Peça ajuda com as linhas de log acima; veja
   [problemas de reprodução](playback.md#reportando-um-problema).

## Rodando em um endereço de nuvem

O YouTube mostra sua verificação anti-bot para muitos endereços de nuvem e de datacenter. Se o seu
servidor roda em um deles, você pode enviar o tráfego dele para o YouTube por um proxy HTTP com
outro endereço. Isso é opcional: o sousvide se conecta diretamente, a menos que você defina um
proxy.

Defina `SOUSVIDE_YOUTUBE_PROXY` com um proxy HTTP com suporte a CONNECT. Toda requisição para hosts
do Google e do YouTube passa então por ele: metadados, reprodução, mídia, legendas, imagens e feeds
de canais. O SponsorBlock, o Return YouTube Dislike e o download da AiSList continuam diretos.

O proxy precisa enviar todo esse tráfego a partir de um único endereço. As URLs de vídeo do Google
só funcionam a partir do endereço que as pediu, então um proxy que alterna entre endereços, ou entre
IPv4 e IPv6, interrompe a reprodução.

Com um proxy definido, o Google vê nessas requisições o endereço do proxy em vez do endereço do seu
servidor. O sousvide entrega cada nome de host ao proxy, e é o proxy que o resolve. O que o proxy
revela por sua vez, como as consultas DNS que ele faz a partir da sua rede, depende do proxy. Se o
proxy estiver fora do ar, as requisições falham: o sousvide não recorre a uma conexão direta.

O requisito de IPv4 e a verificação com `curl -4` acima valem para uma conexão direta. Para testar o
caminho pelo proxy, execute isto onde o proxy estiver acessível:

```sh
curl -x http://proxy:3128 -sS -o /dev/null -w '%{http_code}\n' https://www.youtube.com/
```

### Rotação de endereço

`SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` serve para um proxy que consegue trocar de endereço. Quando a
requisição de metadados ou do player de um vídeo recebe a verificação anti-bot, o sousvide envia um
POST para essa URL e espera até 45 segundos. Uma resposta 2xx significa que o proxy tem um novo
endereço.

O sousvide então recomeça tudo o que pertencia ao endereço antigo: seus clientes do YouTube, com uma
nova identidade de visitante, e as URLs de stream que ele tinha guardado. Ele tenta mais uma vez a
requisição que falhou. Se ela também falhar, você vê o erro de sempre. Um novo endereço não garante
que o YouTube o aceite.

- A verificação anti-bot pede um novo endereço, assim como uma busca que o Google responde com a
  página "Sorry...". Um vídeo privado ou com restrição de idade não
  pede.
- Requisições que falham ao mesmo tempo compartilham uma única rotação.
- As rotações têm pelo menos 60 segundos de intervalo e são no máximo três a cada 30 minutos. As
  seguintes são ignoradas.
- As buscas ficam com no máximo uma dessas três, e só quando ninguém abriu nem reproduziu um vídeo pela
  instância nos últimos 15 minutos, porque uma rotação pode parar os vídeos em reprodução. Até lá, uma
  busca recusada mostra o erro de sempre. Os 15 minutos também recomeçam quando o sousvide reinicia. Se
  sempre houver alguém assistindo, a busca continua recusada até a reprodução parar ou você
  trocar o endereço do proxy manualmente. Depois disso, reinicie o sousvide, porque ele guarda URLs de
  stream do endereço antigo.
- Uma rotação por causa da verificação anti-bot não espera: um vídeo que já estava tocando pode parar,
  porque as URLs de stream dele pertencem ao endereço antigo. Depois de qualquer rotação, isso também
  vale para um vídeo que ficou pausado por mais de 15 minutos. Recarregue a página.
- Cada rotação escreve uma linha de log `[youtube-proxy] rotation result=...` com o motivo e é
  contada em `sousvide_youtube_proxy_rotations_total` por `result` (`ok`, `failed` ou `skipped`).
  Enquanto as rotações são ignoradas pela mesma causa, só a primeira é registrada.
