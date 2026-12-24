# Try it

<!-- description: Run CoForms on your machine with Docker, without Keycloak and without passwords. You choose a person of a made-up museum, act as them, and switch to see the other side of a form. -->

The demo is a made-up museum: 13 people with managers and teams, seven forms, and 58 submissions of the last six weeks. It has no passwords. You choose a person and act as them.

## Start it

You need Docker and a copy of the repository. No image is published yet, so the first command builds one.

```sh
git clone https://github.com/4esv/coforms.git
cd coforms
docker build -f deploy/Dockerfile -t coforms:local .
docker compose -f deploy/compose.demo.yaml up -d --wait
```

Open `http://localhost:8080` and choose a person.

<picture>
  <source srcset="assets/people-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/people-light.webp" alt="The first page of the demo on a phone: a list of people to act as, each with their job." width="390" height="780">
</picture>

## What to do first

[Ten minutes through the demo](tour.md) takes you through one approval, a send back, a committee, a signature, a form that two people build, and the board, as the people of the museum.

To look around on your own, switch the person with the name at the top right. Each submission has a history, and what you do can be undone for a while.

## From a terminal

The same server answers the `coforms` command. In the repository, with Node 26 and pnpm 10:

```sh
pnpm install --frozen-lockfile
alias coforms="node $PWD/cli/main.ts"
coforms login --server http://localhost:8080 --as "Dilys Morgan"
coforms instance list --state overdue
coforms flow pull travel-request
```

The last command writes `travel-request.flow.json`. [A flow as a file](flow-files.md) goes on from there.

## Stop it

```sh
docker compose -f deploy/compose.demo.yaml down --volumes
```

This deletes the demo with everything you did in it. [The demo server](demo.md) says how to show it to other people.
