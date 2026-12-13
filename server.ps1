# TPSO construction material price viewer - local web server + proxy (Windows PowerShell, no install needed)
#   /                 -> index.html  (material prices)
#   /labor.html       -> labor.html  (labor rates, circular W.480)
#   GET  /api/master  -> GET  https://index-api.tpso.go.th/OpenApi/CmiPrice/Month/MasterData
#   POST /api/prices  -> POST https://index-api.tpso.go.th/OpenApi/CmiPrice/Month  {year, month, type}
#   GET  /api/w480.pdf        -> the official W.480 labor-rate PDF (moc.go.th)
#   GET  /vendor/pdfjs/<path> -> PDF reader library (pdfjs-dist 5.2.133 from cdn.jsdelivr.net)
param([int]$Port = 8000, [switch]$NoBrowser)

$ErrorActionPreference = 'Stop'
$Upstream = 'https://index-api.tpso.go.th/OpenApi/CmiPrice'
$W480Url  = 'https://www.moc.go.th/file/get/1.20260629d28b26cd8fba8f03f81b7fe921e2c9ce092923.pdf'
$PdfJsBase = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.2.133/'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Pages = @{ '/' = 'index.html'; '/index.html' = 'index.html'; '/labor.html' = 'labor.html' }
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$script:Cache = @{}

function ErrJson([string]$msg) {
    $json = '{"error":' + (ConvertTo-Json -InputObject $msg -Compress) + '}'
    return ,([Text.Encoding]::UTF8.GetBytes($json))
}

function Invoke-Remote([string]$method, [string]$url, [string]$bodyJson) {
    try {
        $req = [Net.HttpWebRequest]::Create($url)
        $req.Method = $method
        $req.Accept = '*/*'
        $req.UserAgent = 'Mozilla/5.0 (TPSO material price viewer)'
        $req.Timeout = 90000
        if ($bodyJson) {
            $bytes = [Text.Encoding]::UTF8.GetBytes($bodyJson)
            $req.ContentType = 'application/json'
            $req.ContentLength = $bytes.Length
            $s = $req.GetRequestStream(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
        }
        try {
            $resp = $req.GetResponse()
        } catch {
            $we = $_.Exception
            while ($we -and -not ($we -is [Net.WebException])) { $we = $we.InnerException }
            if ($we -and $we.Response) { $resp = $we.Response } else { throw }
        }
        $ms = New-Object IO.MemoryStream
        $rs = $resp.GetResponseStream(); $rs.CopyTo($ms); $rs.Close()
        $code = [int]$resp.StatusCode
        $resp.Close()
        return [pscustomobject]@{ Code = $code; Body = $ms.ToArray() }
    } catch {
        $e = $_.Exception
        while ($e.InnerException) { $e = $e.InnerException }
        return [pscustomobject]@{ Code = 502; Body = (ErrJson "Could not reach $(([Uri]$url).Host): $($e.Message)") }
    }
}

# GET with an in-memory cache (minutes)
function Get-Cached([string]$url, [int]$minutes) {
    $c = $script:Cache[$url]
    if ($c -and ((Get-Date) - $c.At).TotalMinutes -lt $minutes) { return $c.R }
    $r = Invoke-Remote 'GET' $url $null
    if ($r.Code -eq 200) { $script:Cache[$url] = @{ At = Get-Date; R = $r } }
    return $r
}

function Send-Response($res, [int]$code, [byte[]]$body, [string]$ctype = 'application/json; charset=utf-8', [string]$cache = 'no-store') {
    $res.StatusCode = $code
    $res.ContentType = $ctype
    $res.Headers.Add('Access-Control-Allow-Origin', '*')
    $res.Headers.Add('Access-Control-Allow-Headers', 'Content-Type')
    $res.Headers.Add('Cache-Control', $cache)
    if ($null -eq $body) { $body = [byte[]]@() }
    $res.ContentLength64 = $body.Length
    if ($body.Length -gt 0) { $res.OutputStream.Write($body, 0, $body.Length) }
    $res.OutputStream.Close()
}

function Handle($ctx) {
    $req = $ctx.Request; $res = $ctx.Response
    $path = $req.Url.AbsolutePath
    $method = $req.HttpMethod
    Write-Host ("[{0}] {1} {2}" -f (Get-Date -Format 'HH:mm:ss'), $method, $path)

    if ($method -eq 'OPTIONS') { return Send-Response $res 204 $null }

    if ($method -eq 'GET' -and $Pages.ContainsKey($path)) {
        $file = Join-Path $Here $Pages[$path]
        if (Test-Path $file) { return Send-Response $res 200 ([IO.File]::ReadAllBytes($file)) 'text/html; charset=utf-8' }
        return Send-Response $res 404 (ErrJson "$($Pages[$path]) not found next to server.ps1")
    }

    if ($method -eq 'GET' -and $path -eq '/api/master') {
        $r = Get-Cached "$Upstream/Month/MasterData" 60
        return Send-Response $res $r.Code $r.Body
    }

    if ($method -eq 'GET' -and $path -eq '/api/w480.pdf') {
        $r = Get-Cached $W480Url 1440
        if ($r.Code -eq 200) { return Send-Response $res 200 $r.Body 'application/pdf' }
        return Send-Response $res $r.Code $r.Body
    }

    if ($method -eq 'GET' -and $path -match '^/vendor/pdfjs/((build|cmaps|standard_fonts)/[A-Za-z0-9._-]+)$') {
        $sub = $Matches[1]
        $r = Get-Cached ($PdfJsBase + $sub) 10080
        if ($r.Code -ne 200) { return Send-Response $res $r.Code $r.Body }
        $type = 'application/octet-stream'
        if ($sub -like '*.mjs' -or $sub -like '*.js') { $type = 'text/javascript; charset=utf-8' }
        return Send-Response $res 200 $r.Body $type 'max-age=86400'
    }

    if ($method -eq 'POST' -and $path -eq '/api/prices') {
        $sr = New-Object IO.StreamReader($req.InputStream, [Text.Encoding]::UTF8)
        $raw = $sr.ReadToEnd(); $sr.Close()
        try { $o = $raw | ConvertFrom-Json } catch { $o = $null }
        if (-not $o -or -not $o.year -or -not $o.month -or -not $o.type) {
            return Send-Response $res 400 (ErrJson 'Send JSON: {year, month, type}')
        }
        $year = [int]$o.year; $month = [int]$o.month
        if ($year -lt 2400) { $year += 543 }   # Gregorian -> Buddhist Era
        if ($month -lt 1 -or $month -gt 12) { return Send-Response $res 400 (ErrJson 'month must be 1-12') }
        $t = "$($o.type)"
        if ($t -match '^\d+$') { $typeJson = [string][int]$t } else { $typeJson = ConvertTo-Json -InputObject $t -Compress }
        $body = '{"year":' + $year + ',"month":' + $month + ',"type":' + $typeJson + '}'
        $r = Invoke-Remote 'POST' "$Upstream/Month" $body
        return Send-Response $res $r.Code $r.Body
    }

    Send-Response $res 404 (ErrJson 'Not found')
}

# Use the requested port; if it is busy (e.g. an older copy is still running), try the next ones.
$listener = $null
foreach ($p in $Port..($Port + 10)) {
    $l = New-Object Net.HttpListener
    $l.Prefixes.Add("http://localhost:$p/")
    try { $l.Start(); $listener = $l; $Port = $p; break }
    catch { $l.Close(); Write-Host "Port $p is busy (another copy may still be running), trying the next one..." -ForegroundColor Yellow }
}
if (-not $listener) {
    Write-Host "Could not find a free port. Close other copies of this app and try again." -ForegroundColor Red
    exit 1
}

$url = "http://localhost:$Port/"
Write-Host "TPSO material price viewer is running at $url" -ForegroundColor Green
Write-Host "  Material prices: $url"
Write-Host "  Labor rates W.480: ${url}labor.html"
Write-Host "Keep this window open while you use the app. Close it (or press Ctrl+C) to stop."
if (-not $NoBrowser) { Start-Process $url }

try {
    while ($listener.IsListening) {
        $task = $listener.GetContextAsync()
        while (-not $task.AsyncWaitHandle.WaitOne(500)) { }
        $ctx = $task.GetAwaiter().GetResult()
        try { Handle $ctx } catch {
            Write-Host "Error: $($_.Exception.Message)" -ForegroundColor Red
            try { Send-Response $ctx.Response 500 (ErrJson $_.Exception.Message) } catch { }
        }
    }
} finally {
    $listener.Stop()
}
