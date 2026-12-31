# The demo server

<!-- description: Run the CoForms demo server for an evaluation: a server without Keycloak and passwords, how to reset it, how to run it on a server of your own behind a proxy with a key, how to back it up, and how to run it without Docker. -->

`deploy/compose.demo.yaml` runs CoForms for an evaluation: `postgres`, `server` and `worker`, without Keycloak. The first start creates an administrator and loads the demo organization.

```sh
docker build -f deploy/Dockerfile -t coforms:local .
docker compose -f deploy/compose.demo.yaml up -d --wait
```

The sign-in page lists the demo people. One press makes you that person, and **View as** in the menu under your name switches to another one. There is no password, so anyone who can reach the server can act as anyone, and every page says so. The server listens on `127.0.0.1` only.

## Start again

To start again from nothing while it runs:

```sh
docker compose -f deploy/compose.demo.yaml exec worker node dist/cli/main.js demo reset --yes
```

The new demo is built beside the running one and then takes its place, so nobody waits longer than a moment. Everyone chooses a person again. To delete the demo and its data, run `docker compose -f deploy/compose.demo.yaml down --volumes`.

## On a server of your own

You need a Linux server with Docker and Compose 2, a reverse proxy that ends TLS, such as Caddy, and a name that points to the server. The steps use `coforms.example.org`.

1. Get the code and start the demo:

    ```sh
    git clone https://github.com/4esv/coforms.git && cd coforms
    deploy/demo.sh up --url https://coforms.example.org
    ```

    The script checks what it needs, builds the image, starts the containers and prints the link for a first visit with a new key, once. Without `--url` it serves `http://localhost:8080` on the machine itself. The key and the settings stay in `deploy/demo.env`, which only you can read. The demo listens on `127.0.0.1:8080`; `--port` takes another port.

2. Give the proxy the site. [`deploy/caddy.example`](../deploy/caddy.example) is one for Caddy: put it in your Caddyfile with your name and reload Caddy. Caddy that runs in a container cannot reach `127.0.0.1` of the server. Name its network with `deploy/demo.sh up --network <name>`, and use `reverse_proxy coforms-demo:8080`.

3. Open the link. The server puts a proof of the key into a cookie and sends the browser on to an address without the key. Send the same link to the people you invite.

Another proxy works too when it passes WebSocket on, takes bodies of 20 MB for attached files, and sets `X-Forwarded-For` to the address that it sees. CoForms reads that header from private addresses only, because the port is open on the server itself only, and takes the last address that is not a proxy. It does not read `X-Forwarded-Proto`: an `https` public address makes the cookies secure.

### Everyone's demo, or your own

- A demo that strangers use: `deploy/demo.sh up --reset 'daily 04:00 UTC'` starts it again every night. `--reset off` stops that.
- A private one whose changes stay: leave `--reset` out, which is the default. `--empty`, at the first `up`, begins with an administrator and without the university. `--name "Example Works"` and `--time-zone Europe/Oslo` say whose it is, on the pages, in emails and on printed requests. The administrator then adds the people under **People**.

Without a real identity provider, everyone who has the key can act as anyone. Keep real data out, and use an [installation with Keycloak](deployment.md) for work.

### Look after it

| Command | Does |
|---|---|
| `deploy/demo.sh status` | Shows the address, the state, the memory and the disk. |
| `git pull && deploy/demo.sh update` | Backs up to `deploy/demo-backup.json`, builds the new image and starts it. The demo is away for some seconds. |
| `deploy/demo.sh reset --yes` | Starts the demo organization again from nothing, in less than half a minute, while the old one still answers. |
| `deploy/demo.sh backup <file>` | Writes the log, the attached files, the people and the groups to a file, which only you can read. |
| `deploy/demo.sh restore <file> --yes` | Puts a backup in the place of what the demo holds now. |
| `deploy/demo.sh down` | Stops it and keeps the data. `up` starts it again. |
| `deploy/demo.sh down --volumes --yes` | Removes it with its data, key and settings; `deploy/demo-backup.json` stays when an update wrote one. Then remove the image with `docker image rm coforms:demo` and the site from the proxy. |

The script works on the Compose project `coforms-demo` and on nothing else.

### What it costs

Measured with the university loaded: about 200 MB of memory when nobody is busy and 290 MB while eight people work (the server 120, the worker 60, PostgreSQL 110). The limits of the three containers add up to 1 GB, and a start, a backup or a restore may take up to 1 GB more while it runs. The disk holds 100 MB of data at first and up to 250 MB, at most 15 MB of logs for each container, and the images: 430 MB for CoForms and 670 MB for PostgreSQL. The log and the files of a demo stop at 64 MB together. The server then refuses changes until you reset it.

### What protects it

Each container runs without privileges and with a read-only file system. The database has no port and no way out of its network. Each client address may write 120 times and guess the key 10 times in a minute, and all of them together ten and twenty times that; after that the answer is 429 with `Retry-After`. A demo calls no other system, so it takes no [connector](connectors.md).

| Variable | Default | Purpose |
|---|---|---|
| `COFORMS_IDENTITY_PROVIDER` | `keycloak`; `demo` in this file | Where people and groups come from. Also `identity.provider` and `--identity-provider`. |
| `COFORMS_DEMO_KEY` | none | The key a first visit needs. Also `identity.demoKey` and `--demo-key`. |
| `COFORMS_DEMO_RESET` | none | When the worker starts the demo again, as `daily 04:00 UTC`. Also `demo.reset`. |
| `COFORMS_LIMIT_WRITES`, `COFORMS_LIMIT_WRITES_TOTAL` | `0`; `120` and `1200` in this file | Changes in a minute, for one client address and for all. `0` sets no limit. Also `limits.writes` and `limits.writesTotal`. |
| `COFORMS_LIMIT_KEY_TRIES`, `COFORMS_LIMIT_KEY_TRIES_TOTAL` | `0`; `10` and `200` in this file | Wrong demo keys in a minute, for one client address and for all. Also `limits.keyTries` and `limits.keyTriesTotal`. |
| `COFORMS_TRUSTED_PROXIES` | none; `private` in this file | The addresses and ranges whose `X-Forwarded-For` is read, with commas. `private` is every private address. Also `limits.trustedProxies`. |

## Without Compose

The demo directory works without Compose too. It needs an empty database, and in a checkout the built interface:

```sh
pnpm install --frozen-lockfile && pnpm build:web
export COFORMS_IDENTITY_PROVIDER=demo
export COFORMS_DATABASE_URL=postgres://coforms:coforms@localhost:5432/coforms_demo
coforms demo prepare
coforms serve
```

A database belongs to the first identity provider that used it. The server refuses to start with the other one, so a demo cannot become an installation. `coforms admin backup` writes the demo people too, and `coforms demo restore <file> --yes` or `coforms admin restore <file>` into an empty database brings them back.

## Read the emails

The worker sends the emails of what you do in the demo. Add Mailpit to read them at `http://localhost:8025`:

```sh
COFORMS_SMTP_URL=smtp://mailpit:1025 \
  docker compose -f deploy/compose.demo.yaml --profile mail up -d --wait
```

The emails of the six months before are marked `suppressed` and are never sent.
