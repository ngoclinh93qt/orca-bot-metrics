<p align="center"><img src="docs/images/hero.jpg" alt="Bot Metrics" width="100%"></p>

# Bot Metrics

An [Orca](https://orca.dev) plugin that shows where your bots' tokens go, call by call, and what to
change to spend less. It reads local transcripts only and sends nothing anywhere.

Every model call re-reads its whole context. Most of what an agent "spends" is reading the same
things again: the start-up context, the output of every command it ran, its own earlier tool calls.
Bot Metrics splits each call's tokens over what that context held, then adds it up per bot,
station, PR and run. The pictures show a real week of the bot team that builds Puff.

## Install

```sh
orca plugin install ngoclinh93qt/orca-bot-metrics      # shows what it may do and a fingerprint
orca plugin install ngoclinh93qt/orca-bot-metrics --approve <fingerprint>
orca plugin open ngoclinh93qt.bot-metrics --panel bot-metrics
```

Needs Orca 1.4.246 or newer and bots that run Claude Code or Codex. The full guide, with the
Canvas set-up, updates and troubleshooting, is in [docs/INSTALL.md](docs/INSTALL.md).

The panel starts in English. Choose **简体中文** in the top bar to switch to Simplified Chinese, or
**English** to switch back. Bot Metrics remembers the choice locally and keeps bot names as they are.

## Made for Orca Bot Factory

Bot Metrics works with any Orca bots, but it shines next to
**[Orca Bot Factory](https://github.com/ngoclinh93qt/orca-bot-factory)**: a team of nine bots that
picks up GitHub issues, builds, reviews, tests and ships a real app. The factory writes the run log
that powers the Canvas and PR views. Bot Metrics then tells you what each station costs and what to
change. Run the factory, watch it here, apply the ideas from Optimize, and check them under
**Did it work?**

<a href="https://github.com/ngoclinh93qt/orca-bot-factory"><img src="docs/images/factory.jpg" alt="Orca Bot Factory" width="100%"></a>

## The run log standard

The Canvas and the PR views read a run log: one JSON line each time a station claims a task, opens
a PR, passes a review or merges. Its format is an open standard kept in this repo,
[spec/bot-run-log](spec/bot-run-log/README.md). Each line says what it means in shared words
(`role`, `outcome`, `place`), so any bot runner can write it and Bot Metrics never has to know your
station names. Orca Bot Factory writes it; lines written before the standard are still read.
Check a log with `node spec/bot-run-log/check.mjs <runs.jsonl>`.

## Usage

Tokens, calls, how much was re-reading, start-up context per run and runs that found no work, a
timeline of tokens and calls, and the top bots, models and runs. A run "found no work" when it ended
with `NO_REPLY` and changed nothing on the way (no edits, commits, pushes, issue or PR writes, messages
or stage changes); a run that reports and then ends with `NO_REPLY` did work. Orca's own Look around
runs are their own kind.

<img src="docs/images/usage.jpg" alt="Usage view" width="100%">

## Optimize

Saving ideas ranked by the tokens they would save, worked out from the numbers above: runs that
found no work, Look around runs, long runs, start-up context, file dumps, tool lists, compactions, thinking, GitHub
output. Each idea shows how hard it is to fix, the bots and stations that pay for it, and the steps
to take. Click a bot to see only its ideas. **Did it work?** compares tokens per run in the 3 days
before and after each change you note.

<img src="docs/images/optimize.jpg" alt="Optimize view" width="100%">

## Where tokens go

Every category (start-up context, shell output, harness lists, own earlier output, prompts, file
reads, compacted summaries, output) with what it holds: which commands (`sed`, `gh pr`, `git log`…),
which files, which lists. **Paid ×** is how many times a block was paid for after its first read.
Each savings idea shows what that part costs now and a rough saving.

<img src="docs/images/where.jpg" alt="Where tokens go" width="100%">

## Canvas

Watch the bots work. Columns are pipeline stages taken from the project's factory run log, with the
issues and PRs in each. Arrows are the moves the log actually shows (thicker = more often; orange =
sent back, red = needs a person). Each bot sits at the stage it is working in and points at its PR.
Below, every run on a swimlane; drag the cursor or press play to replay the day, or stay on Live.
The **Observed workflow** table lists every move, a starting point for designing a better pipeline.

<img src="docs/images/canvas.jpg" alt="Bot canvas" width="100%">

## Milestones

Press `m` for the delivery board, made to be read at a glance: one line on the next milestone and
whether it lands on time, totals for done, in progress, stuck and waiting on you, a roadmap of every
dated milestone against today (done so far, forecast, due), a card per milestone with its split by
stage, the tasks only you can unblock, how long stuck work has waited, and tasks finished per day.
Click a milestone for its tasks: stage, promised date, current ETA, what it is stuck on, who acts and
the tokens each has cost. It reads `<project>/.git/factory/board.json`, a small open format
kept in this repo, [spec/bot-board](spec/bot-board/README.md); Orca Bot Factory writes it with its
daily stuck report. Without the file the view says how to get it.

<img src="docs/images/milestones.jpg" alt="Milestones view" width="100%">

## Artifacts

Press `a` for everything the bots made, in one place: release builds, designs, images and clips, reviews and
other docs, pages and links. Tabs split it by kind with counts; filters pick a milestone (through the board), a bot
or a time; search finds titles, issues, PRs and bots; a bar shows the space each kind takes on this Mac. Cards are
grouped by day, with thumbnails. Click one for a preview (the image or clip, the doc rendered, the page in a
sandboxed frame) and its details, then Open, Show in Finder, Copy path or Delete. Select mode deletes many at once;
it always asks first, files go to the macOS Trash (so a mistake can be undone there) and links only leave the list.
It reads `<project>/.git/factory/artifacts/`, an open format kept in this repo,
[spec/bot-artifacts](spec/bot-artifacts/README.md); Orca Bot Factory's bots add to it with `artifact.sh add`.

<img src="docs/images/artifacts.jpg" alt="Artifacts view with a preview" width="100%">

<img src="docs/images/artifacts-select.jpg" alt="Selecting artifacts to delete" width="100%">

## Replay one run

Pick a run and play it call by call: each bar is one model call, its height the context it re-read,
coloured by what that context held. Hover a call to see what it added; dashed lines are compactions.

<img src="docs/images/replay.jpg" alt="Run replay" width="100%">

Also: **PRs** (cost per PR and per merged PR, how often it was sent back) and **Notes** (a dated line
for each change you make, shown on the timeline so you can see whether it paid off).

## How the split works

For each run, per model call: context = input + cache writes + cache reads.

- The first call's context is the **start-up context**; every call of the run pays it again.
- Context growth since the previous call is shared out over what was added in between: first the
  previous call's own output (tool calls, thinking, replies), then each new block (a tool's output,
  a prompt, a list the harness announced) by its size.
- A block stays in the context, so every later call pays for it again, until a compaction (the
  context shrinks by more than 2,000 tokens) replaces everything with a summary.
- Each call's cost is spread over the blocks in proportion, so the parts add up exactly to the
  measured total. Side tasks (subagent lines inside a transcript) and `<synthetic>` replies are skipped.

Savings are rough estimates (for example "half of the sed/cat output"), meant to rank where to look.

## Where the numbers come from

The worker (`src/worker.ts`) only reads files on this machine and sends nothing anywhere:

- Claude Code transcripts in `~/.claude/projects/*--orca-bots-*` (each model reply counted once by message id)
- Codex sessions in `~/.codex/sessions` whose working folder is `~/.orca/bots/<bot>`
- `<project>/.git/factory/runs.jsonl` of every project a station run names in its prompt (optional:
  without it the Canvas and PR views say so and everything else works)
- `<project>/.git/factory/board.json` for the Milestones view (optional, `bot-board/1`)
- `<project>/.git/factory/artifacts/` for the Artifacts view (optional, `bot-artifacts/1`). This is the one place the
  plugin writes outside its own folder, and only when you delete there: a delete line in `index.jsonl`, and the
  file moved to the Trash through Finder. Thumbnails are cached in `~/.orca/state/bot-metrics/thumbs/`.

It keeps a cache in `~/.orca/state/bot-metrics/cache.json` so a refresh re-reads only changed files.
The cache and the panel hold numbers and short keys only (a category, a tool name, a command word,
a file's base name), never prompt or reply text.

## Files

- `src/attrib.ts` splits each call's context (pure, no I/O)
- `src/collect.ts` reads Claude Code and Codex transcripts and run logs
- `src/summary.ts` builds the tables, the timeline, the savings ideas and a run's replay
- `src/runlog.ts` reads the run log standard (and older factory lines)
- `src/canvas.ts` builds the canvas: stages, tasks, moves and each bot's runs
- `src/board.ts` builds the Milestones view from `board.json` and the runs' token totals
- `src/artifacts.ts` reads the artifact store, makes thumbnails and previews, and deletes to the Trash
- `src/worker.ts` answers the panel (`metrics.get`, `canvas.get`, `board.get`, `artifacts.*`, `session.get`, `markers.*`); `src/protocol.ts` types them
- `spec/bot-run-log/` is the run log standard: the spec, the JSON Schema, examples and a checker
- `spec/bot-board/` describes `board.json`, the milestones and tasks file
- `spec/bot-artifacts/` describes the artifact store
- `panel/index.html` is the panel: one file, no network, dark and light themes following Orca

## Develop

See [docs/INSTALL.md](docs/INSTALL.md#from-source) for running from a clone.

```sh
orca plugin test .          # attribution, collector and worker tests
orca plugin validate .
orca plugin dev load .      # load this folder into Orca (asks for approval the first time)
orca plugin open local.bot-metrics --panel bot-metrics
```

## License

MIT. See [LICENSE](LICENSE).
