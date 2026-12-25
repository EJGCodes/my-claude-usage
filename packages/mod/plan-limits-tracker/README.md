# Plan Limits Tracker

Shows your Claude plan limits above the prompt in Claude Code: the 5-hour limit, the weekly limit, and Fable where
your plan has it, each with a bar and its percentage. It works in the terminal and the Claude desktop app's Code tab,
and VS Code shows the numbers in a row. It's unofficial and not affiliated with Anthropic.

## What it needs

The My Claude Usage app, which checks your usage and decides what to show; this mod draws it. The app installs the
mod during setup, so with the app you don't need the steps below. Without the app running, the row stays empty. The
mod reads one file from the app's data folder, sends nothing anywhere, and uses none of your limits.

## Installing it on its own

At the prompt of a Claude Code terminal session:

```
/plugin install plan-limits-tracker --marketplace EJGCodes/my-claude-usage
```

Or from a shell:

```
claude plugin install plan-limits-tracker --marketplace EJGCodes/my-claude-usage
```

In the Claude desktop app, click + next to the prompt box, then Plugins, Add marketplace with
`EJGCodes/my-claude-usage`, then Add plugin.

## Using it

Type `/limits-panel` to turn the panel on or off, or `/limits-panel on` and `/limits-panel off`. The app's settings
window has the same switch, plus the full style with reset times and your pace.
