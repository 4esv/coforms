# Your first form

<!-- description: Make a form with an approval in the CoForms demo, publish it, send a request and approve it as the manager. It runs in your browser with nothing to install. -->

You make a form for a key request, say who may send it and take one request to the manager who approves it. Everything happens in the demo, which runs in your browser. You install nothing, and nobody else sees it.

Open [the demo](https://coforms.aesv.io/demo/). It is a made-up university, and **View as** at the top makes you one of its people.

## 1. Make the form

1. Under **View as**, choose **Eric Halvorsen**. He administers the platform.
2. Open **Forms** and press **New form**.
3. Give it the title `Key request`. Keep **Request with one approval**, where the manager of the person who asks decides. Press **Create form**.
4. You are in the builder, on the tab **Fields**. Select **Subject** and change its **Label** to `Which door?`. This answer names the request in every list.

## 2. Say who may send it

The tab **Workflow** draws the two steps. At the top it says **Submitted by nobody**, because nobody has the right yet.

1. Open **Permissions** and press **Add access**.
2. Type `Faculty` and choose the group **Faculty and Staff**. Keep the role **Requester** and press **Add access**.

## 3. Test it

Press **Preview and test**. Under **Submitted by**, choose **Monica Alvarez**. Press **Run test**. Empty fields get examples.

The result says that the request goes to Diane Kaplan, and why: she is the manager of Monica Alvarez. A test sends no email and makes no request.

## 4. Publish it

Press **Publish**. The dialog says what the first version holds and who can submit it. Keep **Give these people permission to decide** ticked, because the managers need that right to approve. Then press **Publish version 1**.

## 5. Send a request

1. Under **View as**, choose **Monica Alvarez**.
2. Press **New request** and choose **Key request**, under **Other forms**. The side of the page says who gets it next.
3. Write `Whitlock 140` for the door and any reason, and choose a day. Press **Submit request**.

The page says that the request is now with Diane Kaplan, and when it is due.

## 6. Decide

1. Under **View as**, choose **Diane Kaplan**.
2. Open **Inbox**, find `Whitlock 140` and press **Approve**. **Undo** stands there for some seconds, and after that under **Activity** of the request.

As Monica again, open the request under **Requests**. It is completed, and **Activity** says who did what and when.

That is all of it: a form, the right to send it, a version, a request and a decision. The demo keeps your form until you choose **Reset workspace** in its menu.

## A form as a file

A form is also a file that you can keep in Git. Here is a smaller key request, written in TypeScript. This needs a server that a terminal can reach, so [start the demo with Docker](try.md#on-your-machine) and set up the `coforms` command [as described there](try.md#from-a-terminal). Then make a file to start from:

```text
$ coforms flow init key-request --ts
wrote key-request.flow.ts
```

Put this in it:

```ts
import { defineFlow } from 'coforms'

export default defineFlow({
  fields: {
    reason: { control: 'long-text', label: 'What do you ask for?', required: true },
    note: { control: 'text', label: 'Note to the person who asked' },
  },
  steps: [
    { key: 'request', targets: [{ starter: 'starter' }], fields: ['reason'] },
    {
      key: 'approval',
      targets: [{ 'manager-of': 'starter' }],
      fields: ['reason', 'note'],
      editable: ['note'],
      outcomes: ['approve', 'reject', 'send_back'],
      transitions: { reject: { end: 'rejected', comment: 'required' } },
    },
  ],
})
```

Push it, and ask who a request of Christopher Dunn would go to:

```text
$ echo '{"reason":"Whitlock 214, for the evening lab"}' > data.json
$ coforms flow push key-request.flow.ts
pushed key-request.flow.ts (draft version 1, 3 changes)
$ coforms flow dry-run key-request --data data.json --as "Christopher Dunn"
key-request draft, as Christopher Dunn
  request   starter             Christopher Dunn
  approval  manager-of:starter  Rajesh Iyer
email: assignment to Rajesh Iyer (approval)
$ coforms flow publish key-request
published key-request v1 23825068…
```

The form is now in the browser as well, where you give people access as above. From here, [A form as a file](flow-files.md) shows how the browser and the repository work on one draft, and [Test a form](test-a-flow.md) how a pull request proves that the route still holds.

## Next

- [Fields and conditions](forms.md): show the attachment only when it is needed.
- [Who a step goes to](routing.md): a team, a person named in the form, several steps.
- [Set it up locally](quick-setup.md): CoForms with a real sign-in on your machine.
