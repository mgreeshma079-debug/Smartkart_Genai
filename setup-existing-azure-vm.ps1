$ErrorActionPreference = "Stop"

foreach ($command in @("ssh", "scp", "ssh-keygen")) {
  if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
    throw "Windows OpenSSH Client is required; '$command' was not found."
  }
}

$vmHost = Read-Host "Existing VM public DNS name or IP (no https://)"
if ($vmHost -notmatch "^[A-Za-z0-9][A-Za-z0-9.-]{1,252}[A-Za-z0-9]$") {
  throw "Enter the VM public hostname or IP address without a URL scheme."
}

$adminUser = Read-Host "Existing Ubuntu VM administrator SSH username (the account you log in with)"
if ($adminUser -notmatch "^[a-z_][a-z0-9_-]*\$?$") {
  throw "Enter a valid Linux username."
}

$keyName = Read-Host "Local deployment key filename [smartcart_github_deploy]"
if ([string]::IsNullOrWhiteSpace($keyName)) { $keyName = "smartcart_github_deploy" }
if ($keyName -notmatch "^[A-Za-z0-9_-]{1,60}$") { throw "Use only letters, digits, underscores, and hyphens in the key name." }

$sshDirectory = Join-Path $env:USERPROFILE ".ssh"
New-Item -ItemType Directory -Path $sshDirectory -Force | Out-Null
$keyPath = Join-Path $sshDirectory $keyName
$publicKeyPath = "$keyPath.pub"
if (Test-Path -LiteralPath $keyPath) {
  throw "Key file already exists: $keyPath. Choose another filename to avoid overwriting it."
}

$projectRoot = $PSScriptRoot
$bootstrapPath = Join-Path $projectRoot "scripts\bootstrap-existing-azure-vm.sh"
$deployPath = Join-Path $projectRoot "scripts\smartcart-deploy.sh"
foreach ($file in @($bootstrapPath, $deployPath)) {
  if (-not (Test-Path -LiteralPath $file)) { throw "Required setup file not found: $file" }
}

$tempDirectory = Join-Path ([System.IO.Path]::GetTempPath()) "smartcart-vm-setup-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Path $tempDirectory -Force | Out-Null
try {
  $keyArguments = @("-t", "ed25519", "-C", "smartcart-github-deploy", "-f", $keyPath)
  Write-Host "When ssh-keygen asks for a passphrase, press Enter twice for a passphrase-free local deployment key."
  & ssh-keygen @keyArguments
  if ($LASTEXITCODE -ne 0) { throw "Could not create the SSH key pair." }

  $target = "$adminUser@$vmHost"
  $remoteBootstrap = "/tmp/smartcart-bootstrap-$([guid]::NewGuid().ToString('N')).sh"
  $remotePublicKey = "/tmp/smartcart-deploy-$([guid]::NewGuid().ToString('N')).pub"
  $deployCopy = Join-Path $tempDirectory "smartcart-deploy.sh"
  $bootstrapCopy = Join-Path $tempDirectory "bootstrap-existing-azure-vm.sh"
  $publicKeyCopy = Join-Path $tempDirectory "deploy-key.pub"
  Copy-Item -LiteralPath $deployPath -Destination $deployCopy
  Copy-Item -LiteralPath $bootstrapPath -Destination $bootstrapCopy
  Copy-Item -LiteralPath $publicKeyPath -Destination $publicKeyCopy

  Write-Host "Uploading setup files. OpenSSH will prompt for the existing VM password; the password is not saved."
  & scp $deployCopy "${target}:/tmp/smartcart-deploy.sh"
  if ($LASTEXITCODE -ne 0) { throw "Could not upload the restricted deploy command." }
  & scp $bootstrapCopy "${target}:$remoteBootstrap"
  if ($LASTEXITCODE -ne 0) { throw "Could not upload the VM bootstrap script." }
  & scp $publicKeyCopy "${target}:$remotePublicKey"
  if ($LASTEXITCODE -ne 0) { throw "Could not upload the deployment public key." }

  Write-Host "Run the VM bootstrap. OpenSSH will ask for the VM password; sudo may prompt for it again."
  $remoteCommand = "sudo bash '$remoteBootstrap' '$adminUser' '$remotePublicKey'"
  & ssh -t $target $remoteCommand
  if ($LASTEXITCODE -ne 0) {
    throw "VM setup did not complete. Review the VM output; do not push until bootstrap succeeds."
  }

  Write-Host ""
  Write-Host "VM setup completed. The deployment private key is stored outside the project:"
  Write-Host "  $keyPath"
  Write-Host "For deployment, run .\deploy-existing-azure-vm.ps1 after pushing to GitHub."
  Write-Host "The VM uses HTTP on port 3000. Do not enter real passwords or sensitive customer data."
  Write-Host ""
  Write-Host "The Azure Network Security Group must allow TCP 22 only from your IP and TCP 3000 for browser access."
}
finally {
  if (Test-Path -LiteralPath $tempDirectory) {
    Remove-Item -LiteralPath $tempDirectory -Recurse -Force
  }
}
