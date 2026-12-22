---
title: З вихідного коду
description: Зберіть sousvide за допомогою Bun, запустіть його в робочому режимі й налаштуйте як службу systemd у Linux.
---

Використовуйте **Bun 1.4.5** — версію, зафіксовану в [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json). Перш ніж почати,
встановіть Git і Bun. Для збирання закладіть щонайменше 2 ГБ оперативної пам’яті (це оцінка для
планування). Виконуйте команди застосунку від імені звичайного користувача.

## Клонування та збирання

```sh
git clone https://github.com/crutchcrew/sousvide.git
cd sousvide
git checkout "v<version>"
bun --version
bun install --frozen-lockfile
bun run build:app
```

Виберіть реліз на [сторінці GitHub Releases](https://github.com/crutchcrew/sousvide/releases)
і замініть `<version>` на версію з тегу релізу без початкової `v`. Встановлюйте залежності з
кореня репозиторію: один lock-файл охоплює всі пакети робочого простору. Коренева команда
збирання збирає вебзастосунок у `packages/app`.

## Налаштування та запуск

Перейдіть до каталогу застосунку й створіть його файл середовища:

```sh
cd packages/app
cp .env.example .env
mkdir -p .data
chmod 700 .data
chmod 600 .env
```

Впишіть у `.env` такі початкові налаштування, зберігши всі інші, які вам потрібні:

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=.data/sousvide.db
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Bun завантажує `.env` із робочого каталогу. Відносні шляхи до бази даних і міграцій
обчислюються від цього каталогу. Для такої структури залиште `SOUSVIDE_MIGRATIONS_PATH=src/db/migrations`.
Каталог даних типово збігається з каталогом бази даних, тож у `.data` лежать база даних і
згенерований ключ підпису; резервні копії бази даних типово потрапляють у `.data/backups`. Завдання
резервного копіювання вперше запускається через хвилину після старту сервера, якщо резервної копії
ще немає або найновішій уже 24 години, а далі, поки сервер працює, — приблизно кожні 24 години з
випадковим відхиленням ±10%. Ці резервні копії бази даних не містять ключа підпису; зберігайте їх і
додатково робіть повну копію `.data`, де є ключ.

Сервер створює базу даних і резервні копії закритими незалежно від umask процесу: відсутній каталог
даних або резервних копій отримує режим `0700`, а база даних, її файли `-wal` і `-shm` та кожна
резервна копія — режим `0600`. Режиму вже наявного каталогу чи файлу сервер не змінює, тож шляхи,
якими ви керуєте самі, наприклад `SOUSVIDE_BACKUP_DIR` на іншому диску, передайте користувачеві
сервісу з режимом `0700`. Якщо наявний каталог резервних копій можуть читати інші користувачі,
сервер один раз пише попередження в журнал. База даних, відновлена вручну, зберігає режим
скопійованого файлу й передає його своїм новим файлам `-wal` і `-shm`, тож залишайте відновленим
файлам режим `0600`.

```sh
bun run start
```

Під час запуску створюється база даних і виконуються міграції. В іншому терміналі виконайте
`curl --fail http://localhost:7676/healthz`, потім відкрийте `http://localhost:7676` і
зареєструйтеся. Перший обліковий запис стає адміністратором без запрошення, навіть якщо реєстрацію
закрито. На віддаленому хості скористайтеся [прикладом SSH-тунелю](docker.md#створення-першого-облікового-запису-адміністратора),
щоб зареєструватися до того, як відкривати сервіс назовні.

Після реєстрації задайте в `SOUSVIDE_PUBLIC_ORIGIN` URL-адресу, яку бачить браузер, і перезапустіть
сервіс. Якщо зворотний проксі працює на тому самому хості, залиште прив’язку до loopback.
У [посібнику зі зворотного проксі](reverse-proxy.md) описано HTTPS і заголовки переспрямування.
Для адміністрування виконуйте `bun run admin -- promote <username>` у `packages/app` з тим самим
`.env` і тією самою базою даних.

## Служба systemd у Linux

У цьому прикладі використовуються окремий користувач `sousvide`, зібрана робоча копія в
`/opt/sousvide`, Bun у `/usr/local/bin/bun` і дані в `/var/lib/sousvide`. Перевірте
`command -v bun` і вкажіть в `ExecStart` абсолютний шлях до виконуваного файлу, доступного
користувачеві служби для читання. Bun, встановлений у вашому домашньому каталозі, може бути
недоступним для цього користувача.

Перш ніж вмикати службу, зберіть робочу копію, як описано вище. Робоча копія та її залежності мають
бути доступні користувачеві служби для читання. Створіть користувача й каталог даних:

```sh
sudo useradd --system --home-dir /var/lib/sousvide --shell /usr/sbin/nologin sousvide
sudo install -d -o sousvide -g sousvide -m 0700 /var/lib/sousvide
```

Створіть `/etc/sousvide.env`, власником якого є root, із правами `0600`:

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

Створіть `/etc/systemd/system/sousvide.service`:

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

Запустіть службу й перегляньте її журнали:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now sousvide
sudo systemctl status sousvide
sudo journalctl -u sousvide -n 100 --no-pager
curl --fail http://localhost:7676/healthz
```

Зареєструйте першого адміністратора, поки доступ лише локальний, як описано вище. Якщо ви вже
зареєструвалися під час ручного налаштування, зупиніть той процес і перенесіть вміст його каталогу
`.data` (базу даних разом із файлами `-wal` і `-shm` та ключ підпису `auth-secret`) безпосередньо в
`/var/lib/sousvide` — саме вміст, а не сам каталог `.data` — перш ніж запускати systemd. Змініть
власника на `sousvide`.
Не запускайте два сервери з однією базою даних. Під час налаштування зовнішнього доступу задайте
остаточне значення `SOUSVIDE_PUBLIC_ORIGIN` в `/etc/sousvide.env`, а потім виконайте
`sudo systemctl restart sousvide`.
