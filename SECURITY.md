# Security

## Report a hole

Write to us privately: the tab «Security» of the repository on GitHub, the button «Report a vulnerability». If the button is
not there, open an issue that says only that you found something, without the details, and we will find a private way.

Say which version you run (the menu «⋯» of the table, the line «Исходный код»), how the table was open to others (home
network, tunnel, own domain) and what an outsider can do. One or two people work on this in their spare time: expect an
answer within a week or two, not hours. Only the latest version gets fixes.

## What counts

The table is meant to stand open on the internet for an evening, through a Cloudflare tunnel or behind your own domain
([how](docs/reverse-proxy.md)). So these are holes:

- somebody without the game master's key does what only the game master may;
- a player's page is sent what only the game master or another player may know;
- a stranger with the players' link stops the server, fills the disk, or reads or writes files outside the campaign;
- text or a file from one player runs as code in another's browser.

## What is known and meant

- **A link without names on it lets in whoever has it.** Personal links («Игроки» → «Личные ссылки») close the door: then
  only the people on the list get in. Without them a typed name is guarded only by the game master's «Пустить».
- **`--dev` is for one computer.** It serves the sources, the game master's among them, and refuses a network address.
- **The game master's key opens everything.** It stands in the link the server's window prints and in the file `gm-key` of the campaign's folder (`server/.gm-key` when the campaign lies inside the program; in Docker the link is in the container's log).
  Delete the file and start again to get a new one.
- **A page over plain `http://` in the home network** is not encrypted, as any other such page.
