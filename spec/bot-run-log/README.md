# Bot run log, version 1

A small, open format for what a team of agent bots did: one JSON line each time a station claims
a task, opens a PR, passes a review, merges, skips a slot. Any bot runner can write it; any tool can
read it. [Orca Bot Factory](https://github.com/ngoclinh93qt/orca-bot-factory) writes it, and
[Bot Metrics](../../README.md) reads it for the Canvas, the PR views and the cost of each merged PR.

The point of the format is that every line says what it means in shared words (`role`, `outcome`,
`place`), so a reader never has to know the writer's station names.

- Schema: [`v1.schema.json`](v1.schema.json) (JSON Schema 2020-12)
- Examples: [`fixtures/`](fixtures)
- Checker: `node spec/bot-run-log/check.mjs <runs.jsonl>` (Node 18+, no packages)

## The file

- Path: `<git common dir>/factory/runs.jsonl` of the project the bots work on, for example
  `.git/factory/runs.jsonl`. It is shared by every worktree and never committed.
- UTF-8 [JSON Lines](https://jsonlines.org): one object per line, appended, never rewritten.
- Write each line with a single append of under 4 KB, so lines from parallel runs never mix.

## A line

```json
{"schema":"bot-run-log/1","time":"2026-12-02T03:47:01Z","station":"review","ref":"pr#228","result":"changes","role":"review","outcome":"changes","place":"build","rounds":1,"ws":"bot-reviewer-20261202T104232"}
```

| Field | Required | Meaning |
|---|---|---|
| `schema` | yes | Always `"bot-run-log/1"` in this version. |
| `time` | yes | When, RFC 3339 in UTC ending in `Z`. |
| `station` | yes | The writer's own name for the step (`builder-opus`, `review`, `nhip`). |
| `ref` | yes | What it is about: `pr#<n>`, `issue#<id>`, a 40-character commit sha, or a free word (`-`, a lane). The issue `<id>` is a GitHub number (`issue#215`) or a Jira-style key (`issue#ABC-123`: capital letter, then capitals, digits or `_`, a dash and a number). |
| `result` | yes | The writer's own word (`claimed-rework`, `blocked:merge`). For people; readers use `outcome`. |
| `role` | yes | What kind of step wrote it, from the list below. |
| `outcome` | yes | What happened, from the list below. |
| `place` | no | Where the `pr#`/`issue#` task stands after this line. Left out when the line does not move it. |
| `rounds` | no | Integer ≥ 0: earlier passes of this task through this step. |
| `note` | no | Free text for people. |
| `ws` | no | The run's workspace folder name. Joins the line to the agent session that ran there, which is how token cost reaches a PR. |

Writers may add other fields. Prefix fields of your own with `x-` so a later version never clashes with them.

### `role`

| Value | The step |
|---|---|
| `plan` | Shapes ideas, designs and architecture before work is ready. |
| `board` | Moves a task between stages on the board (no work itself). |
| `build` | Writes the change and opens or updates the PR. |
| `gate` | Automatic checks on a commit (tests, scanners). |
| `review` | Reads the change and passes it or sends it back. |
| `qa` | Tries the built thing and passes it or sends it back. |
| `ship` | Merges, releases, publishes. |
| `schedule` | Decides which run starts when (dispatch, skips, leases). |
| `ops` | Everything else: repair, reports, chat posts, upkeep. |

### `outcome`

| Value | Meaning |
|---|---|
| `claimed` | Took the task (new work or rework). |
| `opened` | Opened a PR for the task. |
| `moved` | Moved the task to another stage (`role: board`). |
| `pass` | Checked and passed. |
| `changes` | Checked and sent back for changes. |
| `failed` | Could not finish: checks failed, an error, unreadable input. |
| `blocked` | Cannot go on until something else changes (a conflict, a missing approval). |
| `merged` | The PR is merged. |
| `dispatched` | A run was started. |
| `skipped` | Nothing done this time: no slot, waiting on dependencies, work limit reached. |
| `stale` | The task moved on before this step finished; the step stopped. |
| `released` | Gave the task back without a verdict. |
| `dropped` | Stopped working on the task for good. |
| `handed-off` | Passed the task to a stronger model, another bot or another step. |
| `needs-human` | Waiting on a person. |
| `info` | Anything else worth recording. |

### `place`

The board a reader draws, left to right: `plan` → `ready` → `build` → `review` → `qa` → `ship` →
`done`, with `human` beside them for tasks waiting on a person.

## Rules for readers

1. Skip a line that is not JSON, or has no `time` or `station`.
2. Ignore fields you do not know.
3. Treat a `role` you do not know as `ops`, an `outcome` you do not know as `info`, and a `place` you
   do not know as no move.
4. Skip lines whose `schema` names a major version you do not read (`bot-run-log/2` for a version 1
   reader), and say how many you skipped.
5. A line with no `schema` is a version 0 line, written before this standard. A reader may work out
   `role`, `outcome` and `place` from the writer's own words if it knows that writer, or skip it.

## Changing the standard

- Within version 1, only additions: new optional fields and new values in the lists above. Rule 3
  keeps old readers working when a value is added.
- Anything else (renaming or removing a field, changing a meaning, making a field required) is
  version 2, with a new `schema` value. Readers then read both versions for a while.
- Each change is listed below with the date.

## Changes

- 2026-12-02: version 1.
- 2026-12-10: `issue#<id>` also takes a Jira-style key (`issue#ABC-123`), so a writer whose tasks live in Jira can give them a `place`.
