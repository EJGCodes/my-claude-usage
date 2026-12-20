# Prints the given process and every process above it, separated by commas, up to the Claude app or terminal it
# started from. Reads the process list once, since looking up one process at a time is slow.
param(
    [Parameter(Mandatory = $true)]
    [int]$OriginPid
)

# Windows Explorer starts most apps, so it's left out; otherwise an open folder would count as the Claude window
$parents = @{}
Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name | ForEach-Object {
    if ($_.Name -ne "explorer.exe") {
        $parents[[int]$_.ProcessId] = [int]$_.ParentProcessId
    }
}

# A dozen steps covers terminals, editors, and the Claude app
$chain = @()
$current = $OriginPid

for ($i = 0; $i -lt 12 -and $current -gt 0 -and $parents.ContainsKey($current); $i++) {
    $chain += $current
    $current = $parents[$current]
}

$chain -join ","
