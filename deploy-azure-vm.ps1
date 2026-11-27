$ErrorActionPreference = "Stop"

foreach ($command in @("ssh", "scp", "tar")) {
  if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
    throw "Required command '$command' was not found. Install the Windows OpenSSH Client and tar."
  }
}

$vmHost = Read-Host "Existing Ubuntu VM public IP or DNS name"
$vmUser = Read-Host "Ubuntu VM username"
if ([string]::IsNullOrWhiteSpace($vmHost) -or [string]::IsNullOrWhiteSpace($vmUser)) {
  throw "VM address and username are required."
}

$temp = Join-Path ([System.IO.Path]::GetTempPath()) "smartcart-$([guid]::NewGuid().ToString('N'))"
$stage = Join-Path $temp "app"
$archive = Join-Path $temp "smartcart.tar.gz"
New-Item -ItemType Directory -Path $stage -Force | Out-Null

try {
  foreach ($file in @("package.json", "package-lock.json", "server.js")) {
    Copy-Item (Join-Path $PSScriptRoot $file) $stage
  }
  foreach ($directory in @("migrations", "public", "services")) {
    Copy-Item (Join-Path $PSScriptRoot $directory) $stage -Recurse
  }
  & tar -czf $archive -C $stage .
  if ($LASTEXITCODE -ne 0) { throw "Could not package SmartCart." }

  $target = "$vmUser@$vmHost"
  $remoteArchive = "/tmp/smartcart.tar.gz"
  $installer = Join-Path $PSScriptRoot "scripts\deploy-azure-vm.sh"
  scp $archive "${target}:$remoteArchive"
  if ($LASTEXITCODE -ne 0) { throw "Upload failed. Check your SSH access and VM details." }
  scp $installer "${target}:/tmp/smartcart-install.sh"
  if ($LASTEXITCODE -ne 0) { throw "Could not upload the install script." }

  Write-Host "Installing SmartCart. Enter your VM password when SSH prompts."
  ssh -t $target "sudo bash /tmp/smartcart-install.sh $remoteArchive"
  if ($LASTEXITCODE -ne 0) { throw "Deployment failed. Check the VM output above." }

  Write-Host "Open http://${vmHost}:3000"
}
finally {
  Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
}
