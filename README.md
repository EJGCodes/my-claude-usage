# My Claude Usage

My Claude Usage tracks your Claude plan limits (the 5-hour, weekly, and Fable limits) and shows them wherever you
use Claude. It's an unofficial project and isn't affiliated with Anthropic.

## Where It Shows Your Limits

* **The tray app** (Windows now, Mac planned): a menu with your usage at a glance, a usage panel with a bar for each
  limit, alerts before you run out, and "Copy usage" for pasting your numbers into any Claude chat.
* **Claude Code**: a status line, and a short usage line after replies when a limit moves.
* **Claude Code panels**: two mods, Plan Limits Tracker and Context Tracker, that sit above the prompt in the
  terminal, the Claude desktop app's Code tab, and VS Code.
* **Claude Desktop chat**: Claude can read your usage through the app's MCP server.
* **Touch Bar** (planned, Macs with a Touch Bar).

The Claude desktop app now shows plan usage only at the bottom of the Code tab's sidebar, and hides it when the
sidebar is closed. The status line, the panels, the tray, and the Touch Bar keep your limits in view all the time.

## Installing the Panels on Their Own

Each panel is a Claude Code plugin you can install from this repository, without the tray app. Context Tracker works
on its own; Plan Limits Tracker needs the tray app running, since that's where its numbers come from.

```text
/plugin install plan-limits-tracker --marketplace EJGCodes/my-claude-usage
/plugin install context-tracker --marketplace EJGCodes/my-claude-usage
```

## License

MIT. See [LICENSE](LICENSE).
