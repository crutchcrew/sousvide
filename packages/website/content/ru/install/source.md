---
title: Из исходного кода
description: Соберите sousvide с помощью Bun, запустите его в продакшене и настройте как службу systemd в Linux.
---

Используйте **Bun 1.4.5** — версию, закреплённую в [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json). Перед началом установите
Git и Bun. Для сборки заложите не менее 2 ГБ оперативной памяти (это оценка для планирования).
Запускайте команды приложения от имени обычного пользователя.

## Клонирование и сборка

```sh
git clone https://github.com/crutchcrew/sousvide.git
cd sousvide
git checkout "v<version>"
bun --version
bun install --frozen-lockfile
bun run build:app
```

Выберите релиз на [странице GitHub Releases](https://github.com/crutchcrew/sousvide/releases) и
замените `<version>` версией из тега релиза без начальной `v`. Устанавливайте зависимости из корня
репозитория: один lock-файл охватывает все пакеты рабочего пространства. Корневая команда сборки
собирает веб-приложение в `packages/app`.

## Настройка и запуск

Перейдите в каталог приложения и создайте его файл окружения:

```sh
cd packages/app
cp .env.example .env
mkdir -p .data
chmod 700 .data
chmod 600 .env
```

Впишите в `.env` эти начальные настройки, сохранив все остальные, которые вам нужны:

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=.data/sousvide.db
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Bun загружает `.env` из рабочего каталога. Относительные пути к базе данных и миграциям
отсчитываются от этого каталога. Для такой структуры оставьте
`SOUSVIDE_MIGRATIONS_PATH=src/db/migrations`. По умолчанию каталогом данных служит каталог базы
данных, поэтому в `.data` хранятся база данных и сгенерированный ключ подписи; резервные копии базы
данных по умолчанию попадают в `.data/backups`. Задание резервного копирования впервые запускается
через минуту после старта сервера, если резервных копий нет или новейшей исполнилось 24 часа, а
затем, пока сервер работает, примерно каждые 24 часа со случайным разбросом ±10%. Эти резервные
копии базы данных не включают ключ подписи; храните их, а также делайте полную копию `.data`, в
которой есть ключ.

Сервер создаёт базу данных и резервные копии закрытыми независимо от umask процесса: недостающий
каталог данных или резервных копий получает режим `0700`, а база данных, её файлы `-wal` и `-shm` и
каждая резервная копия — режим `0600`. Режим уже существующего каталога или файла сервер не меняет,
поэтому пути, которыми вы управляете сами, например `SOUSVIDE_BACKUP_DIR` на другом диске, передайте
пользователю сервиса с режимом `0700`. Если существующий каталог резервных копий доступен для чтения
другим пользователям, сервер один раз пишет предупреждение в журнал. База данных, восстановленная
вручную, сохраняет режим скопированного файла и передаёт его своим новым файлам `-wal` и `-shm`,
поэтому оставляйте восстановленным файлам режим `0600`.

```sh
bun run start
```

При запуске создаётся база данных и выполняются миграции. В другом терминале выполните
`curl --fail http://localhost:7676/healthz`, затем откройте `http://localhost:7676` и
зарегистрируйтесь. Первая учётная запись становится администратором без приглашения, даже если
регистрация закрыта. На удалённом хосте используйте [пример с SSH-туннелем](docker.md#создание-первой-учётной-записи-администратора),
чтобы зарегистрироваться до того, как открыть доступ к сервису.

После регистрации задайте в `SOUSVIDE_PUBLIC_ORIGIN` URL, который видят браузеры, и перезапустите
сервер. Если обратный прокси работает на том же хосте, оставьте привязку к loopback.
[Руководство по обратному прокси](reverse-proxy.md) описывает HTTPS и пересылаемые заголовки. Для
администрирования выполняйте `bun run admin -- promote <username>` из `packages/app` с тем же `.env`
и той же базой данных.

## Служба systemd в Linux

В этом примере используются отдельный пользователь `sousvide`, собранная копия исходного кода в
`/opt/sousvide`, Bun в `/usr/local/bin/bun` и данные в `/var/lib/sousvide`. Проверьте
`command -v bun` и укажите в `ExecStart` абсолютный путь к исполняемому файлу, доступному
пользователю службы для чтения. Bun, установленный в ваш домашний каталог, может быть недоступен
этому пользователю.

Перед включением службы соберите копию исходного кода, как описано выше. Копия и её зависимости
должны быть доступны пользователю службы для чтения. Создайте пользователя и каталог данных:

```sh
sudo useradd --system --home-dir /var/lib/sousvide --shell /usr/sbin/nologin sousvide
sudo install -d -o sousvide -g sousvide -m 0700 /var/lib/sousvide
```

Создайте `/etc/sousvide.env` с владельцем root и правами `0600`:

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=/var/lib/sousvide/sousvide.db
SOUSVIDE_MIGRATIONS_PATH=/opt/sousvide/packages/app/src/db/migrations
SOUSVIDE_DATA_DIR=/var/lib/sousvide
SOUSVIDE_BACKUP_DIR=/var/lib/sousvide/backups
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Создайте `/etc/systemd/system/sousvide.service`:

```ini
[Unit]
Description=sousvide
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=sousvide
Group=sousvide
WorkingDirectory=/opt/sousvide/packages/app
EnvironmentFile=/etc/sousvide.env
ExecStart=/usr/local/bin/bun run start
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Запустите службу и просмотрите её логи:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now sousvide
sudo systemctl status sousvide
sudo journalctl -u sousvide -n 100 --no-pager
curl --fail http://localhost:7676/healthz
```

Зарегистрируйте первого администратора, пока доступ локальный, как описано выше. Если вы уже
зарегистрировались при ручной настройке, остановите тот процесс и перед запуском systemd перенесите
содержимое его каталога `.data` (базу данных с файлами `-wal` и `-shm` и ключ подписи
`auth-secret`) прямо в `/var/lib/sousvide`, а не сам каталог `.data`. Смените владельца на
`sousvide`.
Не запускайте два сервера с одной базой данных. При настройке внешнего доступа задайте
окончательное значение `SOUSVIDE_PUBLIC_ORIGIN` в `/etc/sousvide.env`, а затем выполните
`sudo systemctl restart sousvide`.
