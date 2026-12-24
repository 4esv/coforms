# Try it

<!-- description: Run CoForms on your machine with Docker, without Keycloak and without passwords. You choose a person of a made-up university, act as them, and switch to see the other side of a form. -->

The demo is a made-up university: 48 people with managers and teams, ten forms, and about 385 submissions of the last six months. It has no passwords. You choose a person and act as them.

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

1. **As Michael Tanaka, decide with others.** A contract waits for the review committee. Two of four people approved it. Open it from Home and add your decision.
2. **As James Caldwell, work in procurement.** Claim a purchase requisition, choose a commodity code and approve it. Or send it back with a comment, then switch to the person who sent it.
3. **As Robert Lindqvist, find what is stuck.** Open Submissions. One travel authorization went nowhere, because the president has no manager. Give it to somebody.
4. **As Eric Halvorsen, change a form.** Open Forms, then the builder of the travel authorization. Open the same page in a second browser as the CoForms Administrator and edit together. Nothing reaches the people who fill it in until you publish.
5. **As Monica Alvarez, send a request.** Fill in a travel authorization under 2000, then one above. The second one goes to Accounts Payable as well.

To look around on your own, switch the person with the name at the top right. Each submission has a history, and what you do can be undone for a while.

## From a terminal

The same server answers the `coforms` command. In the repository, with Node 26 and pnpm 10:

```sh
pnpm install --frozen-lockfile
alias coforms="node $PWD/cli/main.ts"
coforms login --server http://localhost:8080 --as "Eric Halvorsen"
coforms instance list --state overdue
coforms flow pull travel-authorization
```

The last command writes `travel-authorization.flow.json`. [A flow as a file](flow-files.md) goes on from there.

## Stop it

```sh
docker compose -f deploy/compose.demo.yaml down --volumes
```

This deletes the demo with everything you did in it. [The demo server](demo.md) says how to show it to other people.
