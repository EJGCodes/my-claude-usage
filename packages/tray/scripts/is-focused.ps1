# Prints "focused" when the window in front belongs to the given process or one of its ancestors (the Claude app
# or terminal a task ran in), and "not focused" otherwise. Used before showing a desktop notification.
param(
    [Parameter(Mandatory = $true)]
    [int]$OriginPid
)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class ForegroundWindow {
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
}
"@

$foregroundPid = [uint32]0
$null = [ForegroundWindow]::GetWindowThreadProcessId([ForegroundWindow]::GetForegroundWindow(), [ref]$foregroundPid)

# Walk up from the task's process; a dozen steps covers terminals, editors, and the Claude app
$chain = @()
$current = $OriginPid

for ($i = 0; $i -lt 12 -and $current -gt 0; $i++) {
    $chain += $current
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $current" -ErrorAction SilentlyContinue

    if ($null -eq $process) {
        $current = 0
    }
    else {
        $current = [int]$process.ParentProcessId
    }
}

if ($chain -contains [int]$foregroundPid) {
    "focused"
}
else {
    "not focused"
}
