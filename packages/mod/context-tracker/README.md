# Context Tracker

Shows what fills Claude's context window above the prompt in Claude Code: a bar split by category in the Claude app's
colors, the share used, and each category's name. It works in the terminal and the Claude desktop app's Code tab, and
VS Code shows the percentage alone. It's unofficial and not affiliated with Anthropic.

## What it needs

Nothing else. The breakdown is the one /context shows, worked out on your computer, so the mod sends nothing anywhere
and uses none of your plan's limits. With the My Claude Usage app, setup can install it for you and the app's settings
window gets a switch for it.

## Installing it on its own

At the prompt of a Claude Code terminal session:

```
/plugin install context-tracker --marketplace EJGCodes/my-claude-usage
```

Or from a shell:

```
claude plugin install context-tracker --marketplace EJGCodes/my-claude-usage
```

In the Claude desktop app, click + next to the prompt box, then Plugins, Add marketplace with
`EJGCodes/my-claude-usage`, then Add plugin.

## Using it

Type `/context-panel` to turn the panel on or off, or `/context-panel on` and `/context-panel off`.
