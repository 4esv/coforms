# The demo server

<!-- description: Run the CoForms demo server for an evaluation: a server without Keycloak and passwords, how to reset it, how to protect it with a key when other people can reach it, and how to run it without Docker. -->

`deploy/compose.demo.yaml` runs CoForms for an evaluation: `postgres`, `server` and `worker`, without Keycloak. The first start creates an administrator and loads the demo organization.

```sh
docker build -f deploy/Dockerfile -t coforms:local .
docker compose -f deploy/compose.demo.yaml up -d --wait
```

The sign-in page lists the demo people. One tap makes you that person, and signing out returns to the list. There is no password, so anyone who can reach the server can act as anyone. The server listens on `127.0.0.1` only.

## Start again

To delete everything and start again:

```sh
docker compose -f deploy/compose.demo.yaml down --volumes
docker compose -f deploy/compose.demo.yaml up -d --wait
```

## Show it to other people

To show the demo to other people, put a reverse proxy in front of it, set `COFORMS_PUBLIC_URL`, and set `COFORMS_DEMO_KEY` to a long random value. A first visit then needs the key. Send people the link `https://demo.example.com/?key=<key>`, or let them type the key on the sign-in page. A cookie remembers a proof of it for 30 days.

| Variable | Default | Purpose |
|---|---|---|
| `COFORMS_IDENTITY_PROVIDER` | `keycloak`; `demo` in this file | Where people and groups come from. Also `identity.provider` and `--identity-provider`. |
| `COFORMS_DEMO_KEY` | none | The key a first visit needs. Also `identity.demoKey` and `--demo-key`. |

## Without Compose

The demo directory works without Compose too. It needs an empty database:

```sh
export COFORMS_IDENTITY_PROVIDER=demo
coforms init --admin-email admin@example.com --no-serve
coforms seed demo --profile organization
coforms serve
```

A database belongs to the first identity provider that used it. The server refuses to start with the other one, so a demo cannot become an installation. `coforms admin backup` does not hold the demo people; copy a demo with `pg_dump`.

## Read the emails

The worker sends the emails of what you do in the demo. Add Mailpit to read them at `http://localhost:8025`:

```sh
COFORMS_SMTP_URL=smtp://mailpit:1025 \
  docker compose -f deploy/compose.demo.yaml --profile mail up -d --wait
```

The emails of the six months before are marked `suppressed` and are never sent.
