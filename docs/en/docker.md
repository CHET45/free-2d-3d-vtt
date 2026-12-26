# The table in Docker

For a Linux server, or a computer at home that runs all the time. To play from your own computer in the evenings you do not
need Docker: `start.cmd` or `./start.sh` is enough ([quick start](quick-start.md)).

```sh
git clone https://github.com/CHET45/free-2d-3d-vtt.git
cd free-2d-3d-vtt
docker compose up -d
docker compose logs table
```

The first start builds the image and takes a few minutes. The table opens on port 3000. The last command shows the game
master's link. **There is a key in it.** Whoever reads this log can enter as the game master.

Build the image from a clean copy of the project, as above. An image built in a folder you have played in holds your scenes,
abilities and things: do not publish it.

### A ready image

A release that has archives for each system has an image as well, for `amd64` and `arm64`. Then there is nothing to build: of
the project you need `compose.yaml` alone. Take the line `build: .` out of it and change the line under it to

```yaml
    image: ghcr.io/chet45/free-2d-3d-vtt:latest
```

`docker compose pull` and `docker compose up -d` bring the next version. A number instead of `latest` keeps you on that one.
3D scenes of your own need an image you build yourself.

## The address of the players

There is no tunnel in the image. Name the address the players will open in a file `.env` beside `compose.yaml`:

```
VTT_PUBLIC_URL=https://table.example.org
```

and run `docker compose up -d` again. In a home network it is the address of that computer: `http://192.168.1.5:3000`.
Without this line the players' link in the console is `http://localhost:3000`, which works on the server alone.

On the internet the table stands behind a web server with https. Caddy needs three lines and gets the certificate itself:

```
table.example.org {
	reverse_proxy 127.0.0.1:3000
}
```

Then change the port in `compose.yaml` to `"127.0.0.1:3000:3000"`, so that nobody comes in past the web server. nginx must
pass web sockets on: [the settings for it](reverse-proxy.md). The table believes the header `X-Forwarded-For` only from
the addresses named in `VTT_PROXY`, none by default: name in `.env` the address the web server connects to the container
from, for example `VTT_PROXY=172.18.0.1` (or the network `172.16.0.0/12`). Without it every player behind the web server
counts as one address.

Another port: `PORT=3005` in `.env` (the health check of the container follows it).

## Little memory

When the table goes to another scene, the next server gets ready while the one before still plays, so the curtain on the
players' pages stays for less time. That takes about 110 MB more while the scene changes. If the computer has little memory
and the table falls as scenes change, add `VTT_AHEAD=0` to `.env` and run `docker compose up -d` again: the next server then
starts after the one before.

## Where your game is

Everything of yours (characters, pictures, scenes made in the browser, the key) lies in the volume `table`, which the
container sees as `/data`. A rebuild or a restart leaves it alone. Only `docker compose down -v` deletes it.

- A copy on the disk: `docker compose cp table:/data ./table-backup`. Or «Настройки» → «Скачать кампанию» (download the
  campaign) in the game master's console.
- A check of the files: `docker compose exec table node tools/campaign.mjs check`.
- Back from an archive of «Скачать кампанию»: put it beside `compose.yaml` as `campaign.zip`, then

```sh
docker compose stop
docker compose run --rm --no-deps -v ./campaign.zip:/from.zip:ro table node tools/campaign.mjs restore /from.zip
docker compose up -d
```

  It replaces the campaign; the one before stays in the volume, in a folder `/data/before-restore-…`. If something private to
  the players would be lost, the command asks; where nobody can answer, it names [the option to add](campaign.md#a-campaign-from-an-archive).

Run one container on a volume: two servers would write over each other's files. A second one does not start while the first
lives; after a hard stop the next start looks for up to half a minute whether the first is gone. A table that falls three
times within ten minutes, or does not start, rests for the rest of them before the container tries again: the log says so,
and `docker compose restart` does not wait. So stop the table before
`node tools/campaign.mjs migrate`: `docker compose stop`, then
`docker compose run --rm --no-deps table node tools/campaign.mjs migrate`.

If you mount a folder of the disk instead of the volume (`./data:/data`), give it to the user of the container:
`sudo chown -R 1000:1000 ./data`. Otherwise the server cannot write there.

## Move your game here

Stop the table you played on, make a folder `my-table` and put into it:

| What | From the project's folder | To |
|---|---|---|
| Characters, figurines, pictures, the journal, settings | `campaign/` | `campaign/` |
| Your own flat scenes: cut them, do not copy | their folders in `scenes/` | `scenes/` |
| The game master's key | `server/.gm-key` | `gm-key` |
| What is revealed on the scenes | `server/state/` | `state/` |

Leave `example`, `example-2d`, `example-crypt` and your 3D scenes in the project. A flat scene that lies in both folders does not open. Do not
rename a scene's folder: its figurines are tied to the name.

Then start the new table once and run:

```sh
docker compose stop
docker compose run --rm --no-deps -u root -v ./my-table:/from table sh -c "cp -r /from/. /data/ && chown -R node:node /data"
docker compose up -d
```

The same folder serves a table without Docker: `start.cmd --data D:\my-table` or `./start.sh --data ~/my-table`. If your
table keeps its campaign apart from the program already (its window names the folder), that folder is `my-table`: copy it whole.

## Update

```sh
git pull
docker compose up -d --build
```

## 3D scenes of your own

Scenes made in the browser are flat and lie in the volume. A 3D scene is code and goes into the image: put its folder into
`scenes/` and build again. The first switch to a 3D scene takes up to a minute, because it is built at that moment.
