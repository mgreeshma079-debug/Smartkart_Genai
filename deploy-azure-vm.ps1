$ErrorActionPreference = "Stop"

if (-not (Get-Command az -ErrorAction SilentlyContinue)) {
  throw "Azure CLI is required. Install it from https://learn.microsoft.com/cli/azure/install-azure-cli"
}
foreach ($command in @("ssh", "scp")) {
  if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
    throw "Windows OpenSSH is required ($command was not found). Enable the OpenSSH Client optional feature."
  }
}

& az account show --output none
if ($LASTEXITCODE -ne 0) {
  throw "Sign in to Azure first by running: az login"
}

$resourceGroup = Read-Host "Azure resource group [smartcart-rg]"
if ([string]::IsNullOrWhiteSpace($resourceGroup)) { $resourceGroup = "smartcart-rg" }

$location = Read-Host "Azure region [centralindia]"
if ([string]::IsNullOrWhiteSpace($location)) { $location = "centralindia" }
if ($location -notmatch "^[a-z0-9]+$") { throw "Enter an Azure region name such as centralindia or eastus." }

$vmName = Read-Host "Azure VM name [smartcart-vm]"
if ([string]::IsNullOrWhiteSpace($vmName)) { $vmName = "smartcart-vm" }
if ($vmName -notmatch "^[A-Za-z0-9][A-Za-z0-9-]{0,62}$") {
  throw "The VM name must be 1-63 letters, digits, or hyphens, and cannot start with a hyphen."
}

$dnsLabel = Read-Host "Globally unique Azure DNS label (lowercase letters, digits, hyphens)"
if ($dnsLabel -notmatch "^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$") {
  throw "Enter a unique DNS label with 3-63 lowercase letters, digits, or hyphens; it cannot start or end with a hyphen."
}

$adminEmail = Read-Host "Email for the HTTPS certificate"
if ($adminEmail -notmatch "^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$") {
  throw "Enter a valid email address for Let's Encrypt certificate notices."
}

$sshSourceCidr = Read-Host "Your public IP/CIDR allowed to SSH (for one IP, use x.x.x.x/32)"
if ($sshSourceCidr -notmatch "^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)/(?:3[0-2]|[12]?\d)$") {
  throw "Enter an IPv4 CIDR such as 203.0.113.25/32. Restrict SSH to your own public IP."
}

$vmSize = Read-Host "Azure VM size [Standard_B2s]"
if ([string]::IsNullOrWhiteSpace($vmSize)) { $vmSize = "Standard_B2s" }
$fqdn = "$dnsLabel.$location.cloudapp.azure.com"
$nsgName = "$vmName-nsg"
$adminUser = "azureuser"
$sshKey = Join-Path $env:USERPROFILE ".ssh\id_rsa"

function Invoke-Az {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)
  & az @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "Azure CLI command failed: az $($Arguments -join ' ')"
  }
}

$projectRoot = $PSScriptRoot
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) "smartcart-azure-vm-$([guid]::NewGuid().ToString('N'))"
$stage = Join-Path $tempRoot "app"
$zipPath = Join-Path $tempRoot "smartcart.zip"
foreach ($requiredPath in @("server.js", "package.json", "package-lock.json", "migrations", "public", "services", "azure-vm-cloud-init.yml")) {
  if (-not (Test-Path -LiteralPath (Join-Path $projectRoot $requiredPath))) {
    throw "Required deployment file or directory not found: $requiredPath"
  }
}

$existingVm = & az vm show --resource-group $resourceGroup --name $vmName --output none 2>$null
if ($LASTEXITCODE -eq 0) {
  throw "VM '$vmName' already exists in '$resourceGroup'. Choose another VM name or update the existing VM manually."
}

New-Item -ItemType Directory -Path $stage -Force | Out-Null

try {
  foreach ($file in @("package.json", "package-lock.json", "server.js")) {
    Copy-Item -LiteralPath (Join-Path $projectRoot $file) -Destination $stage
  }
  foreach ($directory in @("migrations", "public", "services")) {
    Copy-Item -LiteralPath (Join-Path $projectRoot $directory) -Destination $stage -Recurse
  }

  Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zipPath -Force

  Write-Host "Creating or reusing resource group '$resourceGroup' in '$location'..."
  Invoke-Az @("group", "create", "--name", $resourceGroup, "--location", $location, "--output", "none")
  Invoke-Az @("network", "nsg", "create", "--resource-group", $resourceGroup, "--name", $nsgName, "--location", $location, "--output", "none")

  Write-Host "Restricting SSH to $sshSourceCidr and allowing HTTPS..."
  foreach ($rule in @(
    @{ Name = "AllowSshFromMyIp"; Priority = "100"; Source = $sshSourceCidr; Ports = @("22") },
    @{ Name = "AllowHttpHttps"; Priority = "110"; Source = "*"; Ports = @("80", "443") }
  )) {
    & az network nsg rule show --resource-group $resourceGroup --nsg-name $nsgName --name $rule.Name --output none 2>$null
    $operation = if ($LASTEXITCODE -eq 0) { "update" } else { "create" }
    $ruleArguments = @(
      "network", "nsg", "rule", $operation,
      "--resource-group", $resourceGroup,
      "--nsg-name", $nsgName,
      "--name", $rule.Name,
      "--priority", $rule.Priority,
      "--source-address-prefixes", $rule.Source,
      "--destination-port-ranges"
    ) + $rule.Ports + @(
      "--access", "Allow",
      "--protocol", "Tcp",
      "--direction", "Inbound",
      "--output", "none"
    )
    Invoke-Az -Arguments $ruleArguments
  }

  Write-Host "Creating Ubuntu 22.04 VM '$vmName' ($vmSize)..."
  Invoke-Az @(
    "vm", "create",
    "--resource-group", $resourceGroup,
    "--name", $vmName,
    "--location", $location,
    "--image", "Ubuntu2204",
    "--size", $vmSize,
    "--os-disk-size-gb", "64",
    "--admin-username", $adminUser,
    "--generate-ssh-keys",
    "--nsg", $nsgName,
    "--public-ip-address-dns-name", $dnsLabel,
    "--custom-data", (Join-Path $projectRoot "azure-vm-cloud-init.yml"),
    "--output", "none"
  )

  if (-not (Test-Path -LiteralPath $sshKey)) {
    throw "Azure VM creation completed, but the expected SSH private key was not found at $sshKey."
  }

  $sshTarget = "$adminUser@$fqdn"
  $sshOptions = @("-i", $sshKey, "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=10")
  Write-Host "Waiting for Ubuntu setup and the Ollama model download to finish..."
  $cloudInitReady = $false
  for ($attempt = 1; $attempt -le 180; $attempt++) {
    $output = & ssh @sshOptions $sshTarget "cloud-init status --wait" 2>&1
    if ($LASTEXITCODE -eq 0) {
      $cloudInitReady = $true
      break
    }
    Start-Sleep -Seconds 10
  }
  if (-not $cloudInitReady) {
    throw "VM setup did not become ready in 30 minutes. Check Azure VM boot diagnostics and cloud-init logs before retrying."
  }

  Write-Host "Uploading the application and VM installer..."
  $installerPath = Join-Path $tempRoot "install-smartcart.sh"
  $remoteInstaller = @'
#!/usr/bin/env bash
set -euo pipefail

domain="$1"
email="$2"
app_root="/opt/smartcart/app"

id smartcart >/dev/null 2>&1 || useradd --system --home-dir /opt/smartcart --shell /usr/sbin/nologin smartcart
install -d -o smartcart -g smartcart "$app_root" /var/lib/smartcart
rm -rf "$app_root"
install -d -o smartcart -g smartcart "$app_root"
unzip -oq /tmp/smartcart.zip -d "$app_root"
chown -R smartcart:smartcart /opt/smartcart

cd "$app_root"
npm ci --omit=dev

cat >/etc/systemd/system/smartcart.service <<'UNIT'
[Unit]
Description=SmartCart AI Node.js application
After=network.target ollama.service

[Service]
Type=simple
User=smartcart
Group=smartcart
WorkingDirectory=/opt/smartcart/app
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=SMARTCART_DB_PATH=/var/lib/smartcart/smartcart.sqlite
Environment=OLLAMA_URL=http://127.0.0.1:11434
Environment=OLLAMA_MODEL=llama3.2:latest
Environment=AI_HORDE_URL=https://aihorde.net/api/v2
ExecStart=/usr/bin/node /opt/smartcart/app/server.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/smartcart

[Install]
WantedBy=multi-user.target
UNIT

cat >/etc/nginx/sites-available/smartcart <<NGINX
server {
    listen 80;
    server_name $domain;
    client_max_body_size 2m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_connect_timeout 30s;
        proxy_send_timeout 420s;
        proxy_read_timeout 420s;
    }
}
NGINX

ln -sfn /etc/nginx/sites-available/smartcart /etc/nginx/sites-enabled/smartcart
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx
systemctl daemon-reload
systemctl enable --now smartcart

certbot --nginx --non-interactive --agree-tos --email "$email" --domains "$domain" --redirect
systemctl enable --now certbot.timer
systemctl restart smartcart

healthy=0
for attempt in {1..30}; do
    if curl --fail --silent http://127.0.0.1:3000/api/catalog >/dev/null; then
        healthy=1
        break
    fi
    sleep 2
done
if [[ "$healthy" -ne 1 ]]; then
    journalctl -u smartcart -n 50 --no-pager
    exit 1
fi

echo "SmartCart is deployed at https://$domain"
'@
  Set-Content -LiteralPath $installerPath -Value $remoteInstaller -Encoding Ascii

  $uploadOutput = & scp @sshOptions $zipPath "$($sshTarget):/tmp/smartcart.zip" 2>&1
  if ($LASTEXITCODE -ne 0) { throw "Could not upload the application archive: $uploadOutput" }
  $uploadOutput = & scp @sshOptions $installerPath "$($sshTarget):/tmp/install-smartcart.sh" 2>&1
  if ($LASTEXITCODE -ne 0) { throw "Could not upload the VM installer: $uploadOutput" }

  Write-Host "Installing SmartCart, enabling HTTPS, and starting the services..."
  $installCommand = "sudo bash /tmp/install-smartcart.sh '$fqdn' '$adminEmail'"
  & ssh @sshOptions $sshTarget $installCommand
  if ($LASTEXITCODE -ne 0) {
    throw "VM installation failed. Review the error above, then inspect VM logs with: az vm run-command invoke --resource-group $resourceGroup --name $vmName --command-id RunShellScript --scripts 'sudo journalctl -u smartcart -n 100 --no-pager'"
  }
}
finally {
  if (Test-Path -LiteralPath $tempRoot) {
    Remove-Item -LiteralPath $tempRoot -Recurse -Force
  }
}

Write-Host ""
Write-Host "Deployment complete: https://$fqdn"
Write-Host "SQLite database: /var/lib/smartcart/smartcart.sqlite"
Write-Host "Ollama runs locally on the VM with llama3.2."
Write-Host ""
Write-Host "Check app logs:"
Write-Host "  az vm run-command invoke --resource-group $resourceGroup --name $vmName --command-id RunShellScript --scripts 'sudo journalctl -u smartcart -n 100 --no-pager'"
Write-Host ""
Write-Host "VMs incur charges while running. Stop the VM when not in use; delete the resource group to remove all resources created for this deployment."
