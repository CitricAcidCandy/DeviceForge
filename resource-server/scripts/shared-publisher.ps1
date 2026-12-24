#requires -Version 7.2
# Run under the dedicated market account, never a plugin host account.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Initialize','Start','Publish')][string]$Mode,
    [Parameter(Mandatory)][string]$SecretFile,
    [string]$ServerExe,
    [string]$DataDir,
    [string]$Bind = '127.0.0.1:7040',
    [ValidateRange(1,65535)][int]$Port = 7040,
    [ValidatePattern('^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$')][string]$Id,
    [string]$JsonFile
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'Windows DPAPI is required.' }
if (![IO.Path]::IsPathFullyQualified($SecretFile)) { throw 'Specify an absolute secret file path.' }
$protector = [Security.Cryptography.ProtectedData]
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
if ($Mode -eq 'Initialize') {
    # Parent directory must already be private. Never replace a working credential.
    $random = [Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
    try {
        $cipher = $protector::Protect($random, $null, $scope)
        $file = [IO.File]::Open($SecretFile, 'CreateNew', 'Write', 'None')
        try { $file.Write($cipher, 0, $cipher.Length) } finally { $file.Dispose() }
    } finally { [Array]::Clear($random, 0, $random.Length) }
    return
}
if ($Mode -eq 'Start') {
    if (!$ServerExe -or !$DataDir -or ![IO.Path]::IsPathFullyQualified($DataDir) -or
        ![IO.Directory]::Exists($DataDir)) { throw 'Existing absolute data directory and executable required.' }
    $exe = (Get-Item -LiteralPath $ServerExe).FullName
    $start = [Diagnostics.ProcessStartInfo]::new($exe)
    $start.UseShellExecute = $false
    $start.WorkingDirectory = (Get-Location).Path
    foreach ($arg in '--bind',$Bind,'--data-dir',$DataDir) { $start.ArgumentList.Add($arg) }
    [void]$start.Environment.Remove('DEVICEFORGE_SHARED_CONFIG_ADMIN_TOKEN')
} else {
    if (!$Id -or !$JsonFile) { throw 'Specify Id and JsonFile.' }
    $bytes = [IO.File]::ReadAllBytes((Get-Item -LiteralPath $JsonFile).FullName)
    if ($bytes.Length -gt 2MB) { throw 'Request exceeds 2 MiB.' }
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $false
    $handler.UseProxy = $false
    $http = [Net.Http.HttpClient]::new($handler)
    $body = [Net.Http.ByteArrayContent]::new($bytes)
    $body.Headers.ContentType = [Net.Http.Headers.MediaTypeHeaderValue]::new('application/json')
}
$raw = $protector::Unprotect([IO.File]::ReadAllBytes($SecretFile), $null, $scope)
try {
    if ($raw.Length -ne 32) { throw 'Invalid credential.' }
    if ($Mode -eq 'Start') {
        $key = 'DEVICEFORGE_SHARED_CONFIG_PUBLISH_TOKEN'
        $start.Environment[$key] = [Convert]::ToHexString($raw)
        try { $process = [Diagnostics.Process]::Start($start) }
        finally { [void]$start.Environment.Remove($key) }
    } else {
        try {
            $http.DefaultRequestHeaders.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', [Convert]::ToHexString($raw))
            $url = "http://127.0.0.1:$Port/api/v1/shared-configs/$Id"
            $reply = $http.PostAsync($url, $body).GetAwaiter().GetResult()
            if ([int]$reply.StatusCode -ne 201) { throw "Publish rejected: HTTP $([int]$reply.StatusCode)" }
            $entry = $reply.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
            [pscustomobject]@{ id=$entry.id; version=$entry.version; revision=$entry.details.revision; resource_id=$entry.resource_id }
        } finally {
            if ($reply) { $reply.Dispose() }
            $body.Dispose()
            $http.Dispose()
        }
    }
} finally { [Array]::Clear($raw, 0, $raw.Length) }
if ($Mode -eq 'Start') {
    try { $process.WaitForExit(); exit $process.ExitCode }
    finally { $process.Dispose() }
}
