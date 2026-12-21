---
title: Documentação do sousvide
sidebarLabel: Introdução
description: O que é o sousvide, o que ele já faz hoje e por onde começar a instalá-lo, configurá-lo e operá-lo.
---

sousvide é um front-end do YouTube auto-hospedado e multiusuário. Seu servidor busca os metadados do
YouTube e repassa o vídeo para o navegador, então o navegador nunca entra em contato com o Google.
Contas, inscrições, histórico e playlists ficam em um único arquivo SQLite que é seu.

## O que ele faz

- Contas com login, convites e navegação anônima opcional.
- Um feed inicial com vídeos populares ainda não assistidos das suas inscrições, misturados com
  recomendações, e um feed de envios recentes.
- Inscrições em canais e importação do Google Takeout, TubeHaus, Invidious, NewPipe, FreeTube e OPML.
- Pesquisa do YouTube e páginas de canal com vídeos, shorts, transmissões ao vivo, playlists e
  postagens.
- Reprodução adaptativa, transmissões ao vivo com janela de DVR, capítulos, legendas e transcrição,
  comentários, SponsorBlock, AirPlay e picture-in-picture onde o navegador oferecer suporte.
- Histórico, curtidas, Watch Later, playlists e uma fila de reprodução.
- Uma API documentada e uma API opcional compatível com o Invidious, para que
  [apps existentes](use/apps.md) possam se conectar.
- Hospedagem com Docker, backups do banco de dados, métricas do Prometheus e verificações de saúde.

Ele ainda é pré-1.0 e pensado primeiro para a web. Mudanças incompatíveis podem acontecer, e a
[API](reference/api.md) está documentada, mas ainda não tem versionamento. Por enquanto, a interface do app
está só em inglês; a documentação traduzida mantém os nomes de botões e menus como aparecem na tela.
Veja a [comparação com outros front-ends](https://sousvide.crutchcrew.org/pt/compare/).

## Como funciona

O navegador conversa apenas com o seu servidor sousvide. O servidor pede ao YouTube as informações e
os streams dos vídeos e depois repassa os segmentos de vídeo e as miniaturas para o navegador. Os
tokens de reprodução exigidos pelo YouTube são gerados no servidor. Como toda requisição ao Google
sai do seu servidor, o endereço IP dele importa: veja
[conectividade com o YouTube](troubleshooting/connectivity.md).

## Por onde começar

- Chegou agora: o [início rápido](getting-started/quick-start.md) coloca uma instância no ar com
  Docker Compose, e os [requisitos](getting-started/requirements.md) listam o que planejar.
- Instalação: [Docker e Compose](install/docker.md), [a partir do código-fonte](install/source.md)
  ou [atrás de um proxy reverso](install/reverse-proxy.md).
- Configuração: [acesso e contas](configure/access.md), o checklist para uma
  [instância pública](configure/public-instance.md) e as
  [variáveis de ambiente](reference/environment-variables.md).
- Operação: [monitoramento](operate/monitoring.md), [backups](operate/backups.md),
  [atualizações](operate/upgrades.md) e [limites](operate/limits.md).
- Uso: [assistir](use/watching.md), [inscrições](use/subscriptions.md),
  [biblioteca](use/library.md), [configurações](use/settings.md) e [apps](use/apps.md).
- Algo quebrou: solução de problemas de [reprodução](troubleshooting/playback.md) e de
  [conectividade com o YouTube](troubleshooting/connectivity.md).
- Usando um assistente de IA: [Agent Skills](ai/skills.md) e [llms.txt](ai/llms-txt.md).

## Licença e código-fonte

sousvide é licenciado sob a [AGPL-3.0](https://github.com/crutchcrew/sousvide/blob/main/LICENSE). Uma instância precisa oferecer o
código-fonte correspondente às pessoas que a usam pela rede. O link para o código-fonte no rodapé
cumpre essa oferta para a versão distribuída. Se você modificar a aplicação, disponibilize o
código-fonte da versão que está rodando por meio desse link.
