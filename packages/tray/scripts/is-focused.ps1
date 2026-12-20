# Prints "focused" when the window in front belongs to one of the given processes (the Claude app or terminal a task
# ran in, from get-ancestors.ps1), and "not focused" otherwise. Used before showing a desktop notification.
param(
    [Parameter(Mandatory = $true)]
    [string]$OriginPids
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

if (($OriginPids -split ",") -contains [string]$foregroundPid) {
    "focused"
}
else {
    "not focused"
}
