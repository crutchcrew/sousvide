---
title: Inscrições e o feed inicial
sidebarLabel: Inscrições
description: Inscreva-se em canais, acompanhe o feed inicial e o feed de inscrições e importe inscrições de outros apps.
---

## Inscreva-se

Use o botão de inscrição em uma página de canal, em um vídeo ou em um resultado de pesquisa. As
inscrições aparecem na barra lateral e na página **Subscriptions**, que mostra o número de canais.
Você precisa de uma conta para se inscrever.

Depois do cadastro, um breve fluxo de boas-vindas permite definir um nome de exibição e uma foto,
importar inscrições, escolher os padrões de reprodução e decidir o que o feed inicial recomenda e qual
histórico é mantido. Todas as etapas podem ser puladas, e **Skip setup** sai na hora. Ele aparece até
você concluir ou pular; um fluxo não concluído recomeça no seu próximo login, e tudo pode ser alterado
depois em Settings.

## Feed inicial

A página inicial mistura vídeos populares das suas inscrições que você ainda não assistiu com
recomendações: vídeos relacionados ao que você assiste e curte, que podem vir de canais em que você
não está inscrito. Quando não há nada novo, a página avisa e oferece links para a pesquisa e para as
suas inscrições. Sem nenhuma inscrição, ela sugere se inscrever ou importar.

Canais que estão na [AiSList](../reference/environment-variables.md#filtro-aislist) da comunidade,
de conteúdo gerado por IA, não são recomendados, a menos que você desative **Hide AI-generated
channels** nas [configurações de recomendação](settings.md#recomendações); se você se inscrever em
um deles, os vídeos dele continuam aparecendo nas suas inscrições.

Para manter um tipo de vídeo fora do feed, use as
[configurações de recomendação](settings.md#recomendações). Para remover um único vídeo ou canal,
use **Not interested** ou **Don't recommend channel** no menu de um vídeo.

## Feed de inscrições

A página **Subscriptions** lista os envios recentes dos seus canais, em duas abas:

- **Latest videos**: envios recentes.
- **Hidden**: vídeos recentes de canais que você ocultou. Ocultar um canal o remove do feed principal
  de inscrições e das recomendações, e você continua inscrito. Veja
  [conteúdo oculto](library.md#conteúdo-oculto).

Marque **Hide watched** ao lado das abas para deixar de fora os vídeos que você já assistiu (80% ou
mais reproduzidos, ou qualquer vídeo do seu histórico quando as posições não são salvas). A escolha
vale para as duas abas e para as transmissões anteriores na página Live, e fica salva na sua conta.

Para acompanhar um assunto por vez, selecione **New group**, dê um nome ao grupo e marque os canais dele. Um
canal pode estar em vários grupos. Os links acima das abas mostram então todos os canais (**All**), os
sem grupo (**Ungrouped**) ou um só grupo, nas duas abas. **Edit group** renomeia o grupo aberto, muda os
canais dele ou o exclui. Excluir um grupo nunca cancela uma inscrição, e cancelar uma inscrição tira o
canal dos grupos dele. Os grupos ficam salvos na sua conta.

A página **Live**, com link na barra lateral, reúne as transmissões: **Live now** para os canais que
estão transmitindo, com a quantidade mostrada ao lado do link na barra lateral, e **Past streams**
para as que terminaram recentemente.

## Pesquisa e canais

Pesquise no YouTube pela caixa de pesquisa. Filtre os resultados por vídeos, canais, shorts, playlists
ou transmissões ao vivo. Uma página de canal tem as abas que o canal oferece (vídeos, transmissões ao
vivo, shorts, playlists, podcasts, lançamentos, programas, cursos e postagens), uma pesquisa dentro do
canal e uma seção de informações. Os shorts abrem no player normal; ainda não existe um player
vertical para shorts.

## Importe seus dados

Vá em **Settings → Data** para importar inscrições, playlists e histórico. Os arquivos são processados
no seu servidor e nunca são enviados para nenhum outro lugar. Não há uma origem para escolher: solte ou
selecione o arquivo exportado e o servidor reconhece o formato pelo conteúdo. Em seguida, ele mostra o
que o arquivo contém (canais, playlists e vídeos, apenas os tipos que têm algo), nada é importado até
você apertar o botão de importação, e você escolhe quais tipos importar quando o arquivo tem vários. Um
arquivo que nenhum importador reconhece é informado como "Data format is not recognized", e nada é
adicionado. Exportações que você pode trazer:

| Formato        | O que exportar                                                                                                                                                                                                                                                                  | O que ele traz                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| sousvide       | No sousvide, abra Settings → Data e escolha **Download backup**. Envie o arquivo `.json`. Veja [faça backup da sua biblioteca](library.md#faça-backup-da-sua-biblioteca).                                                                                                       | Toda a sua biblioteca, menos os grupos de inscrições                                   |
| Google Takeout | No [Google Takeout](https://takeout.google.com), escolha YouTube e YouTube Music, depois inscrições, playlists e histórico, com JSON como formato do histórico. Envie o `.zip` inteiro, ou `subscriptions.csv`, os arquivos de playlist `… videos.csv` ou `watch-history.json`. | Inscrições, playlists, histórico                                                       |
| TubeHaus       | Escolha **TubeHaus backup** e envie o arquivo `.json` da versão 1. O backup inclui a lista Watch later e registra quando você assistiu a cada vídeo e onde parou. A exportação em formato Invidious omite esses dados.                                                          | Inscrições, playlists, histórico, avaliações e canais ocultos                          |
| Invidious      | Na sua instância do Invidious, abra Settings → Import/Export data → Export data as JSON. Envie o arquivo `.json`.                                                                                                                                                               | Inscrições, playlists, histórico                                                       |
| NewPipe        | No NewPipe, abra Settings → Backup and restore → Export database, ou exporte as inscrições pela aba Subscriptions. Envie o `.zip` do banco de dados ou o `.json` das inscrições.                                                                                                | Inscrições, playlists, histórico com posições (banco de dados) ou inscrições (`.json`) |
| FreeTube       | No FreeTube, abra Settings → Data Settings e exporte inscrições, playlists ou histórico. Envie um arquivo `.db` exportado.                                                                                                                                                      | Um entre inscrições, playlists ou histórico                                            |
| OPML           | Exporte as inscrições como OPML de qualquer leitor de feeds que ofereça isso. Envie o arquivo `.opml` ou `.xml`.                                                                                                                                                                | Apenas inscrições                                                                      |

Enquanto uma importação roda, o feed mostra o progresso dela. Os limites de tamanho de envio e o teto
de histórico por usuário estão listados em [limites de taxa e de tamanho](../operate/limits.md).

Para levar sua biblioteca do sousvide para outro aplicativo, veja [exporte para outro
aplicativo](library.md#exporte-para-outro-aplicativo).
