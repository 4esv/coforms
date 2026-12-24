# The board

<!-- description: See where every submission of a CoForms flow waits: a column for each step with the count, the median time and the oldest, filters you can send as a link, and the same list in the terminal and the API. -->

<picture>
  <source srcset="assets/board-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/board-light.webp" alt="The board of the travel request: two submissions wait for a manager and one of them is overdue, one waits for finance, and eight are done." width="1360" height="860">
</picture>

The submissions page (`/?submissions=1`) lists the submissions you may read: the ones you started, the ones that wait or waited for you, and every one of a flow on which you hold `instance.read`. A row shows the number, the flow, who sent it, its route, who it waits on, how long it has been there and its due time. The chips filter by state and count each one, and the address holds the filters, so you can send someone the view you see. **Save this view** keeps them under a name above the list, for you and in this browser. On a keyboard, `j` and `k` move between the rows, Enter opens one and `/` goes to the search.

With a flow (`/?submissions=1&flow=<slug>`) the page is a board: a column for each step with how many wait, the median time in the step, the oldest and how many are overdue, and a column for what is done. A sentence names the step that holds the flow up: the one with the most overdue, else the slowest. The board follows the flow live.

## A form over time

The third tab, Over time (`/?submissions=1&flow=<slug>&view=time`), shows how the form does over the last 4 or 12 weeks, a year or all time, for every version or one. It opens with the finding, for example "Submissions wait longest for Finance: 2.6 days of the typical 3.1." The bar below it is a typical way through the form. Each segment is a step in its sheet colour, as long as a typical pass. The pale part is the time nobody had the task, and the deep part is the time from taking it to finishing it. A step that several people decide waits until the first decision. Below the bar each step says how many went through, were sent back or finished late, and what people chose. "Show the numbers" opens the same as tables.

- A pass is one stay at a step, and counts in the period that it finished in. A submission that a step sent back passes the earlier steps again.
- "Typically" is the median, and "one in ten" or "the slowest" is the time that the slowest tenth took at least. With fewer than five passes the page shows their times and calls nothing typical. In the bar such a step is striped.
- The times are the time on the clock, so they hold nights and weekends. Weeks begin on Monday, and days are in UTC.
- The numbers cover the submissions that you may open. The page says so when that is only a part of them.

The page measures the form, not the staff. It shows a person only with the tasks that are open with them now, in the order of the names, so that you can see who carries how much. It has no speed for a person, and it ranks nobody. A step can be slow because it asks for too much, or because one person is its only target, and both are for the form to fix.

**Export CSV** saves the submissions behind the numbers, a row each and the newest first. The list exports with its own filters in the same way.

| Columns | Hold |
|---|---|
| `number` to `send_backs` | The number, the ID, the form and its version, who sent it, the state, when it was sent and when it ended (ISO 8601, UTC), the hours between them, the open step, its holder and its due time, and how often it was sent back. |
| `<step>.passes`, `.entered_at`, `.left_at`, `.waiting_hours`, `.working_hours`, `.outcome` | One group for each step after the form. The hours are the sum of the passes. The outcome is that of the last pass; a step that several people decide lists each decision. |
| `values.<field>` | The form values that you may see: what the steps that the submission reached show, by field key. A list of choices is joined with `; `. A repeating field is one cell with a line for each of its rows, as `item: Paint; quantity: 2`. A person shows with their name. |

A list over several forms holds only the first group, because the forms share no steps and no fields. Choose one form to get the rest. The file is UTF-8 with a byte order mark, so a spreadsheet reads it at once; in Python open it as `utf-8-sig`. Text that starts like a formula (`=`, `+`, `-`, `@`) gets an apostrophe in front, so a spreadsheet does not run it. The same holds for a formula with a call in it after a semicolon or a line break inside a text. A phone number that starts with `+` gets one too.

## What you can see

Every count covers only what you may read, so two people can see different numbers. A draft belongs to its starter alone: nobody else sees it here, and that includes a submission that a step sent back to the request form.

## In the terminal and the API

```sh
coforms instance list --flow travel-request --state overdue
```

`GET /api/v1/instances` gives the same rows in pages, with the count of each state, and `GET /api/v1/flows/<slug>/board` the numbers of each column. See [API](api.md).
