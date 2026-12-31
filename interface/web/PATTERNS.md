# Building a screen

How the interface is put together (ADR 0025). Read this, open `/dev/patterns` in a development build, and copy.

## Add a screen in three steps

1. Make `screens/<name>/<Name>Page.tsx` with a default export that takes `ScreenProps`.
2. Point its line in `routes.ts` at it. The address is there already; `lib/addresses.ts` writes every link (`to.request(id)`), never a string.
3. Read with `useQuery` in `data/`, compose from `ui/`, write with `useIntent`.

```tsx
export default function PeoplePage(): ReactNode {
  const people = useQuery(['people'], listUsers)
  const settings = useTableSettings('people', COLUMNS)
  const [search, change] = useSearch()
  return (
    <Page body="fill" header={<PageHeader title="People" acts={[{ label: 'Add person', primary: true, onClick: add }]} />}>
      <DataTable
        label="People"
        rows={people.data}
        problem={people.problem}
        onRetry={() => void people.reload()}
        rowKey={(row) => row.id}
        rowLabel={(row) => row.displayName}
        columns={COLUMNS}
        settings={settings}
        href={(row) => to.people(row.id)}
        empty={<EmptyState title="No people" />}
        page={1} size={200} total={people.data?.length} onPage={() => undefined}
        phone={(row) => ({ title: row.displayName, detail: row.title })}
      />
    </Page>
  )
}
```

`/requests` is the full example of a list, `/requests/:id` of a record.

## Run it

| Command | Does |
|---|---|
| `pnpm dev:web` | The sources with fast reload. `COFORMS_DEV_SERVER` names the server that answers the API (default `http://localhost:8080`); set its `COFORMS_PUBLIC_URL` to the address you open, or a write is refused. |
| `pnpm build:web` | `interface/dist`, which the server serves. |
| `pnpm exec tsc -p interface/web` | The type check. `make typecheck` runs it too. |
| `pnpm theme` | Rebuild the theme after a change of `theme/coformsTheme.ts`. |

Component docs: `pnpm exec astryx component <Name>`, `pnpm exec astryx docs <topic>`.

## Where things are

| Folder | Holds |
|---|---|
| `lib/` | What every screen needs: `router`, `addresses`, `query`, `errors`, `session`, `live`, `intents`, `shortcuts`, `prefs`, `words` |
| `data/` | The reads of a subject, typed: `requests.ts`, `request.ts`. The only place that names the arguments of a client function |
| `ui/` | The patterns below |
| `shell/` | The navigation, the command menu, the account, the bell |
| `screens/` | One folder for each screen |

## Patterns

| Need | Use | From |
|---|---|---|
| A page | `Page` (`body="fill"` when a table scrolls, `width="text"` or `"form"` for a column) | `ui/page` |
| The head of a page: `parent`, title, `badge`, `acts`, `more`, `facts`, `tabs` | `PageHeader` | `ui/page` |
| A titled part | `PageSection` | `ui/page` |
| Records, one page of them at a time | `DataTable`, `useTableSettings`, `TableOptions` | `ui/table` |
| A table inside a page | `InsetTable`; `InsetFrame` around a plain `table` that has a shape of its own | `ui/inset` |
| Actions on several rows | `SelectionBar` in the place of the `FilterBar` | `ui/table` |
| Parts of a page, views and filters | `ViewTabs`, `FilterBar` over `useSearch`; `screens/requests/SavedViews.tsx` shows how a view is saved | `ui/filters` |
| A record with a side panel and a decision | `DetailLayout`, `DecisionBar` | `ui/detail` |
| Fields to fill in | `Fields`, `Field` (all seventeen controls), `PersonField` | `ui/fields` |
| Answers to read | `Answers`, `AnswerValue`, `answerWords` | `ui/answers` |
| One act with words | `ActionDialog` | `ui/dialogs` |
| Are you sure | `Confirm`, only for what others see at once or what cannot be undone | `ui/dialogs` |
| A panel over the page | `SideSheet` | `ui/dialogs` |
| State, person, time | `StatusText` in a row (`at` names the step),  `StatusBadge` in a header, `Person`, `When`, `Due`, `None` | `ui/status` |
| History | `Timeline` | `ui/timeline` |
| A whole request in a page or a pane | `RequestView` | `screens/request/RequestView` |
| A condition in words | `notNeeded`, `skipSentence`, `conditionSentence`, `list` for "A, B and C" | `lib/conditions` |
| What a step or an outcome is called | the `stepLabel` and `outcomeLabel` of the read, else `humanize`; `stepName(view, key)` on a request | `lib/words`, `screens/request/names` |
| "3 of 21 in Assigned to me" on the request, and the way back to that list | `writeTrail` when a row opens | `lib/trail` |
| The room that a part has | `useWidth` | `ui/detail` |
| An amount | `amount(value, currency)` | `lib/words` |
| Nothing, no match, failed, refused | `EmptyState`, `NoResult`, `ErrorState`, `NoAccess` | `ui/page`, `ui/table` |
| Loading | `DataTable` has its own; `TextSkeleton` elsewhere | `ui/page` |
| A key | `useShortcut({ keys: 'a', label: 'Approve' }, …)`; it lists itself under `?` | `lib/shortcuts` |

A phone is `usePhone()`, below 768 px. `DataTable` and `InsetTable` become lists, `ActionDialog` and `SideSheet` become sheets, `ViewTabs` with `many` a selector, `FilterBar` one button, and `PageHeader` keeps the primary action and puts the others in "More", all by themselves. One bar stands at the bottom: the navigation, or that of the page in its place (`data-phone-bar`).

### A head that reads well

- `acts` are data, not buttons: at most one is `primary`, and it stands last. What seldom happens goes to `more`. `controls` is for what is no button, as a layout to choose.
- A page that belongs to another names it in `parent`; nothing else leads back.
- `facts` is one line of who, when and how many. `description` only says what the title does not.

### A list that reads well

- A table measures its values and headings (`ui/fit.ts`), so a column is as wide as the longest of them, up to `most` (264), and a heading is never cut. `pixel(n)` is only the width before the values are there. One column is `proportional` and takes the rest: the name or the subject. A width that a person drags is kept.
- Numbers, amounts and durations have `align: 'end'`. What a cell cuts shows whole at the pointer.
- Give `leaves: 3` (first to go) to `1` (last) to each column that a narrow window can do without. A column without `leaves` never leaves, nor does the one that orders the rows. `locked` columns stay at the start.
- A view does not show a column that says the same in every row: pass other `hidden` flags for that view (`columnsOf` in `screens/requests/columns.tsx`).
- `menu={(row) => <MoreMenu … />}` is the menu of a row; `note` is a word after the range.
- The text field of a list says "Filter requests", with what it looks at in `by`. "Search" is the one in the top bar, which finds everything.
- A filter is a `ChoiceFilter`: `many` for several values, `more` to stand behind "More filters", `days` for a period with days to pick. A chip says its value: "Due: Overdue".
- On a phone a row is two lines: `title` and the `fact` that decides, then the state and the number. `lead` puts the views in the place of the text field, and `selecting` turns the rows into choices.

## Reading and writing

- `useQuery(key, read)` answers `data`, `problem`, `loading`, `fetching`, `reload`. A key starts with its subject: `['request', id, 'mail']`. Two screens with one key share one read.
- `invalidate('requests')` makes every key that starts so stale; what shows reads again. `changedRequest()` does it for all that shows requests.
- `useLive({ instance })` or `{ flow }` follows the server's notices.
- `const { act, acting, problem } = useIntent(instanceId)`, then `await act({ type: INTENT.released, payload: { version } })`. It answers `undefined` when the intent stands, else the `Problem`. Show it where the person acted: `ActionDialog` does so when `onAction` returns it.
- Many at once: `applyBulk` with one intent, as `screens/requests/BulkActions.tsx` does. It answers for each request, and the refused ones stay selected with the reason.
- `patch(key, change)` changes an answer at once and returns the way back. Use it only for what the engine cannot refuse for a reason that the person must read.
- A `Problem` has a `kind`, a `message` for people and `fields` by key. Nothing else reaches a screen.
- An operation that you build yourself takes `operationId()` and `operationTime()` from `lib/sources.ts`, and a new request `instanceId()`. Never `crypto.randomUUID()` or `Date.now()`: the golden paths in a browser set these sources and compare each event with the engine (I6).
- Never work out a permission. Show what `allowedOutcomes`, `canReassign` and the scopes (`useSession().can`) say; a refusal is a normal answer (A9).
- A 403 or a 404 clears the data of its key, so nothing stays on the screen that the reader may not read any more (I8).

## Look

- Colour means status. The five tones are in `lib/words.ts`; the accent is for the primary button, the selection and links. No other colour.
- Every size and colour is a token (`pnpm exec astryx docs tokens`). Styles stand in a `*.module.css` beside the component. There is no StyleX compiler here, so `stylex.create` and `xstyle` do not work.
- A button has an edge, a filter is a grey chip, and one that is set is blue. Red fills a button only in the question before it happens.
- A refusal at a field is its red border and a line of small words with a mark; a `Banner` is for a region that failed.
- Rows, not cards. Regions are divided by one line, not by boxes.
- Icons: `<Icon icon="search" />` for a name that Astryx knows, else one from `ui/icons.tsx`.

## Words

- People read "request" and "form", never submission, instance or flow. Never an id, a key, a scope or JSON.
- Sentence case. Nouns for pages, verbs for buttons, and a button says what happens: "Reject request".
- No exclamation marks, no "please", no "sorry", no jokes.
- Every word that a value becomes is in `lib/words.ts`: `statusOf`, `outcomeVerb`, `outcomePast`, `shortDate`, `dueWords`, `duration`, `count`.
- An empty list says what it would hold, and offers the way on when there is one.
- Say what is the case now, never what it is "not yet".
- A person stands before the act: "Diane Kaplan approved Budget check".

One thing has one word on every screen:

| Write | It means | Never |
|---|---|---|
| Request, number, title | What a person submitted, "REQ-1042", what it asks | submission, instance, id, subject line |
| Form, step, field, outcome | The parts of what is built | flow, stage, question key |
| Assigned to me | Everything in the Inbox: claimed by me, or free for me to claim | my tasks, available |
| Unclaimed | Several people can take it and nobody has | available, not claimed, "No, 4 can" |
| Claimed by … | One person took it and decides | held, locked, opened |
| Waiting on you | The first line of a request whose decision is the reader's | pending your action |
| Return for changes, Returned | The request goes back to an earlier step | send back, reject |
| Not needed: only when … | A step that its condition left out (`notNeeded`) | skipped, not (…) |
| Open | Submitted and not finished | pending, active |
| Overdue, "2 days overdue" | After the due time of the step | late, expired |
| Median time | The time in the middle, one figure in the sentence, the chart and the table | average, typical wait |
| Agent, "through Desk helper" | A program with a key that acts for a person; both names stand together | bot, robot, assistant, token |
| Prepared by …, Proposes | What an agent wrote for a decision. It is no decision | suggested by AI, recommended |
| Role, permission, access | What a person may do | grant, scope, policy |
| Sending is off | This server sends no email or call | demo |
| Evaluation | Anyone who can open this server can act as anyone in it (`EvaluationBadge`) | demo, sample data |

`lib/vocabulary.test.ts` reads every sentence of the sources and fails on the words that nobody should meet.

A number says what it counts and opens exactly that. Three numbers stand in the frame, and none of them counts what another one counts:

| Number | Counts |
|---|---|
| Inbox | Requests that wait on the reader (`useInboxCount`) |
| Bell, and "Unread" under Notifications | Requests with news: a decision, a return, a mention (`useUnread`). Work that waits is in the Inbox |
| Drafts | What the reader began and did not submit |

## Attributes that the suites select by

`stories/` and `integration/` select by data attributes. These exist here with the meaning they had:

| Attribute | On |
|---|---|
| `data-field-row`, `data-required`, `data-sync`, `data-sync-for`, `data-error-for` | `Field`, `Answers` |
| `data-add-row`, `data-remove-row` | rows of a repeating field |
| `data-signature-field`, `data-signature-name`, `data-signature-again`, `data-signature`, `data-signature-state` | signatures |
| `data-outcome`, `data-claim`, `data-decision`, `data-outcome-comment`, `data-open="send-back"`, `data-send-back-comment` | the decision |
| `data-reassign-reason`, `data-takeover-reason`, `data-withdraw-reason`, `data-cancel-reason`, `data-undo` | the other actions |
| `data-timeline`, `data-timeline-section`, `data-timeline-seq`, `data-timeline-type`, `data-timeline-undone`, `data-timeline-changes`, `data-undo-action`, `data-undo-reason` | the history |
| `data-decided`, `data-undo-decision`, `data-next`, `data-answers-wanted`, `data-more-decisions` | the decision, and what follows it |
| `data-prepared` with `data-used` and `data-outdated`, `data-prepared-outcome`, `data-because`, `data-use-prepared`, `data-set-aside` | what an agent prepared |
| `data-comments-on`, `data-comment-text`, `data-comment-send`, `data-correct`, `data-mention` | comments |
| `data-status-line`, `data-tracker`, `data-presence`, `data-print-pdf`, `data-more` | the request |
| `data-connection` with `data-mode`, `data-logout`, `data-demo-person` | the account menu |

New: `data-status` (the state of a row or a header), `data-row` (a row of a table), `data-step` with `data-state` and `data-look` (a step), `data-count` (the total of a list), `data-view-count`.

## Prove a screen

Suites do not know markup: one object for each screen in `tools/ui/` says what a person does and reads (`tools/ui/README.md`).

| Command | Proves |
|---|---|
| `pnpm exec vitest run --project integration integration/web-<screen>.test.ts` | The screen against a real server and PostgreSQL (`integration/stage.ts` opens the story or the university) |
| `pnpm exec vitest run --project browser web.test` | The golden paths of the stories, event by event |
| `node tools/ui/smoke.mjs` | Every address in light, dark and on a phone: no exception, no break of the page policy, one first heading, nothing too wide |

All of them need `pnpm build:web`. `integration/web-access.test.ts` holds names, roles, focus and contrast: give it one line for each new screen.
