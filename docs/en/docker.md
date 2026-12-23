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
master's link. **There is a key in it**: whoever reads this log can enter as the game master.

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
pass web sockets on; [the settings for it](../reverse-proxy.md) are on a page in Russian.

## Where your game is

Everything of yours (characters, pictures, scenes made in the browser, the key) lies in the volume `table`, which the
container sees as `/data`. A rebuild or a restart leaves it alone. Only `docker compose down -v` deletes it.

- A copy on the disk: `docker compose cp table:/data ./table-backup`.
- A check of the files: `docker compose exec table node tools/campaign.mjs check`.

Run one container on a volume: two servers would write over each other's files.

## Update

```sh
git pull
docker compose up -d --build
```

## 3D scenes of your own

Scenes made in the browser are flat and lie in the volume. A 3D scene is code and goes into the image: put its folder into
`scenes/` and build again. The first switch to a 3D scene takes up to a minute, because it is built at that moment.
