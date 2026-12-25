# Reports and exports

How long requests take and where they wait, as JSON and as CSV. The full schemas are in the OpenAPI document.

## Read where the submissions of one flow stand

`GET /api/v1/flows/{slug}/board`

Every step of the published flow with the submissions that wait there, the oldest, the median time in the step and the number overdue. Every number covers only the submissions that the principal may read. The steps are in definition order; a step that only an older version has comes last, marked `retired`, while a submission still waits there.

Parameters: `slug` (required).

## Read how one flow performs over a period

`GET /api/v1/flows/{slug}/performance`

How many submissions of the flow start, finish and end otherwise in each week, how long each step takes, split into the time nobody had the task and the time somebody worked on it, and which outcomes people choose. The numbers come from the log and cover only the submissions that the principal may read, as on the board. A pass through a step counts in the period that it finished in. With fewer than five passes the answer holds their times and no typical one. The answer measures the form: a person shows only with the tasks open with them now, never with a speed.

Parameters: `slug` (required), `from`, `to`, `version`.

## Export the submissions of one flow as CSV

`GET /api/v1/flows/{slug}/export.csv`

One row for each submission that the principal may read, newest first, with its number, starter, state and dates, the times and the outcome of each step, and the form values that the principal may read: the values of the steps that the submission reached, less the fields that those steps hide. A repeating field is one cell with a line for each of its rows. Text that a spreadsheet would run as a formula starts with an apostrophe. The file starts with a byte order mark, so that a spreadsheet reads it as UTF-8.

Parameters: `slug` (required), `from`, `to`, `version`, `step`, `state`, `holder`, `starter`, `q`.

## How the work of all forms goes

`GET /api/v1/reports/overview`

The numbers of a period and of the period of the same length before it, over the requests that the caller may read. A typical time comes from every request or pass itself, never from the typical times of the forms, and there is none under five values.

Parameters: `from`, `to`, `flow`, `previousFrom`, `previousTo`.

## The report as CSV

`GET /api/v1/reports/overview.csv`

One line for each form of `readReport`, and one for all of them.

Parameters: `from`, `to`, `flow`.
