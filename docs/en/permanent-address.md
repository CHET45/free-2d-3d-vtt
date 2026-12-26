# An address that stays

A link at `https://….trycloudflare.com` lives until the table stops. The next one is another, and the old links of the players
open nothing. The personal keys are the same; only the address before them changes.

The simplest way is to send the new links: console → **Players** → **Copy all personal links**. The clipboard then has a list
of lines “name — link” with today's address. Send each player their own line: whoever has the whole list can come in under
any name of it. For those who sit beside you **Show the code** is enough: a phone opens the link with its camera.

For links that never change you need a domain of your own.

## Your own domain and a Cloudflare tunnel

This suits a table at home, with no port opened on the router. The domain has to be on Cloudflare: the site is added in
their dashboard, and the domain uses their name servers.

1. Install `cloudflared`; the command is in the [quick start](quick-start.md).
2. Once, in a terminal:

   ```
   cloudflared tunnel login
   cloudflared tunnel create table
   cloudflared tunnel route dns table table.example.org
   ```

   The first command opens the browser, where you choose the domain. The second one names the number of the tunnel and the
   file with its key; show that file to nobody.
3. In the folder `.cloudflared` of your user make a file `config.yml`:

   ```
   url: http://127.0.0.1:3000
   tunnel: the-number-of-the-tunnel
   credentials-file: the-path-to-the-file-with-the-key
   ```
4. Before a game start the tunnel and the table, each in a window of its own:

   ```
   cloudflared tunnel run table
   start.cmd scene-name --host 127.0.0.1 --public-url https://table.example.org
   ```

   On macOS and Linux it is `./start.sh` instead of `start.cmd`, with the same words after it.

With `--public-url` the table opens no tunnel itself, and builds every link in **Players** on your address. More about tunnels
is [on Cloudflare's site](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/create-local-tunnel/).

## Your own server

A table on a server with the port 443 open needs no tunnel: Caddy or nginx stands in front of it. The settings are in
[The table behind your own domain](reverse-proxy.md), and a table in a container is in [The table in Docker](docker.md).

## What stays

At an address that stays, a personal link is sent once. It stops working when you press **New key** or take the player off
the list.
