# The table behind your own domain

Usually the players come in by the link of a Cloudflare tunnel (`https://….trycloudflare.com`), and it is a new one at
every start. If you have a server, or a computer at home with a domain, you can put the table behind an ordinary web
server such as Caddy or nginx. The players then have a lasting address with https, and the table itself listens to that
computer alone.

For a server in a container see [the table in Docker](docker.md); the rest of this page holds for it too.

## Start

```
node tools/run.mjs scene-name --host 127.0.0.1 --public-url https://table.example.org
```

- `--host 127.0.0.1`: the table listens to this computer alone. Port 3000 is closed from outside, and everybody comes in
  through the proxy. Without this option the table listens on every address of the computer.
- `--public-url https://table.example.org`: the address of the site the players will open. Only the scheme and the
  domain, with the port if it is an unusual one, and no path. The table answers at the root of a site, so it will not
  work under a path such as `https://example.org/game/`: give it a subdomain of its own.

What `--public-url` changes:

- The link for the players in the section **Players** of the console (**Copy**) is this address. No Cloudflare tunnel is
  opened, even when you start with `start.cmd`.
- The game master's link in the window of the server leads to this address too.
- Pages opened from this site connect to the table even if the proxy does not pass the header `Host`. Pages of a foreign
  site are still refused.
- The table believes the header `X-Forwarded-For` of a proxy on the same computer and counts the connections of every
  visitor apart. A proxy on another computer or in another container is believed when you name its address or network:
  `--proxy 172.18.0.1` (several apart by commas, a network as `172.16.0.0/12`), or the variable `VTT_PROXY`. Anybody
  else could write that header themselves, so the table does not believe it from the rest of your network; everybody who
  comes through a proxy it does not know has a single address for it, and the window says once which address to name. In `compose.yaml` it is `VTT_PROXY` in `.env`, empty by default.
- If the address begins with `https`, the cookie with the game master's key gets the flag `Secure`: the browser will not
  send the key over plain HTTP. So open the game master's page at the https address of the site, or at
  `http://localhost` if you sit at that computer.

The options work through `start.cmd` and `./start.sh` as well: `start.cmd scene-name --host 127.0.0.1 --public-url
https://table.example.org`. When you open another scene in the section **Scenes**, the table restarts on the same port
with the same options; the pages lose the connection for a few seconds and come back by themselves.

Development mode (`dev.cmd`, `--dev`) does not go behind a proxy. In it the server gives out the sources, and the
secrets of the scene are in them. So it refuses to start with `--public-url`, or with a `--host` that is not this
computer (127.0.0.1, ::1 or localhost).

## What the proxy must do

- Pass web sockets on: the table talks to its pages through Socket.IO at the address `/socket.io/`.
- Pass the header `Host`. This is advisable; with `--public-url` the pages work without it.
- Let uploads through. A GLB model of the game master is up to 24 MB, a picture up to 40 MB, a sound up to 60 MB, a level
  from a GLB file up to 100 MB, an archive of the character workshop up to 96 MiB. The samples below allow 110 MB.
- Not cut the connection by a timeout: a socket lives the whole evening.

## Caddy

Caddy gets the certificate itself, passes web sockets and `Host`. The `Caddyfile`:

```
table.example.org {
	reverse_proxy 127.0.0.1:3000
	request_body {
		max_size 110MB
	}
}
```

## nginx

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 443 ssl;
    server_name table.example.org;
    ssl_certificate     /etc/letsencrypt/live/table.example.org/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/table.example.org/privkey.pem;

    client_max_body_size 110m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }
}
```

`certbot`, for example, issues a certificate for nginx. The port of the table (`3000`, or the one you give with
`--port`) must be the same in the command that starts it and in `proxy_pass`.
