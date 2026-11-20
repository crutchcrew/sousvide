---
title: Checklist de instância pública
sidebarLabel: Instância pública
description: O que definir e verificar antes que uma instância fique acessível pela internet.
---

Percorra esta lista antes de expor uma instância. Cada item leva à página com os detalhes.

## Antes de ficar acessível

1. **Crie o primeiro administrador.** A primeira conta em uma instância vazia vira a de
   administrador, mesmo com o cadastro fechado. Cadastre-se enquanto só você consegue acessar o
   serviço. Veja [acesso e contas](access.md#cadastro-e-o-primeiro-admin).
2. **Escolha o modo de acesso.** `SOUSVIDE_ACCESS=private` (o padrão) exige login. Use `public` só se
   você pretende atender visitantes anônimos: a reprodução pública repassa vídeo pelo IP e pela banda
   do seu servidor. Veja [modos de acesso](access.md#modos-de-acesso).
3. **Escolha o modo de cadastro.** Prefira `SOUSVIDE_REGISTRATION=invite` (o padrão). Crie convites
   com a [CLI de administração](../reference/admin-cli.md#create-invite).
4. **Use HTTPS.** Termine o TLS em um proxy reverso ou com as opções de TLS embutidas. Veja
   [proxies reversos e HTTPS](../install/reverse-proxy.md).
5. **Defina a URL pública.** Defina `SOUSVIDE_PUBLIC_ORIGIN` com a URL HTTPS exata que os navegadores
   usam, sem caminho nem barra final. Os envios de formulário são verificados contra ela.
6. **Confie apenas no seu proxy.** Defina `SOUSVIDE_TRUST_PROXY` com os IPs ou CIDRs que se conectam a
   partir do proxy e repasse `Host`, `X-Forwarded-Proto` e `X-Forwarded-For`. Os limites de taxa usam
   o IP do cliente obtido dessa forma. Veja
   [URL pública, proxies e HTTPS](../reference/environment-variables.md#url-pública-proxies-e-https).
7. **Confira o HSTS.** O servidor envia `Strict-Transport-Security` em HTTPS por padrão
   (`SOUSVIDE_HSTS=on`, um ano). Defina `SOUSVIDE_HSTS=off` se o seu proxy já o envia, e
   `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS=true` só quando todos os subdomínios usam HTTPS.

## Limites e banda

Limites de taxa e cotas diárias de repasse valem para toda instância. Revise-os de acordo com a sua
banda: `SOUSVIDE_PROXY_DAILY_BYTES` define os bytes de vídeo repassados por usuário, ou por IP quando
não há login, por dia UTC. Veja [limites de taxa e de tamanho](../operate/limits.md). Para banir
tentativas abusivas de login, use o
[filtro do fail2ban](../operate/monitoring.md#logins-com-falha-e-fail2ban).

## Segredos e dados

- Mantenha o volume de dados e os backups privados. O `auth-secret` gerado em `SOUSVIDE_DATA_DIR`
  pode ser usado para forjar sessões, e os backups do banco de dados não o incluem.
- Rode a imagem com o usuário padrão dela, sem privilégios de root.
- Para fazer a rotação das chaves de assinatura, veja
  [rodando na internet](../install/reverse-proxy.md#rodando-na-internet).
- Defina `SOUSVIDE_METRICS_TOKEN` (pelo menos 32 caracteres) se precisar de métricas, ou bloqueie
  `/metrics` no proxy. Sem um token, `/metrics` retorna 404 em produção. Veja
  [monitoramento](../operate/monitoring.md).

## Documentação na instância

Cada instância serve a própria documentação em `/docs`. Por padrão, ela fica disponível para
administradores. Defina `SOUSVIDE_PUBLIC_DOCS=true` para disponibilizá-la para todos, incluindo
visitantes sem login, mesmo em uma instância privada. Isso independe de `SOUSVIDE_ACCESS`; o restante
da instância continua protegido. Veja [acesso e contas](access.md#acesso-à-documentação) e
[endpoints](../reference/endpoints.md#docs).

## Depois que estiver no ar

- Rode as verificações em [verifique a implantação](../install/reverse-proxy.md#verifique-a-implantação).
- Configure [backups](../operate/backups.md) e teste uma restauração.
- Leia o [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md) para saber como
  reportar vulnerabilidades.
