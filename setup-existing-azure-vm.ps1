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

$domain = Read-Host "Public DNS hostname pointing to this VM (for HTTPS)"
if ($domain -notmatch "^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,}$") {
  throw "Enter a public DNS hostname that points to the VM's public IP."
}

$certificateEmail = Read-Host "Email for HTTPS certificate registration"
if ($certificateEmail -notmatch "^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$") {
  throw "Enter a valid email address."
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
  Write-Host "When ssh-keygen asks for a passphrase, press Enter twice for an empty passphrase used by GitHub Actions."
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
  $remoteCommand = "sudo bash '$remoteBootstrap' '$domain' '$certificateEmail' '$adminUser' '$remotePublicKey'"
  & ssh -t $target $remoteCommand
  if ($LASTEXITCODE -ne 0) {
    throw "VM setup did not complete. Review the VM output; do not push until bootstrap succeeds."
  }

  Write-Host ""
  Write-Host "VM setup completed. The deployment private key is stored outside the project:"
  Write-Host "  $keyPath"
  Write-Host "Add the complete contents of this private-key file as the GitHub Actions secret AZURE_VM_SSH_KEY."
  Write-Host "Never commit the private key or put it in .env."
  Write-Host ""
  Write-Host "Add these GitHub Actions repository variables:"
  Write-Host "  AZURE_VM_HOST = $vmHost"
  Write-Host "  AZURE_VM_USER = smartcart-deploy"
  Write-Host ""
  Write-Host "Add GitHub Actions secret AZURE_VM_KNOWN_HOSTS using a verified SSH host key."
  Write-Host "On the VM, get the host fingerprint with: sudo ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub"
  Write-Host "Get the matching known_hosts line with: ssh-keyscan -H $vmHost"
  Write-Host "Verify the fingerprint matches before saving the known_hosts line as a GitHub secret."
  Write-Host ""
  Write-Host "The VM Network Security Group must allow SSH from GitHub Actions runners."
  Write-Host "After configuring the GitHub variables and secrets, push to main to deploy."
}
finally {
  if (Test-Path -LiteralPath $tempDirectory) {
    Remove-Item -LiteralPath $tempDirectory -Recurse -Force
  }
}
