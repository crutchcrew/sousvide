---
title: Docker e Compose
description: Rode o sousvide com docker run ou Compose, mantenha os dados em um volume e crie a primeira conta de administrador.
---

A imagem é `ghcr.io/crutchcrew/sousvide:<version>`, para `linux/amd64` e `linux/arm64`. Escolha uma
versão na [página de Releases do GitHub](https://github.com/crutchcrew/sousvide/releases) e use a tag
dela sem o `v` inicial. As tags da imagem:

| Tag               | Aponta para                                                              |
| ----------------- | ------------------------------------------------------------------------ |
| `0.1.0`           | Essa versão. Fixe esta.                                                  |
| `0.1`             | A versão de correção mais recente da 0.1                                 |
| `latest`          | A versão estável mais recente                                            |
| `0.1.1-nightly.3` | Uma pré-versão nightly, gerada a partir de um merge em `main`            |
| `nightly`         | A pré-versão nightly mais recente: trabalho não lançado que pode quebrar |
| `sha-<commit>`    | O nightly de um commit, pelos sete primeiros caracteres dele             |

Fixe uma versão explícita para que uma reinicialização não selecione silenciosamente uma versão nova.

A imagem escuta na porta **7676**, roda como usuário sem privilégios de root e guarda o banco de
dados SQLite em `/data/sousvide.db`. Um volume nomeado montado em `/data` preserva o banco de dados, a
chave de assinatura gerada, o cache de imagens e os [backups](../operate/backups.md) quando o
contêiner é substituído. O Docker inicializa um volume nomeado novo com o dono do diretório definido
na imagem. Se você usar um diretório do host no lugar, primeiro dê permissão de escrita a ele para o
usuário da imagem.

A imagem cria `/data` com modo `0700`, então um volume nomeado novo já começa privado, e o servidor
cria o banco de dados, seus arquivos `-wal` e `-shm` e cada backup com modo `0600`. Ele não muda o
modo de um diretório do host ou volume que já existe, inclusive um montado para
`SOUSVIDE_BACKUP_DIR`: dê a ele o modo `0700` você mesmo. Se outros usuários puderem ler um
diretório de backups existente, o servidor avisa uma vez no log. Um banco de dados que você restaura
à mão mantém o modo do arquivo copiado e o passa para seus novos arquivos `-wal` e `-shm`, então
mantenha os arquivos restaurados em `0600`.

## Usando docker run

1. Instale o Docker e escolha a versão da imagem nas Releases do GitHub:

   ```sh
   export SOUSVIDE_VERSION="<version>"
   docker pull "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

2. Inicie o contêiner com armazenamento persistente e acesso apenas local:

   ```sh
   docker run -d \
     --name sousvide \
     --restart unless-stopped \
     -p 127.0.0.1:7676:7676 \
     -v sousvide:/data \
     -e SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676 \
     -e SOUSVIDE_ACCESS=private \
     -e SOUSVIDE_REGISTRATION=invite \
     "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

3. Verifique a inicialização:

   ```sh
   docker logs sousvide
   docker inspect --format '{{.State.Health.Status}}' sousvide
   curl --fail http://localhost:7676/healthz
   ```

   A primeira inicialização cria o banco de dados e aplica as migrações. A imagem verifica
   `/healthz` a cada 30 segundos, com um período de carência de 10 segundos na inicialização, um
   timeout de 5 segundos e três novas tentativas. Espere por `healthy`; confira os logs se a
   inicialização falhar. Mantenha o healthcheck embutido da imagem.

4. Siga [Crie a primeira conta de administrador](#crie-a-primeira-conta-de-administrador) abaixo.

## Usando o Compose

1. Instale o Docker Engine e o plugin Docker Compose. Baixe o `compose.yaml` da versão escolhida para
   um diretório novo da instalação:

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. Crie um arquivo `.env` ao lado do `compose.yaml`:

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   SOUSVIDE_ACCESS=private
   SOUSVIDE_REGISTRATION=invite
   ```

   O Compose usa este arquivo para preencher as configurações do serviço. `private` exige login;
   `public` permite navegação e reprodução anônimas. O cadastro pode ser `invite`, `open` ou
   `closed`. A primeira conta consegue se cadastrar em qualquer modo e vira a de administrador.

3. Baixe a imagem e inicie:

   ```sh
   docker compose config
   docker compose pull
   docker compose up -d --wait
   docker compose ps
   docker compose logs sousvide
   curl --fail http://localhost:7676/healthz
   ```

   O serviço herda o healthcheck da imagem e usa um volume nomeado para `/data`.
   `docker compose down` preserva esse volume. `docker compose down --volumes` o apaga e remove suas
   contas, biblioteca, chave de assinatura e backups; use só para descartar a instância.

4. Siga a configuração de conta abaixo.

## Crie a primeira conta de administrador

Abra `http://localhost:7676` e cadastre sua conta. Nenhum convite é necessário em uma instância
vazia. A primeira conta vira a de administrador. Faça isso enquanto o serviço estiver acessível só
para você.

Em um host remoto, mantenha o vínculo ao loopback e conecte-se por um túnel SSH a partir do seu
computador:

```sh
ssh -N -L 7676:127.0.0.1:7676 user@your-server
```

Depois abra `http://localhost:7676` no seu computador e cadastre-se por lá.

Após o cadastro, defina `SOUSVIDE_PUBLIC_ORIGIN` com a URL exata que os seus navegadores vão usar,
incluindo esquema e porta. Os envios de formulário são verificados contra ela; atrás de um proxy
reverso, essa configuração é obrigatória. Para acesso pela rede local com Compose, defina
`SOUSVIDE_BIND_IP` com o IP do servidor na rede local e recrie o serviço com `docker compose up -d`.
Com `docker run`, pare e remova o contêiner e depois repita o comando de execução com o vínculo à
rede local e a origem, mantendo o mesmo volume nomeado.

Use HTTPS antes de enviar credenciais pela internet. Se você adicionar um proxy reverso, configure
`SOUSVIDE_TRUST_PROXY` apenas com os IPs ou CIDRs que se conectam a partir dele e repasse `Host`,
`X-Forwarded-Proto` e `X-Forwarded-For`. O [guia de proxy reverso e HTTPS](reverse-proxy.md)
traz os detalhes da implantação.

## Anúncio na rede local (Bonjour)

Defina `SOUSVIDE_ENABLE_BONJOUR=on` no ambiente do contêiner e use um
`SOUSVIDE_PUBLIC_ORIGIN` acessível pela TV, por exemplo `https://sousvide.home.arpa`. Com HTTPS,
o certificado deve ser válido para esse nome e a TV deve confiar nele. Use `SOUSVIDE_BONJOUR_NAME`
para escolher o nome exibido. O Bonjour vem desativado e só é executado com `bun run start` ou
com a imagem. Consulte as [variáveis de ambiente](../reference/environment-variables.md).

O `compose.yaml` do repositório não repassa nenhuma configuração do Bonjour; por isso, `SOUSVIDE_ENABLE_BONJOUR=on` apenas no `.env` não anuncia nada. Adicione `SOUSVIDE_ENABLE_BONJOUR: 'on'` e, se quiser, `SOUSVIDE_BONJOUR_NAME` no bloco `environment:` do serviço e recrie o contêiner com `docker compose up -d`.

O Bonjour anuncia `_sousvide._tcp` por multicast IPv4 de enlace local (`224.0.0.251`, UDP 5353).
Os dispositivos precisam estar na mesma rede local. Redes de convidados, isolamento de clientes
Wi-Fi e VLANs separadas impedem a descoberta. Em hosts com várias interfaces, o sistema escolhe a interface de saída para multicast. O anúncio contém somente o endereço IPv4 do servidor nessa interface; por isso, um host em várias redes (por exemplo, a rede local, uma VPN e bridges do Docker) anuncia apenas esse endereço. Se o sistema não conseguir determiná-lo, nenhum registro de endereço é enviado. Evite executar o Bonjour em um contêiner cuja VPN controle
a rota padrão de multicast. [RFC 6762](https://www.rfc-editor.org/rfc/rfc6762)

- **Rede bridge padrão do Docker.** A expectativa é que o multicast de enlace local fique dentro da rede Docker. Essa configuração não foi testada em uma rede local real.
- **Rede do host no Linux.** Para colocar o contêiner na rede local, use `network_mode: host` e remova `ports:`, que o Docker ignora nesse modo. O aplicativo escuta diretamente no host. A imagem define `SOUSVIDE_HOST=0.0.0.0`, então, sem o mapeamento de portas, o aplicativo escuta em todas as interfaces do host: restrinja o acesso com o firewall do host. Não defina `SOUSVIDE_HOST` com um único endereço, porque o healthcheck da imagem consulta `localhost`; o contêiner ficaria não saudável e `docker compose up -d --wait` falharia. Se mesmo assim definir, substitua `healthcheck.test` para consultar esse endereço, por exemplo `["CMD", "bun", "-e", "const r = await fetch('http://192.168.1.10:7676/healthz'); process.exit(r.ok ? 0 : 1)"]`. Essa substituição não foi testada e precisa de ajustes para TLS. Essa configuração não foi testada. No Docker Desktop para Mac e Windows, a rede do host é opcional a partir da versão 4.34 e funciona na camada 4 sem acesso direto às interfaces do host. A descoberta via Bonjour deve falhar nesse ambiente. [Rede do host no Docker](https://docs.docker.com/engine/network/drivers/host/)
- **Refletor mDNS.** Em um host Docker Linux, `enable-reflector=yes` do Avahi pode retransmitir mDNS entre a bridge do Docker e a rede local, mas isso não torna a instância acessível: com o aplicativo em uma bridge do Docker, o endereço é obtido dentro do contêiner, então o registro A anunciado é o endereço do contêiner na bridge, que a rede local não alcança. Um refletor encaminha os pacotes, mas não altera esse endereço. Use a rede do host no Linux ou um arquivo de serviço estático do Avahi no host, que anuncia o endereço do próprio host. Essa configuração não foi testada. [Configuração do daemon Avahi](https://linux.die.net/man/5/avahi-daemon.conf)
- **Avahi no host ou em contêiner com rede do host.** Mantenha `SOUSVIDE_ENABLE_BONJOUR=off` e publique `_sousvide._tcp` com um arquivo estático em `/etc/avahi/services/`. Informe a porta e os valores TXT da sua instância. Este exemplo não foi testado. [Serviços estáticos do Avahi](https://github.com/avahi/avahi/blob/master/man/avahi.service.5.xml.in)

```xml
<service-group>
  <name>Living Room</name>
  <service>
    <type>_sousvide._tcp</type>
    <port>7676</port>
    <txt-record>origin=https://sousvide.home.arpa</txt-record>
    <txt-record>name=Living Room</txt-record>
  </service>
</service-group>
```

A convivência com o Avahi no mesmo host foi verificada somente durante a prototipagem, em um
namespace de rede isolado. Não foram testados Apple TV, macOS mDNSResponder ou uma rede local
real. Se o nome já estiver em uso na inicialização, o rótulo DNS ganha um sufixo numérico e o
nome exibido permanece igual. Sondagens simultâneas não resolvem empates. Conflitos depois do
anúncio apenas geram um aviso. Somente consultas enviadas da porta UDP 5353 são respondidas; consultas unicast legadas de outras portas ficam sem resposta. Se o servidor escutar em uma porta escolhida pelo sistema (`PORT=0`), nada é anunciado.

Ativar o Bonjour divulga a origem, o nome exibido e o endereço do servidor aos dispositivos da
rede local. O destino DNS usa um nome gerado. O nome de host do sistema e a versão do software
não são enviados. Qualquer pessoa na rede local pode anunciar uma instância falsa. Os clientes devem tratar um endereço descoberto como um digitado manualmente: chamar `GET /api/instance` antes do pareamento. A descoberta no cliente não faz parte desta versão.
