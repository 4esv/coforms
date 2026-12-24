# The board

<!-- description: See where every submission of a CoForms flow waits: a column for each step with the count, the median time and the oldest, filters you can send as a link, and the same list in the terminal and the API. -->

<picture>
  <source srcset="assets/board-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/board-light.webp" alt="The board of the travel request: two submissions wait for a manager and both are overdue, one waits for finance, and five are done." width="1200" height="780">
</picture>

The submissions page (`/?submissions=1`) lists the submissions you may read: the ones you started, the ones that wait or waited for you, and every one of a flow on which you hold `instance.read`. A row shows the number, the flow, who sent it, its route, who it waits on, how long it has been there and its due time. The chips filter by state and count each one, and the address holds the filters, so you can send someone the view you see.

With a flow (`/?submissions=1&flow=<slug>`) the page is a board: a column for each step with how many wait, the median time in the step, the oldest and how many are overdue, and a column for what is done. A sentence names the step that holds the flow up: the one with the most overdue, else the slowest. The board follows the flow live.

Every count covers only what you may read, so two people can see different numbers. A draft belongs to its starter alone: nobody else sees it here, and that includes a submission that a step sent back to the request form.

## In the terminal and the API

```sh
coforms instance list --flow travel-request --state overdue
```

`GET /api/v1/instances` gives the same rows in pages, with the count of each state, and `GET /api/v1/flows/<slug>/board` the numbers of each column. See [API](api.md).
