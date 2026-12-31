# Lists and reports

<!-- description: Find any CoForms request: the list with views, filters and actions on many rows, the same requests by step, reports that say where requests wait, CSV files, and the same in the terminal and the API. -->

<picture>
  <source srcset="assets/requests-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/requests-light.webp" alt="The list of requests on a desktop: number, subject, form, status, who each one is assigned to and when it is due, with views and filters above." width="1440" height="900">
</picture>

**Requests** (`/requests`) lists every request you may read: the ones you submitted, the ones that wait or waited for you, and every request of a form on which you may see all.

## Find a request

- **Views** stand above the list: All, Assigned to me, My requests, Overdue, No assignee and Completed, each with its count. **Save view** keeps your filters, columns and order under a name, for you alone or for a team.
- **Filters** narrow it by status, form, assignee, requester, due time and more. The address holds them, so you can send somebody the list you see.
- **Search** in the page looks through this list. The search at the top, or Ctrl or Cmd and K, finds any request, form or person.
- **Columns** chooses what a row shows. With one form chosen, its answers can be columns too.

Press a row to open the request, or the space bar to read it beside the list. `j` and `k` move, `x` selects and `/` searches. `?` lists every key.

## Act on several requests

Select rows, and a bar takes the place of the filters: claim, approve, reassign, remind or export them. Each request is decided on its own. The ones that the engine refuses stay selected, each with the reason.

## By step

Choose one form and the layout **Board** to see its requests by step: a column for each step, with how many wait there and the median time of the step, and one for what ended in the last seven days. The median covers every request that you may read and that left the step. Under five of them there is none. A request moves by a decision and never by dragging it.

## Reports

<picture>
  <source srcset="assets/report-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/report-light.webp" alt="The report of a travel form: the step where requests wait longest in one sentence, the numbers of the period and of the one before, and the median time of each step." width="1440" height="900">
</picture>

**Reports** (`/reports`) covers all forms that you may read, and `/reports/<slug>` one of them. It opens with the finding, for example "Requests wait longest at Cost review: a median of 4 d." Then it shows what is overdue now, what was submitted and finished in the period and in the one before it, how long it took, and the time of each step split into waiting and working.

- A step counts in the period that it finished in. A request that a step returned passes the earlier steps again, and each pass counts.
- The usual time is the median, and the slowest tenth took at least the time beside it. With fewer than five passes the page shows their times and calls nothing typical.
- The times are the time on the clock, so they hold nights and weekends. Weeks begin on Monday, and days are in UTC.
- The numbers cover the requests that you may open. The page says so when that is only a part of them.

A report measures the form, not the staff. It shows a person only with the work that is open with them now, so that you can see who carries how much. It has no speed for a person, and it ranks nobody. A step can be slow because it asks for too much, or because one person is its only assignee, and both are for the form to fix.

## Export as CSV

**Export** on the list saves the requests that it shows, up to 10,000 of them, and **Export CSV** on a report the requests behind its numbers, a row each and the newest first.

| Columns | Hold |
|---|---|
| `number` to `send_backs` | The number, the ID, the form and its version, who submitted it, the state, when it was submitted and when it ended (ISO 8601, UTC), the hours between them, the open step, its holder and its due time, and how often it was returned. |
| `<step>.passes`, `.entered_at`, `.left_at`, `.waiting_hours`, `.working_hours`, `.outcome` | One group for each step after the form. The hours are the sum of the passes. The outcome is that of the last pass; a step that several people decide lists each decision. |
| `values.<field>` | The form values that you may see: what the steps that the request reached show, by field key. A list of choices is joined with `; `. A repeating field is one cell with a line for each of its rows, as `item: Paint; quantity: 2`. A person shows with their name. |

A list over several forms holds only the first group, because the forms share no steps and no fields. Choose one form to get the rest. The file is UTF-8 with a byte order mark, so a spreadsheet reads it at once; in Python open it as `utf-8-sig`. Text that starts like a formula (`=`, `+`, `-`, `@`) gets an apostrophe in front, so a spreadsheet does not run it. The same holds for a formula with a call in it after a semicolon or a line break inside a text. A phone number that starts with `+` gets one too.

## What you can see

Every count covers only what you may read, so two people can see different numbers. A draft belongs to its author alone: nobody else sees it here, and that includes a request that a step returned to the request form.

## In the terminal and the API

```sh
coforms instance list --flow travel-authorization --state overdue
```

`GET /api/v1/instances` gives the same rows in pages, with the count of each state, `GET /api/v1/flows/<slug>/board` the numbers of each step, and `GET /api/v1/reports/overview` a report over all forms. See [API](api.md).
