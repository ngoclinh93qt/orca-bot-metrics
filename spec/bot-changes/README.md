# bot-changes/1: what changed in a bot factory, and how to measure it

A bot factory keeps one small Markdown file per rule change in `<repo>/factory/changelog/`, named
`<YYYY-MM-DD>-<issue or slug>.md` (file name order is time order). Bot Metrics reads them as **Notes**: each
change shows on its day in the Usage timeline and in **Did it work?**, beside the notes typed by hand.

The first non-empty line of the file is the entry; anything after it is ignored. Fields are separated by ` · `
(a middle dot with a space on each side); a leading `- ` is allowed.

```
2026-12-17 · owner (#3: limits reset and work wakes up on its own) · nothing stopped next week's quota · optional weekly token budget: FACTORY_BUDGET in config.sh · measured by skip-budget lines · result after 5 runs: none yet
```

| Field | Meaning |
|---|---|
| 1. date | `YYYY-MM-DD`, the day the change took effect. When missing, the date at the start of the file name. |
| 2. source | who asked for it and why, with the issue numbers (`#123`) it closes |
| 3. why | what went wrong, with numbers where there are some |
| 4. what changed | the change itself. Bot Metrics shows its first 120 characters. |
| 5. how it is measured | what should move, and by how much |
| 6. result | optional: what the measure showed, once known |

Lines without a "why" field are read too: with four fields (`date · source · what changed · measure`, the older
form), or when the fourth field starts with `tested`, `measure`, `measured` or `result`, the third field is the change.

Bot Metrics keeps only the day, the issue numbers (or the file's slug when there are none) and that short excerpt;
it reads the changes of the last 30 days. The folder is the one [Orca Bot Factory](https://github.com/ngoclinh93qt/orca-bot-factory)
already writes; any other factory can write the same files.
