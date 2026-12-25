// What Claude is told about the tools. Desktop chat drops server instructions, so the tool description repeats
// the rules that matter there. Both stay short: the description is sent with every message

const ASKING_PARAGRAPH: string = "When the user asks about their usage, limits, reset times, or when they'll run "
    + "out, call mcu_get_usage with isUserAsking true and answer from it, including each limit's runsOut estimate "
    + "when there is one, and usedBy when they ask which Claude app used it (\"Roughly\" marks an estimate). "
    + "Call mcu_get_usage_patterns only when they ask about their usage habits. A limit with isWrappingUp is used "
    + "up while Claude Code finishes a response; call it \"100% (wrapping up)\".";

// Claude Code may gain its own way to read usage; one source keeps Claude from reading it twice
const SOURCE_PARAGRAPH: string = "If you also have a built-in tool that reads plan usage, use mcu_get_usage "
    + "instead, and don't call both.";

const AUTO_CHECK_INSTRUCTIONS: string[] = [
    "My Claude Usage tracks the user's Claude plan limits.",
    "In Claude Desktop chat, call mcu_get_usage with isUserAsking false after every response. If shouldShowLine "
        + "is true, end your response with the usage line from exampleLine in your own words, keeping its order "
        + "and numbers: the Quick Note sentence first if there is one, then \"Heads up!\" if flagged, what the "
        + "task used, each limit, the Fable sentence, the reset, and when a limit will run out. Vary the wording "
        + "each time, including the Quick Note opener, but keep \"Heads up!\" exactly as it is. If shouldShowLine "
        + "is false, say nothing about usage.",
    "If isStale is true, give the stats first, then a sentence starting \"Note that\" saying the numbers may be "
        + "higher now, since My Claude Usage last checked them at lastCheck.",
    ASKING_PARAGRAPH,
    SOURCE_PARAGRAPH,
    "In Claude Code (the terminal or the Desktop app's Code tab), don't call mcu_get_usage after every response; "
        + "My Claude Usage shows its own line there.",
    "Never guess or estimate usage numbers yourself, and never bring up usage outside these rules."
];

// The user turned automatic checks off, so Claude checks only when asked
const ON_REQUEST_INSTRUCTIONS: string[] = [
    "My Claude Usage tracks the user's Claude plan limits. The user turned off automatic usage checks, so don't "
        + "call mcu_get_usage after every response.",
    ASKING_PARAGRAPH,
    SOURCE_PARAGRAPH,
    "Never guess or estimate usage numbers yourself, and never bring up usage unless the user asks."
];

const AUTO_CHECK_DESCRIPTION: string = "Claude plan usage from My Claude Usage (unofficial). In Claude Desktop "
    + "chat, call after every response with isUserAsking false: if shouldShowLine is true, end your reply with "
    + "exampleLine in your own words, same order and numbers, \"Heads up!\" unchanged; otherwise say nothing about "
    + "usage. Call with isUserAsking true when the user asks about usage, limits, resets, or when they'll run out. "
    + "Not after every response in Claude Code. Never guess numbers.";

const ON_REQUEST_DESCRIPTION: string = "Claude plan usage from My Claude Usage (unofficial). Call with isUserAsking "
    + "true only when the user asks about usage, limits, resets, or when they'll run out; not after every response. "
    + "Never guess numbers.";

export const PATTERNS_DESCRIPTION: string = "The user's Claude usage habits from My Claude Usage: busiest hours, "
    + "use by weekday, and past peaks. Call only when the user asks about their habits.";

export function getInstructions(isAutoCheck: boolean): string {
    let paragraphs: string[] = ON_REQUEST_INSTRUCTIONS;

    if (isAutoCheck) {
        paragraphs = AUTO_CHECK_INSTRUCTIONS;
    }

    return paragraphs.join("\n\n");
}

export function getUsageDescription(isAutoCheck: boolean): string {
    let description: string = ON_REQUEST_DESCRIPTION;

    if (isAutoCheck) {
        description = AUTO_CHECK_DESCRIPTION;
    }

    return description;
}

// Desktop chat connects as "claude-ai" (seen in step 1). Claude Code's Code tab sends neither the "claude-code"
// name nor CLAUDECODE=1, so only Desktop chat takes the line and every other client gets numbers only
export function getIsDesktopChat(clientName: string | null): boolean {
    return clientName == "claude-ai" && process.env.CLAUDECODE != "1";
}
