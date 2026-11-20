---
title: Requisitos
description: Necessidades de CPU, memória, disco, arquitetura, runtime e rede para rodar uma instância.
---

Uma casa pequena precisa de 2 núcleos de CPU, 1 GB de RAM e cerca de 1 GB de disco por usuário.
Rode com Docker em um host Linux (`amd64` ou `arm64`) que tenha HTTPS de saída por IPv4 para o
YouTube e seus hosts de mídia. Os detalhes e o raciocínio vêm a seguir.

- **CPU:** comece com dois núcleos de CPU para uma casa pequena. Os vídeos são repassados sem
  transcodificação; importações, atualizações de metadados e processamento de imagens ainda usam
  CPU. Isto é uma estimativa para planejamento, não um mínimo medido.
- **RAM:** reserve 1 GB para uma instância pequena e 2 GB ou mais ao fazer build a partir do
  código-fonte ou importações grandes. Os metadados ficam em cache na memória, então o uso cresce
  com a atividade. São estimativas iniciais; monitore sua carga antes de aumentar o número de
  usuários.
- **Disco:** reserve 1 GB de dados da aplicação por usuário como orçamento inicial, mais espaço para
  a imagem ou o checkout do código-fonte e as dependências. Isso pressupõe cerca de 10.000 vídeos
  distintos por usuário: aproximadamente 1 KB cada para metadados compartilhados de vídeos/canais e
  índices, aproximadamente 200 bytes por item de playlist e mais 50 MB para descrições, JSON das
  páginas de exibição, avatares e eventos do feed. Isso dá cerca de 60–70 MB de dados ativos.
  Somando o banco de dados ativo, o WAL, até 11 cópias de backup diárias/semanais mantidas e o
  trabalho temporário, o total arredonda para cerca de 1 GB. Esta estimativa vem do
  [esquema do banco de dados](https://github.com/crutchcrew/sousvide/tree/main/packages/app/src/server/db/schema) e da
  [retenção de backups](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/jobs/backup.ts), não de um benchmark. Vídeos
  compartilhados reduzem o total; descrições longas, importações grandes e muitas inscrições o
  aumentam. Some até 512 MiB por instância para o cache de miniaturas no diretório de dados; o
  tamanho e o local dele são configuráveis (`SOUSVIDE_IMAGE_CACHE_BYTES`,
  `SOUSVIDE_IMAGE_CACHE_DIR`, veja a [configuração](../reference/environment-variables.md)).
- **Arquitetura:** o workflow de release publica imagens Linux para `amd64` e `arm64`. Use um host
  Docker capaz de rodar contêineres Linux em uma dessas arquiteturas. Builds a partir do
  código-fonte também precisam de uma plataforma suportada pelo Bun e pelas dependências nativas do
  projeto.
- **Runtime:** os contêineres incluem o Bun. Builds a partir do código-fonte usam o **Bun 1.4.5**,
  conforme fixado no
  [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json). O Git é necessário para clonar o código-fonte.
  Instalações com Docker precisam do Docker Engine e, para o Compose, do plugin Docker Compose.
- **Rede:** é preciso ter DNS funcionando e HTTPS de saída (TCP 443) para o YouTube e seus hosts de
  mídia. Libere `youtube.com` e seus subdomínios, `*.googlevideo.com` (incluindo
  `manifest.googlevideo.com`) e hosts de imagem como `i.ytimg.com`, `*.ggpht.com` e
  `yt3.googleusercontent.com`.
  A geração de tokens de reprodução também usa endpoints do Google como `www.google.com` e
  `jnn-pa.googleapis.com`. Os nomes dos hosts de mídia variam; liberar só um nome de host de mídia
  observado vai quebrar outros vídeos. Reserve banda suficiente para todos os streams simultâneos:
  o servidor recebe cada stream do YouTube e o envia para quem está assistindo.

Os segmentos de vídeo e as miniaturas repassadas pelo proxy são transmitidos, e não salvos como um
arquivo de vídeos. O orçamento de disco cobre metadados, dados dos usuários e backups; ele não cresce
com o tamanho de cada vídeo assistido. Mantenha o diretório de dados privado: ele também contém a
chave de assinatura gerada `auth-secret`.
