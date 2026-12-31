# Try the demo

<!-- description: Try CoForms as the people of a made-up university: in your browser with nothing to install, or on your machine with Docker. Seven things to do first, from a decision to a change of a form. -->

The demo is a made-up university: 48 people with managers and teams, ten forms, and about 380 requests of the last six months. It has no passwords. You choose a person and act as them.

## In your browser

Open [coforms.aesv.io/demo](https://coforms.aesv.io/demo/). The server and its database run inside the page, so there is nothing to install, and what you do stays in your browser. **View as** at the top makes you another person. Two people on two computers do not see each other's work there. For that, [start a server of your own](#on-your-machine).

A new version keeps what you did. If you changed nothing, you get its new examples at once. If you did, the page offers them, and **Reset workspace** in its menu brings them at any time.

## What to do first

1. **As Diane Kaplan, decide.** Your inbox holds what your department asks for. Open a purchase, read it and press **Approve**. Some have a decision that Diane's [agent](agents.md) prepared, with its reasons; use it, change it or set it aside. Some rows say "for Eleanor Whitcombe": she is away, and Diane is her [stand-in](away.md). The agent prepared one of those too. The next request opens by itself, and **Undo** stands beside the message for some seconds.
2. **As James Caldwell, work in procurement.** Claim a purchase requisition, choose a commodity code and approve it. Or return it for changes with a comment, then switch to the person who sent it.
3. **As Michael Tanaka, decide with others.** A contract waits for the review committee, and some of its members have approved it. Find it in your inbox and add your decision.
4. **As Priya Natarajan, decide for one office.** Hannah Brooks asks for strain sensors for the footbridge. Sponsored programs and facilities have approved, and the request waits for information security. Approve it, and it goes on.
5. **As Robert Lindqvist, find what is stuck.** Open **Requests** and the view **No assignee**. One travel request reached nobody, because the president has no manager. Give it to somebody. Then open **Reports** to see which step is late most often.
6. **As Eric Halvorsen, change a form.** Open **Forms**, then the travel request. Move the limit of the cost review and test it. Nothing reaches the people who fill it in until you publish.
7. **As Monica Alvarez, send a request.** Press **New request** and choose the travel request. Send one under $2,000, then one above. The second one goes to Accounts Payable as well.

On a server of your own, **View as** is in the menu under your name. The history of a request says who did what, and you can undo your latest action for a while. Press `?` for the keys, and Ctrl or Cmd and K to find anything.

## On your machine

This starts a real server that several people can share. You need Docker and a copy of the repository. No image is published yet, so the command builds one first.

```sh
git clone https://github.com/4esv/coforms.git
cd coforms
deploy/demo.sh up
```

It prints a link with a key. Open the link, once, and choose a person. `--port 9000` takes another port than 8080.

Two people can now build one form together: open the travel request in **Forms** as Eric Halvorsen, and the same page in a second browser as Naomi Ferris.

<picture>
  <source srcset="assets/sign-in-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/sign-in-light.webp" alt="The first page of the demo on a phone: Choose a person, with six people to start as, each with their job and what they do." width="390" height="780">
</picture>

## From a terminal

The same server answers the `coforms` command. In the repository, with Node 26 and pnpm 10:

```sh
pnpm install --frozen-lockfile
alias coforms="node $PWD/cli/main.ts"
export COFORMS_DEMO_KEY="$(sed -n 's/^COFORMS_DEMO_KEY="\(.*\)"$/\1/p' deploy/demo.env)"
coforms login --server http://localhost:8080 --as "Eric Halvorsen"
coforms instance list --state overdue
coforms flow pull travel-authorization
```

The last command writes `travel-authorization.flow.json`. [A form as a file](flow-files.md) goes on from there.

## Stop it

```sh
deploy/demo.sh down --volumes --yes
```

This deletes the demo with everything you did in it. Without `--volumes --yes` it stops and keeps the data. [The demo server](demo.md) says how to show it to other people.
