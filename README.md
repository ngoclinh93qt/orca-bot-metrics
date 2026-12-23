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

Needs Orca 1.4.248 or newer and bots that run Claude Code, Codex or omp. The panel follows Orca's language:
English or Simplified Chinese, and English for any other. The full guide, with the
Canvas set-up, updates and troubleshooting, is in [docs/INSTALL.md](docs/INSTALL.md).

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

**Limit hits** shows each time Claude runs stopped at a 5-hour, weekly or model limit: the tokens they spent
first, the runs that went on after the reset and what that cost, and the new runs that started in the 15 minutes
after it. Hits and resets are marked on the timeline (red and green), and Optimize says what the wake-up cost.
Claude Code only for now: its transcripts record the limit and its reset time.

**This week** shows the week's spend against a weekly token budget you set under Optimize (a total, and optionally
one per station, like `Review=150M`), with a straight-line forecast to the end of the week. Pick the day your
account's weekly limit resets as the start of the week. When the forecast is over budget, Optimize lists the
ideas that would bring it back under. The budget is kept in the plugin's own storage on this machine.
With a budget set, Bot Metrics checks the forecast every hour, also with the panel closed. When the total or a station
heads over its budget, it shows one notification for that week (none in the week's first 12 hours, when the forecast is
too rough), and the status bar shows where the week is heading.

<img src="docs/images/usage.jpg" alt="Usage view" width="100%">

## Optimize

Saving ideas ranked by the tokens they would save, worked out from the numbers above: runs that
found no work, Look around runs, long runs, long pauses, start-up context, file dumps, tool lists, compactions,
thinking, GitHub output. Each idea shows how hard it is to fix, the bots and stations that pay for it, and the steps
to take. Click a bot to see only its ideas. **Did it work?** compares tokens per run in the 3 days
before and after each change you note, and each change in the factory's changelog.

<img src="docs/images/optimize.jpg" alt="Optimize view" width="100%">

## Where tokens go

Every category (start-up context, shell output, harness lists, own earlier output, prompts, file
reads, compacted summaries, output) with what it holds: which commands (`sed`, `gh pr`, `git log`…),
which files, which lists. **Paid ×** is how many times a block was paid for after its first read.
Each savings idea shows what that part costs now and a rough saving.

**Cold resumes** sit under the table: calls that came back after a pause longer than the prompt cache lives (a long
build, a model limit, a wait on QA) and had to write the context they already had to the cache again. Those tokens are
already in the categories above; the pause changes how they are billed (a cache write costs 12 or more times a cache
read on Claude). Optimize turns them into **Start a fresh run after a long pause**, with the bots and stations that pay.

<img src="docs/images/where.jpg" alt="Where tokens go" width="100%">

## Canvas

Watch the bots work. Columns are pipeline stages taken from the project's factory run log, with the
issues and PRs in each. Arrows are the moves the log actually shows (thicker = more often; orange =
sent back, red = needs a person). Each bot sits at the stage it is working in and points at its PR.
Below, every run on a swimlane; drag the cursor or press play to replay the day, or stay on Live.
The **Observed workflow** table lists every move, a starting point for designing a better pipeline.
**Team in Bot Factory ↗** opens [Orca Bot Factory](https://github.com/ngoclinh93qt/orca-bot-factory)'s Team view
(each bot's stations, schedules and models, where you can change them); click a bot's name on its swimlane to
open it on that bot. Orca has no way for one plugin to show another's panel, so this runs
`orca plugin open <key> --panel team`, as you would in a terminal, and leaves the bot's name in
`<project>/.git/factory/team-focus.json` for Bot Factory to read once.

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
coloured by what that context held. Hover a call to see what it added; dashed lines are compactions and blue lines
are cold resumes, with how long the run had waited and how much it wrote again.

<img src="docs/images/replay.jpg" alt="Run replay" width="100%">

Also: **PRs** (cost per PR and per merged PR, how often it was sent back) and **Notes** (a dated line
for each change you make, shown on the timeline so you can see whether it paid off). A factory that keeps one
file per rule change in `factory/changelog/` gets its changes listed there too, on their day, without typing them
([spec/bot-changes](spec/bot-changes/README.md)).

## How the split works

For each run, per model call: context = input + cache writes + cache reads.

- The first call's context is the **start-up context**; every call of the run pays it again.
- Context growth since the previous call is shared out over what was added in between: first the
  previous call's own output (tool calls, thinking, replies), then each new block (a tool's output,
  a prompt, a list the harness announced) by its size.
- A block stays in the context, so every later call pays for it again, until a compaction (the
  context shrinks by more than 2,000 tokens) replaces everything with a summary.
- Each call's cost is spread over the blocks in proportion, so the parts add up exactly to the
  measured total.
- A call is a **cold resume** when it came at least 5 minutes after the previous one (the shortest cache lifetime)
  and the part of its context not read from the cache, minus what is new since that call, is at least half of the
  previous context (and 2,000 tokens or more). Writing it again is the evidence, so a run on the 1-hour cache that
  waits 10 minutes is not marked. Claude's cache reads and Codex's cached input give the cached part. Side tasks (subagent lines inside a transcript) and `<synthetic>` replies are skipped.

Savings are rough estimates (for example "half of the sed/cat output"), meant to rank where to look.

## Where the numbers come from

The worker (`src/worker.ts`) only reads files on this machine and sends nothing anywhere:

- Claude Code transcripts in `~/.claude/projects/*--orca-bots-*` (each model reply counted once by message id)
- Codex sessions in `~/.codex/sessions` whose working folder is `~/.orca/bots/<bot>`
- the same files in other homes: each running WSL distro's homes, read from Windows through `\\wsl.localhost`
  (found with `wsl.exe --list --running`, so a stopped distro is never started; `BOT_METRICS_WSL=0` turns this off),
  and the folders listed in `BOT_METRICS_EXTRA_HOMES` (`path` or `host=path`, separated like `PATH`). A bot from
  another home shows as `Bot (host)`, so the same bot folder on two hosts never mixes
- omp sessions in `~/.omp/agent/sessions/*orca-bots-<bot>` (each model reply counted once by response id; omp's
  own side calls, such as job captions, are not counted)
- `<project>/.git/factory/runs.jsonl` of every project a station run names in its prompt (optional:
  without it the Canvas and PR views say so and everything else works)
- `<project>/factory/changelog/*.md`, the first line of each, as Notes (optional, `bot-changes/1`, last 30 days)
- `<project>/.git/factory/board.json` for the Milestones view (optional, `bot-board/1`)
- `<project>/.git/factory/artifacts/` for the Artifacts view (optional, `bot-artifacts/1`). The plugin writes here only
  when you delete: a delete line in `index.jsonl`, and the
  file moved to the Trash through Finder. Thumbnails are cached in `~/.orca/state/bot-metrics/thumbs/`.
  The other write there: `team-focus.json` (one line, the bot's name), when you open a bot in Bot Factory.

It keeps a cache in `~/.orca/state/bot-metrics/cache-v<N>.json` so a refresh re-reads only changed files (the
version is in the name, so two copies of the plugin never re-read each other's cache; a new one removes older ones).
After each full scan it also writes `~/.orca/state/bot-metrics/summary.json`, the totals and the Optimize ideas of the
last 7 days as data for scripts ([spec/bot-metrics-summary](spec/bot-metrics-summary/README.md)).
The cache and the panel hold numbers and short keys only (a category, a tool name, a command word,
a file's base name), never prompt or reply text.

## Files

- `src/attrib.ts` splits each call's context (pure, no I/O)
- `src/collect.ts` reads Claude Code, Codex and omp transcripts and run logs
- `src/summary.ts` builds the tables, the timeline, the savings ideas and a run's replay
- `src/runlog.ts` reads the run log standard (and older factory lines)
- `src/canvas.ts` builds the canvas: stages, tasks, moves and each bot's runs
- `src/board.ts` builds the Milestones view from `board.json` and the runs' token totals
- `src/artifacts.ts` reads the artifact store, makes thumbnails and previews, and deletes to the Trash
- `src/budget.ts` works out this week's spend and forecast against the weekly budget
- `src/limits.ts` finds limit hits in transcripts and groups them by limit and reset
- `src/changes.ts` reads a factory's changelog as Notes
- `src/factory.ts` opens Bot Factory's Team view and leaves it the bot to show
- `src/worker.ts` answers the panel (`metrics.get`, `canvas.get`, `factory.open`, `board.get`, `artifacts.*`, `session.get`, `budget.set`, `markers.*`); `src/protocol.ts` types them
- `spec/bot-run-log/` is the run log standard: the spec, the JSON Schema, examples and a checker
- `spec/bot-board/` describes `board.json`, the milestones and tasks file
- `spec/bot-artifacts/` describes the artifact store
- `spec/bot-changes/` describes the changelog files read as Notes
- `spec/bot-metrics-summary/` describes `summary.json`, the Optimize advice for scripts
- `panel/index.html` is the panel: one file, no network, dark and light themes following Orca

## Develop

See [docs/INSTALL.md](docs/INSTALL.md#from-source) for running from a clone.

```sh
orca plugin test .          # attribution, collector and worker tests
orca plugin validate .
orca plugin dev load .      # load this folder into Orca (asks for approval the first time)
orca plugin open local.bot-metrics --panel bot-metrics
```

## Roadmap

Proposals open for discussion. Comment on the issue before starting a PR.

- [x] [Show what a long pause costs (cache re-writes after idle)](https://github.com/ngoclinh93qt/orca-bot-metrics/issues/12)
- [x] [A weekly token budget with a forecast](https://github.com/ngoclinh93qt/orca-bot-metrics/issues/13)
- [x] [Show limit hits and what wakes up at the reset](https://github.com/ngoclinh93qt/orca-bot-metrics/issues/14)
- [x] [Read the factory's changelog as Notes for Did it work?](https://github.com/ngoclinh93qt/orca-bot-metrics/issues/15)

Closed as out of scope: [counting local Claude Code threads that are not Orca bots](https://github.com/ngoclinh93qt/orca-bot-metrics/issues/16).
Bot Metrics measures Orca bots; widening it to every Claude Code session would make it a different tool.

## License

MIT. See [LICENSE](LICENSE).
