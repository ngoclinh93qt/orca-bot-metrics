// The panel <-> worker contract, declared once: panel/app.js and src/worker.ts both follow it.
import type { ArtifactsView, Preview } from './artifacts'
import type { BoardView } from './board'
import type { BudgetSettings } from './budget'
import type { CanvasData } from './canvas'
import type { Filter, SessionDetail, Summary } from './summary'

declare module 'orca' {
  interface PluginRequests {
    /** Numbers for the last `days` days (and the same span before it, for comparison). `refresh` forces a rescan. */
    'metrics.get': { input: { days: number; refresh?: boolean; filter?: Filter; locale?: string }; output: Summary }
    /** One run in full: tokens by category and key, and each model call for the replay. */
    'session.get': { input: { id: string }; output: SessionDetail | null }
    /** Adds a dated note ("what changed that day"), shown beside the daily numbers. */
    /** The bot canvas for one project: tasks with their history, bots with their runs, the observed workflow. */
    'canvas.get': { input: { hours: number; project?: string; refresh?: boolean }; output: CanvasData }
    /** Shows Bot Factory's Team view (on `bot` when given) with `orca plugin open`; `focused` when the bot was passed on. */
    'factory.open': { input: { project?: string; bot?: string; locale?: string }; output: { opened: boolean; detail: string; focused: boolean } }
    /** Milestones and tasks of one project from its factory's board file, with the tokens spent on each task. */
    'board.get': { input: { project?: string; refresh?: boolean }; output: BoardView }
    /** What the project's bots made (bot-artifacts/1), with milestones from the board and small thumbnails. */
    'artifacts.get': { input: { project?: string; refresh?: boolean }; output: ArtifactsView }
    /** Small pictures for up to 24 image artifacts: id → data URL, or null when there is none. */
    'artifacts.thumbs': { input: { project?: string; ids: string[] }; output: Record<string, string | null> }
    /** One artifact's preview: the image or video, or a doc's or page's text. */
    'artifacts.preview': { input: { project?: string; id: string }; output: Preview }
    /** Deletes artifacts after the owner confirmed: files to the macOS Trash, links out of the index. */
    'artifacts.delete': { input: { project?: string; ids: string[]; locale?: string }; output: { deleted: number; bytes: number; failed: string[] } }
    'artifacts.reveal': { input: { project?: string; id: string; locale?: string }; output: { ok: true } }
    'artifacts.open': { input: { project?: string; id: string }; output: { ok: boolean } }
    /** Sets the weekly token budget (total 0 and no stations: off). Answers the cleaned settings. */
    'budget.set': { input: BudgetSettings; output: BudgetSettings }
    'markers.add': { input: { label: string; day?: string }; output: { ok: true } }
    'markers.remove': { input: { day: string; label: string }; output: { ok: true } }
  }
}
