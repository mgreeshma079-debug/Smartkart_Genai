$ErrorActionPreference = "Stop"

foreach ($command in @("ssh", "scp")) {
  if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
    throw "Windows OpenSSH Client is required; '$command' was not found."
  }
}

$vmHost = Read-Host "Azure VM public IP or DNS hostname (no http://)"
if ($vmHost -notmatch "^[A-Za-z0-9][A-Za-z0-9.-]{1,252}[A-Za-z0-9]$") {
  throw "Enter the VM public hostname or IP address without a URL scheme."
}

$vmUser = Read-Host "VM deployment username [smartcart-deploy]"
if ([string]::IsNullOrWhiteSpace($vmUser)) { $vmUser = "smartcart-deploy" }
if ($vmUser -ne "smartcart-deploy") {
  throw "The VM setup configures the restricted smartcart-deploy account. Use that account."
}

$keyName = Read-Host "SSH key filename [smartcart_github_deploy]"
if ([string]::IsNullOrWhiteSpace($keyName)) { $keyName = "smartcart_github_deploy" }
if ($keyName -notmatch "^[A-Za-z0-9_-]{1,60}$") { throw "Invalid SSH key filename." }

$keyPath = Join-Path (Join-Path $env:USERPROFILE ".ssh") $keyName
if (-not (Test-Path -LiteralPath $keyPath -PathType Leaf)) {
  throw "Deployment key not found at $keyPath. Run setup-existing-azure-vm.ps1 first."
}

$projectRoot = $PSScriptRoot
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) "smartcart-deploy-$([guid]::NewGuid().ToString('N'))"
$stage = Join-Path $tempRoot "app"
$archive = Join-Path $tempRoot "smartcart.tar.gz"
New-Item -ItemType Directory -Path $stage -Force | Out-Null

try {
  foreach ($file in @("package.json", "package-lock.json", "server.js")) {
    Copy-Item -LiteralPath (Join-Path $projectRoot $file) -Destination $stage
  }
  foreach ($directory in @("migrations", "public", "services")) {
    Copy-Item -LiteralPath (Join-Path $projectRoot $directory) -Destination $stage -Recurse
  }

  $sourceFiles = Get-ChildItem -LiteralPath $stage -Recurse -File
  $tarArguments = @("-czf", $archive, "-C", $stage) + @(".")
  & tar @tarArguments
  if ($LASTEXITCODE -ne 0) { throw "Could not package the application." }
  if (-not $sourceFiles) { throw "The application package is empty." }

  $packageId = [guid]::NewGuid().ToString("N")
  $remoteArchive = "/tmp/smartcart-$packageId.tar.gz"
  $target = "$vmUser@$vmHost"
  $sshOptions = @("-i", $keyPath, "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=20")

  Write-Host "Uploading the current working tree to the Azure VM..."
  & scp @sshOptions $archive "${target}:$remoteArchive"
  if ($LASTEXITCODE -ne 0) {
    throw "Upload failed. Confirm inbound SSH port 22 is open only to your current public IP, and the VM SSH host key is trusted."
  }

  Write-Host "Restarting the app and checking its health..."
  $remoteCommand = "sudo -n /usr/local/sbin/smartcart-deploy '$remoteArchive'"
  & ssh @sshOptions $target $remoteCommand
  if ($LASTEXITCODE -ne 0) {
    throw "Deployment failed. Check the VM service logs with: sudo journalctl -u smartcart -n 100 --no-pager"
  }

  $url = "http://${vmHost}:3000"
  Write-Host ""
  Write-Host "Deployment succeeded. Open $url"
  Write-Host "This is plain HTTP for a demo. Do not enter real passwords or sensitive customer data."
}
finally {
  if (Test-Path -LiteralPath $tempRoot) {
    Remove-Item -LiteralPath $tempRoot -Recurse -Force
  }
}
