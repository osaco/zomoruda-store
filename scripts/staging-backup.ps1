param(
  [Parameter(Mandatory)] [string]$StateDir,
  [Parameter(Mandatory)] [string]$PgDump,
  [Parameter(Mandatory)] [string]$Age,
  [Parameter(Mandatory)] [string]$Recipient
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$project = 'wsitovsqtjfrsssoqaah'
$state = (Resolve-Path -LiteralPath $StateDir).Path
$stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ', [Globalization.CultureInfo]::InvariantCulture)
$work = Join-Path $state ('backup-' + $stamp)
$archives = Join-Path $state 'archives'

function Read-ProtectedValue([string]$Name) {
  $secure = ConvertTo-SecureString (Get-Content -LiteralPath (Join-Path $state $Name) -Raw).Trim()
  ([pscredential]::new('backup', $secure)).GetNetworkCredential().Password
}

New-Item -ItemType Directory -Path $work | Out-Null
try {
  $env:PGHOST = 'aws-1-eu-central-1.pooler.supabase.com'
  $env:PGPORT = '5432'
  $env:PGDATABASE = 'postgres'
  $env:PGUSER = "zomoruda_staging_backup.$project"
  $env:PGPASSWORD = Read-ProtectedValue 'backup-pg.dpapi'
  $env:PGSSLMODE = 'verify-full'
  $env:PGSSLROOTCERT = Join-Path $state 'supabase-ca.crt'
  $env:PGCONNECT_TIMEOUT = '15'
  $databaseArchive = Join-Path $work 'database.dump.age'
  & $PgDump --format=custom --schema=public --schema=private | & $Age --recipient $Recipient --output $databaseArchive
  $env:PGPASSWORD = ''

  $storage = "https://$project.supabase.co/storage/v1/object"
  $key = Read-ProtectedValue 'supabase-service.dpapi'
  $headers = @{ apikey = $key; Authorization = "Bearer $key" }
  $mediaDir = Join-Path $work 'media'
  $objects = 0
  $bytes = 0L
  foreach ($bucket in @('products', 'uploads')) {
    New-Item -ItemType Directory -Path (Join-Path $mediaDir $bucket) -Force | Out-Null
    $folders = [System.Collections.Generic.Queue[string]]::new()
    $folders.Enqueue('')
    while ($folders.Count -gt 0) {
      $prefix = $folders.Dequeue()
      $offset = 0
      do {
        $listResponse = Invoke-RestMethod "$storage/list/$bucket" -Method Post -Headers $headers -ContentType 'application/json' -TimeoutSec 25 -Body (@{
          prefix = $prefix; limit = 100; offset = $offset; sortBy = @{ column = 'name'; order = 'asc' }
        } | ConvertTo-Json -Compress)
        $list = @($listResponse)
        foreach ($entry in $list) {
          if (-not $entry.name -or $entry.name -match '[\\/:*?"<>|]' -or $entry.name -in @('.', '..') -or $entry.name -match '[. ]$') { throw 'Unsupported Storage backup path' }
          $objectName = "$prefix$($entry.name)"
          if (-not $entry.id) { $folders.Enqueue("$objectName/"); continue }
          $target = Join-Path (Join-Path $mediaDir $bucket) $objectName
          New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
          $objectPath = ($objectName.Split('/') | ForEach-Object { [Uri]::EscapeDataString($_) }) -join '/'
          Invoke-WebRequest "$storage/authenticated/$bucket/$objectPath" -Headers $headers -OutFile $target -TimeoutSec 40
          $objects++
          $bytes += (Get-Item -LiteralPath $target).Length
        }
        $offset += $list.Count
      } while ($list.Count -eq 100)
    }
  }
  $mediaArchive = Join-Path $work 'media.tar.age'
  & tar.exe -C $mediaDir -cf - products uploads | & $Age --recipient $Recipient --output $mediaArchive
  if ((Get-Item -LiteralPath $databaseArchive).Length -eq 0 -or (Get-Item -LiteralPath $mediaArchive).Length -eq 0) { throw 'Encrypted archive is empty' }

  New-Item -ItemType Directory -Path $archives -Force | Out-Null
  $complete = Join-Path $work 'complete'
  New-Item -ItemType Directory -Path $complete | Out-Null
  Move-Item -LiteralPath $databaseArchive, $mediaArchive -Destination $complete
  $record = @{ createdUtc = $stamp; mediaObjects = $objects; mediaBytes = $bytes; databaseBytes = (Get-Item -LiteralPath (Join-Path $complete 'database.dump.age')).Length }
  $record | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $complete 'manifest.json')
  Move-Item -LiteralPath $complete -Destination (Join-Path $archives $stamp)
  $record | ConvertTo-Json -Compress
} finally {
  $env:PGPASSWORD = ''
  $resolved = (Resolve-Path -LiteralPath $work).Path
  if ([IO.Path]::GetDirectoryName($resolved) -eq $state -and [IO.Path]::GetFileName($resolved) -eq "backup-$stamp") {
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
