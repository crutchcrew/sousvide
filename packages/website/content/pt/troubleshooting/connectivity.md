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
   doméstica. Nenhuma das duas opções tem funcionamento garantido.
4. Atualize para a [versão mais recente](../operate/upgrades.md) se o canário informar uma mudança no
   parser.
5. Peça ajuda com as linhas de log acima; veja
   [problemas de reprodução](playback.md#reportando-um-problema).
