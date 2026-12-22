---
title: З зыходнага кода
description: Збярыце sousvide з дапамогай Bun, запусціце яго ў рэжыме production і наладзьце як сэрвіс systemd у Linux.
---

Выкарыстоўвайце **Bun 1.4.5** — версію, замацаваную ў [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json). Перш чым пачаць,
усталюйце Git і Bun. Для планавання закладзіце на зборку не менш за 2 ГБ аператыўнай памяці. Каманды
праграмы запускайце ад імя звычайнага карыстальніка.

## Кланаванне і зборка

```sh
git clone https://github.com/crutchcrew/sousvide.git
cd sousvide
git checkout "v<version>"
bun --version
bun install --frozen-lockfile
bun run build:app
```

Выберыце выпуск на [старонцы GitHub Releases](https://github.com/crutchcrew/sousvide/releases)
і замяніце `<version>` на версію з тэга выпуску без пачатковага `v`. Усталёўвайце з кораня
рэпазіторыя: адзін lock-файл ахоплівае ўсе пакеты працоўнай прасторы. Каранёвая каманда зборкі збірае
вэб-праграму ў `packages/app`.

## Наладжванне і запуск

Перайдзіце ў каталог праграмы і стварыце яе файл асяроддзя:

```sh
cd packages/app
cp .env.example .env
mkdir -p .data
chmod 700 .data
chmod 600 .env
```

Задайце ў `.env` гэтыя пачатковыя налады, захаваўшы ўсе іншыя, якія вам патрэбныя:

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=.data/sousvide.db
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Bun загружае `.env` з працоўнага каталога. Адносныя шляхі да базы даных і міграцый вылічваюцца
адносна гэтага каталога. Для такой структуры пакіньце `SOUSVIDE_MIGRATIONS_PATH=src/db/migrations`. Каталог даных
па змаўчанні супадае з каталогам базы даных, таму ў `.data` ляжаць база даных і згенераваны ключ подпісу;
рэзервовыя копіі базы даных па змаўчанні трапляюць у `.data/backups`. Задача рэзервовага капіявання
ўпершыню запускаецца праз хвіліну пасля старту сервера, калі рэзервовай копіі яшчэ няма або калі
найноўшай копіі ўжо 24 гадзіны, а потым, пакуль сервер працуе, прыкладна кожныя 24 гадзіны з
выпадковым адхіленнем ±10%. Гэтыя рэзервовыя копіі базы даных
не ўключаюць ключ подпісу; захоўвайце іх і таксама рабіце поўную копію `.data`, у якой ёсць ключ.

Сервер стварае базу даных і рэзервовыя копіі закрытымі незалежна ад umask працэсу: адсутны каталог
даных або рэзервовых копій атрымлівае рэжым `0700`, а база даных, яе файлы `-wal` і `-shm` і кожная
рэзервовая копія — рэжым `0600`. Рэжым ужо наяўнага каталога ці файла сервер не мяняе, таму шляхі,
якімі вы кіруеце самі, напрыклад `SOUSVIDE_BACKUP_DIR` на іншым дыску, перадайце карыстальніку
сэрвісу з рэжымам `0700`. Калі наяўны каталог рэзервовых копій могуць чытаць іншыя карыстальнікі,
сервер адзін раз піша папярэджанне ў журнал. База даных, адноўленая ўручную, захоўвае рэжым
скапіраванага файла і перадае яго сваім новым файлам `-wal` і `-shm`, таму пакідайце адноўленым
файлам рэжым `0600`.

```sh
bun run start
```

Пры запуску ствараецца база даных і выконваюцца міграцыі. У іншым тэрмінале праверце
`curl --fail http://localhost:7676/healthz`, потым адкрыйце `http://localhost:7676` і зарэгіструйцеся.
Першы ўліковы запіс становіцца адміністратарам без запрашэння, нават калі рэгістрацыя закрытая. На
аддаленым хасце скарыстайцеся [прыкладам з SSH-тунэлем](docker.md#стварэнне-першага-ўліковага-запісу-адміністратара), каб
зарэгістравацца, перш чым адкрываць доступ да сэрвісу.

Пасля рэгістрацыі задайце ў `SOUSVIDE_PUBLIC_ORIGIN` URL, які бачаць браўзеры, і перазапусціце сервер.
Калі адваротны проксі працуе на тым жа хасце, пакіньце прывязку да loopback-інтэрфейсу.
[Інструкцыя па адваротным проксі](reverse-proxy.md) апісвае HTTPS і перасланыя загалоўкі. Для
адміністравання запускайце `bun run admin -- promote <username>` з `packages/app` з тым жа
`.env` і той жа базай даных.

## Сэрвіс systemd у Linux

У гэтым прыкладзе выкарыстоўваюцца асобны карыстальнік `sousvide`, сабраная копія зыходнага кода ў
`/opt/sousvide`, Bun у `/usr/local/bin/bun` і даныя ў `/var/lib/sousvide`. Праверце `command -v bun` і
ўкажыце ў `ExecStart` абсалютны шлях да выканальнага файла, даступнага карыстальніку сэрвісу на чытанне.
Bun, усталяваны ў вашым хатнім каталогу, можа быць недаступны гэтаму карыстальніку.

Перш чым уключаць сэрвіс, збярыце копію зыходнага кода, як апісана вышэй. Копія і яе залежнасці павінны
быць даступныя карыстальніку сэрвісу на чытанне. Стварыце карыстальніка і каталог даных:

```sh
sudo useradd --system --home-dir /var/lib/sousvide --shell /usr/sbin/nologin sousvide
sudo install -d -o sousvide -g sousvide -m 0700 /var/lib/sousvide
```

Стварыце `/etc/sousvide.env` з уладальнікам root і рэжымам `0600`:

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

Стварыце `/etc/systemd/system/sousvide.service`:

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

Запусціце сэрвіс і праглядзіце яго логі:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now sousvide
sudo systemctl status sousvide
sudo journalctl -u sousvide -n 100 --no-pager
curl --fail http://localhost:7676/healthz
```

Зарэгіструйце першага адміністратара, пакуль доступ лакальны, як апісана вышэй. Калі вы ўжо
зарэгістраваліся пры ручным наладжванні, спыніце той працэс і перамясціце змесціва яго каталога `.data`
(базу даных з файламі `-wal` і `-shm` і ключ подпісу `auth-secret`) непасрэдна ў
`/var/lib/sousvide`, а не сам каталог `.data`, перш чым запускаць systemd. Змяніце ўладальніка
на `sousvide`.
Не запускайце два серверы з адной базай даных. Пры наладжванні знешняга доступу задайце канчатковае
значэнне `SOUSVIDE_PUBLIC_ORIGIN` у `/etc/sousvide.env`, а потым выканайце `sudo systemctl restart sousvide`.
