$ErrorActionPreference = 'Stop'

$response = Invoke-WebRequest -Uri 'http://localhost:3001/api/health' -Method Get -UseBasicParsing
$body = $response.Content | ConvertFrom-Json

if ($response.StatusCode -ne 200) {
    throw "Expected HTTP 200, received $($response.StatusCode)."
}

if ($body.status -ne 'healthy') {
    throw "Expected health status 'healthy', received '$($body.status)'."
}

Write-Output "HTTP $($response.StatusCode)"
$body | ConvertTo-Json -Compress