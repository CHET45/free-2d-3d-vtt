# Сервер за своим доменом

Обычно игроки заходят по ссылке туннеля Cloudflare (`https://….trycloudflare.com`), и при каждом запуске она новая. Если у вас есть свой сервер или домашний компьютер с доменом, стол можно поставить за обычный веб-сервер (Caddy, nginx): у игроков будет постоянный адрес с https, а сам стол слушает только этот компьютер.

Сервер в контейнере — [Стол в Docker](guide/docker.md), остальное на этой странице годится и для него.

## Запуск

```
node tools/run.mjs имя-сцены --host 127.0.0.1 --public-url https://table.example.org
```

- `--host 127.0.0.1` — стол слушает только этот компьютер, и порт 3000 снаружи закрыт: заходят только через прокси. Без ключа стол, как и раньше, слушает все адреса.
- `--public-url https://table.example.org` — адрес сайта, который откроют игроки: только схема и домен (с портом, если он нестандартный), без пути. Стол отвечает по корню сайта, поэтому под путём вроде `https://example.org/game/` он не заработает: дайте ему свой поддомен.

Что меняет `--public-url`:

- ссылка для игроков в разделе «Игроки» консоли («Копировать») — этот адрес; туннель Cloudflare не поднимается, даже если запустить через `start.cmd`;
- ссылка ведущего в окне сервера тоже ведёт на этот адрес;
- страница ведущего с этого сайта подключается к столу, даже если прокси не передаёт заголовок `Host` (страницу ведущего с чужого сайта стол по-прежнему не пускает);
- если адрес начинается с `https`, cookie с ключом ведущего получает флаг `Secure`: браузер не отправит ключ по обычному HTTP. Поэтому открывайте страницу ведущего по https-адресу сайта (или по `http://localhost`, если сидите за тем же компьютером).

Ключи работают и через `start.cmd` / `./start.sh`: `start.cmd имя-сцены --host 127.0.0.1 --public-url https://table.example.org`. Переход на другую сцену в разделе «Сцены» перезапускает стол на том же порту с теми же ключами; страницы на пару секунд теряют связь и подключаются снова сами.

Режим разработки (`dev.cmd`, `--dev`) за прокси не встанет: в нём сервер отдаёт исходники, а в них секреты сцены, поэтому с `--public-url` или с `--host` не на этот компьютер (не 127.0.0.1, ::1 или localhost) он не запускается.

## Что нужно от прокси

- Пробрасывать веб-сокеты: стол говорит со страницами через Socket.IO по адресу `/socket.io/`.
- Передавать заголовок `Host` (желательно; с `--public-url` страница ведущего работает и без него).
- Пропускать загрузки до 32 МБ: модель GLB ведущего — до 24 МБ.
- Не держать соединение по таймауту: сокет живёт весь вечер.

## Caddy

Caddy сам получает сертификат, пробрасывает веб-сокеты и передаёт `Host`. `Caddyfile`:

```
table.example.org {
	reverse_proxy 127.0.0.1:3000
	request_body {
		max_size 32MB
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

    client_max_body_size 32m;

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

Сертификат для nginx выдаёт, например, `certbot`. Порт стола (`3000`, или тот, что задан `--port`) должен совпадать в команде запуска и в `proxy_pass`.
