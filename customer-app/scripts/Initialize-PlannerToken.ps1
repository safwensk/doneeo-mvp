if (!$env:DONEEO_PLANNER_INTERNAL_TOKEN) {
    # Both Windows services share one private file in this checkout.
    $tokenDirectory = Join-Path (Split-Path $PSScriptRoot -Parent) '.local-run'
    New-Item -ItemType Directory -Path $tokenDirectory -Force | Out-Null
    $tokenPath = Join-Path $tokenDirectory 'planner-internal-token'
    if (!(Test-Path -LiteralPath $tokenPath -PathType Leaf)) {
        $bytes = New-Object byte[] 32
        $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
        try { $random.GetBytes($bytes) } finally { $random.Dispose() }
        $candidate = [Convert]::ToBase64String($bytes)
        $temporaryToken = Join-Path $tokenDirectory ('planner-internal-token-' + [Guid]::NewGuid().ToString('N'))
        try {
            [System.IO.File]::WriteAllText($temporaryToken, $candidate, [System.Text.Encoding]::ASCII)
            try { [System.IO.File]::Move($temporaryToken, $tokenPath) } catch [System.IO.IOException] {
                if (!(Test-Path -LiteralPath $tokenPath -PathType Leaf)) { throw }
            }
        } finally {
            if (Test-Path -LiteralPath $temporaryToken -PathType Leaf) { Remove-Item -LiteralPath $temporaryToken }
        }
    }
    $env:DONEEO_PLANNER_INTERNAL_TOKEN = (Get-Content -LiteralPath $tokenPath -Raw).Trim()
}
