---
title: Assistindo a vídeos
description: Controles do player, qualidade e velocidade, capítulos, legendas e transcrição, SponsorBlock, comentários, fila, transmissões ao vivo, AirPlay e picture-in-picture.
---

Abra um vídeo a partir do feed inicial, de uma página de canal, dos resultados de pesquisa ou de uma
playlist. A página mostra o player, o título e as ações do vídeo, a fila, a descrição e os
comentários.

## Controles do player

A barra de controles tem reproduzir e pausar, volume, a exibição do tempo, a barra de progresso e
estes botões:

- **Autoplay** reproduz um vídeo relacionado quando o vídeo termina e não há nada a seguir na fila ou
  na playlist. Ele vem desativado por padrão; o próximo item da fila ou da playlist é reproduzido de
  qualquer forma. Um card com contagem regressiva de cinco segundos oferece o próximo vídeo, com
  **Play now** e **Cancel**.
- **Settings** abre o menu descrito abaixo. Um selo no ícone mostra a qualidade em reprodução quando
  ela é HD ou melhor.
- **AirPlay** e **Picture-in-picture** aparecem onde o navegador oferece suporte.
- **Fullscreen**, que também alterna com um clique duplo no vídeo.

Os atalhos de teclado funcionam em toda a página de reprodução, exceto enquanto você digita em um
campo ou há um menu ou uma caixa de diálogo aberta:

| Tecla                                         | Ação                                                                 |
| --------------------------------------------- | -------------------------------------------------------------------- |
| Espaço ou K                                   | Reproduzir ou pausar                                                 |
| J e L                                         | Voltar ou avançar 10 segundos                                        |
| Setas para a esquerda e para a direita        | Voltar ou avançar pelo salto das setas (10 segundos por padrão)      |
| 0 a 9                                         | Ir para 0% a 90% do vídeo                                            |
| Home e End                                    | Ir para o início ou o fim, ou para o ao vivo em uma transmissão      |
| Ctrl (Option no macOS) com esquerda e direita | Ir para o capítulo anterior ou seguinte                              |
| , e .                                         | Voltar ou avançar um quadro durante a pausa                          |
| < e >                                         | Diminuir ou aumentar a velocidade                                    |
| Setas para cima e para baixo                  | Alterar o volume                                                     |
| M                                             | Silenciar ou reativar o som                                          |
| F                                             | Entrar na tela cheia ou sair dela                                    |
| C                                             | Ativar ou desativar as legendas                                      |
| /                                             | Buscar                                                               |
| ?                                             | Mostrar a lista de atalhos, que também está no menu de configurações |

A opção **Keyboard shortcuts** nas [configurações do player](settings.md#player) desativa as teclas
de letras, números e pontuação. Enquanto o controle de volume está em foco, só Espaço age no player.

Toque ou clique duas vezes no lado esquerdo ou direito do vídeo para voltar ou avançar pela mesma
quantidade. Continue tocando em sequência rápida para continuar saltando; o vídeo mostra o salto
total, como +20 sec.
Os 35% externos da imagem de cada lado fazem o salto, e um toque único ali ainda reproduz ou pausa
depois de uma breve espera. O meio reproduz ou pausa com um clique e alterna a tela cheia com um
clique duplo. Streams que não permitem avançar ou voltar não têm zonas laterais.

Pressione e segure o vídeo enquanto ele toca para reproduzir em velocidade 2x até soltar. Isso não
funciona no ponto ao vivo de uma transmissão.
Altere a distância do salto nas [configurações do player](settings.md#player).

## O menu de configurações

- **Quality** é um controle deslizante sobre as resoluções disponíveis, terminando em Auto.
- **Playback speed** oferece de 0.25x a 2x, em passos de 0.25.
- **Stream** alterna entre os protocolos disponíveis (DASH, SABR ou HLS), quando mais de um é
  oferecido.
- **Captions** e **Audio language** aparecem quando o vídeo os tem.
- **Ambient light**, quando disponível, e **Loop**, que fica oculto em transmissões ao vivo.

A sua qualidade preferida é definida nas [configurações do player](settings.md#player). Auto escolhe
a qualidade sozinho. Uma preferência separada vale em conexões de dados móveis.

## Capítulos

Quando o vídeo tem capítulos, a barra de progresso mostra marcadores e a dica dela mostra o título do
capítulo. Os capítulos também são listados abaixo da descrição. Os capítulos vêm da descrição do
criador ou dos capítulos automáticos do YouTube. Passar o mouse sobre a barra de progresso também
mostra uma imagem de prévia daquele momento, quando o vídeo as tem.

## Legendas e transcrição

Escolha uma faixa de legenda em **Captions** no menu de configurações; faixas geradas automaticamente
também aparecem na lista. As legendas são desenhadas sobre a parte de baixo da imagem, no máximo duas
linhas por vez, e sobem enquanto os controles estão visíveis. Transmissões ao vivo não têm legendas.

**Show transcript**, no menu de mais ações abaixo do player, lista uma faixa de legenda como texto
com marcações de tempo. **Copy transcript** copia o texto, e um menu de idioma aparece quando o vídeo
tem mais de uma faixa. O servidor busca as legendas e a transcrição, então o seu navegador nunca entra
em contato com o YouTube para obtê-las.

## SponsorBlock

O SponsorBlock marca trechos que os espectadores sinalizaram, como anúncios de patrocinadores,
autopromoção e lembretes de interação. Cada categoria tem duas caixas de seleção nas configurações do
player:

| Caixa de seleção | Comportamento                                                                                               |
| ---------------- | ----------------------------------------------------------------------------------------------------------- |
| Segment          | A categoria é desenhada na barra de progresso                                                               |
| Skip button      | Um botão aparece enquanto a reprodução está dentro do segmento (um botão de silenciar para os de silenciar) |

Com as duas desmarcadas, a categoria não é usada. Nada é pulado nem silenciado automaticamente.
Quando começa um segmento de patrocinador, aparece um botão **Skip sponsor**; selecione-o, pressione
a seta para a direita ou L, ou toque duas vezes no lado direito do vídeo para pular o segmento. Um
salto que cai dentro de um segmento oferece o mesmo botão. Destaques oferecem um botão **Jump to
highlight** perto do início do vídeo, e marcações de acesso exclusivo mostram um selo. Acesso
exclusivo não tem a caixa Segment, porque marca o vídeo inteiro.

Os segmentos aparecem na barra de progresso como capítulos próprios, num tom de amarelo apagado, e
passar o mouse sobre um deles mostra a categoria. Um segmento que cobre a borda de um capítulo do
criador substitui esse limite de capítulo. Ative **Show segments only on hover** para mantê-los
ocultos até você passar o mouse sobre a barra de progresso, focá-la pelo teclado ou arrastá-la. Em
uma tela sensível ao toque, os segmentos aparecem sempre que os controles do player aparecem.

O servidor consulta os segmentos, e o seu navegador nunca entra em contato com o SponsorBlock. Um
operador pode apontar o servidor para outro servidor do SponsorBlock ou desativar o recurso com
[`SOUSVIDE_SPONSORBLOCK_URL`](../reference/environment-variables.md#sponsorblock). Quando ele está
desativado, a seção SponsorBlock some das configurações do player. Escolha as categorias nas
[configurações do player](settings.md#player).

## Comentários

Os comentários do vídeo ficam abaixo da descrição. Ordene-os por **Top** ou **Newest** e abra as
respostas de um comentário abaixo dele; mais comentários carregam conforme você rola. Em uma janela
estreita, a seção começa como um card com a contagem de comentários e o comentário principal;
selecione-o para abrir a lista. Os comentários são só para leitura: não é possível publicar,
responder nem curtir. Eles não aparecem durante uma transmissão ao vivo. O servidor os busca, e o seu
navegador nunca entra em contato com o YouTube.

## Fila e playlists

A fila fica ao lado do player. Ela mostra a playlist a partir da qual você abriu o vídeo, com
**Shuffle** e **Loop playlist**, depois dos vídeos que você adicionou com **Add to queue** no menu de
um vídeo. Os vídeos adicionados são mantidos durante a sessão do navegador. Remova um item com o botão
de remover dele.

## Transmissões ao vivo

Um botão **Live** mostra se você está no ponto ao vivo; selecione-o para ir até lá. Transmissões ao
vivo mantêm uma janela de DVR de até 12 horas, então você pode voltar. Transmissões 24/7 são
identificadas como **Station**. Se as URLs de uma transmissão ao vivo expirarem, o player recarrega a
transmissão sozinho.

## AirPlay e picture-in-picture

O AirPlay é oferecido no Safari quando um vídeo tem um stream compatível com AirPlay. Escolher um
receptor passa a reprodução para ele, e encerrar o AirPlay volta para a posição atual. Uma
transmissão dura no máximo seis horas; transmita de novo para continuar. Vídeos que usam apenas SABR,
ou DRM, não têm stream para AirPlay. O picture-in-picture usa o suporte do próprio navegador.

## Ações em um vídeo

Abaixo do player você pode curtir um vídeo, salvá-lo em Watch later ou em uma playlist,
compartilhá-lo e copiar o link dele no YouTube. O menu de mais ações também tem **Show transcript** e,
quando você está logado, **Not interested** e **Don't recommend channel**. Veja
[biblioteca](library.md) e [conteúdo oculto](library.md#conteúdo-oculto).

### Contagem de dislikes

O botão de não gostei mostra uma contagem. O YouTube não publica mais os dislikes, então a contagem é
uma estimativa do [Return YouTube Dislike](https://returnyoutubedislike.com). O servidor faz a
consulta com o ID do vídeo e nada mais, e o seu navegador nunca entra em contato com esse serviço.
Desative **Show dislikes** nas [configurações do player](settings.md#player) para interromper a
consulta e ocultar a contagem; o botão continua registrando a sua avaliação. Um operador pode usar
outra fonte ou desativar as contagens com
[`SOUSVIDE_YOUTUBE_DISLIKES_ENABLED` e `SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE`](../reference/environment-variables.md#dislikes-do-youtube),
e desativar as contagens remove essa configuração.

## Assistindo sem login

Em uma instância no modo de acesso público, visitantes podem assistir sem conta. Salvar, curtir e se
inscrever exigem login. Veja [modos de acesso](../configure/access.md#modos-de-acesso).
