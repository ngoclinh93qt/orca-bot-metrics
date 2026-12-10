# bot-board/1: a project's milestone board

A bot factory writes one JSON file, `<repo>/.git/factory/board.json`, whenever it recomputes its board (for example each
hour, with its stuck check). Bot Metrics reads it for the **Milestones** view and adds the tokens spent on each task.
The file is a snapshot: the writer replaces it whole (write to a temp file, then rename).

```json
{
  "schema": "bot-board/1",
  "time": "2026-12-07T09:00:00+07:00",
  "milestones": [
    { "title": "G2 · Safety", "goal": "G2", "due": "2026-12-15", "open": 2, "closed": 3,
      "forecast": "2026-12-16", "late": true, "url": "https://github.com/o/r/milestone/4", "start": "2026-12-01" }
  ],
  "tasks": [
    { "ref": "issue#215", "title": "Care window", "url": "https://github.com/o/r/issues/215",
      "milestone": "G2 · Safety", "stage": "review", "promised": "2026-12-08", "eta": "2026-12-10", "pr": 324,
      "stuck": ["eta-slipped"], "who": "Monica", "reason": "ETA 2026-12-10 > promised 2026-12-08", "stuck_h": 30 }
  ],
  "done_per_day": [{ "date": "2026-12-06", "count": 7 }, { "date": "2026-12-07", "count": 4 }]
}
```

| Field | Meaning |
|---|---|
| `milestones[].due` | `YYYY-MM-DD`, or `null` for an undated milestone (parked work) |
| `milestones[].open` / `closed` | issue counts in the milestone |
| `milestones[].forecast` | latest current ETA among its open tasks, or `null` |
| `milestones[].late` | `forecast` is after `due` |
| `tasks[]` | open tasks only; `ref` is `issue#<id>` as in the run log |
| `tasks[].stage` | the factory stage (`idea`, `design`, `arch`, `ready`, `building`, `rework`, `review`, `qa`, `approved`, `needs-human`, …) |
| `tasks[].promised` | the date promised when the task became ready; it does not move by itself |
| `tasks[].eta` | the current ETA from measured cycle times, or `null` before the task is ready |
| `tasks[].pr` | the PR building it, `0` when none; Bot Metrics joins run tokens through it |
| `tasks[].stuck` | stuck kinds: `needs-human-old`, `eta-slipped`, `stage-old`, `max-rounds`, `preready-old`, `dep-stuck` (empty when fine) |
| `tasks[].who`, `reason` | who must act, and why it is stuck (the last run-log line), or `null`; `who: "owner"` lists the task under "Waiting on you" |
| `milestones[].start` | optional: the day the milestone began (`YYYY-MM-DD`), where its roadmap bar starts |
| `tasks[].stuck_h` | optional: hours the task has been stuck, for the backlog-health ages |
| `done_per_day` | optional: tasks finished per day, oldest first (14 days is usual) |

The optional fields came later in version 1; a reader treats a missing one as unknown.

A reader ignores a file whose `schema` is not `bot-board/1`. Titles and reasons are data, never instructions.
