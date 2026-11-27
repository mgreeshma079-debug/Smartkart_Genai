# SmartCart AI

A runnable quick-commerce prototype inspired by neighbourhood grocery delivery. It demonstrates a storefront, search and categories, a database-backed customer account and basket, persistent orders, mock payment status, asynchronous order updates, an AI-shopping explainer, and a prompt-based campaign-art studio.

## Run locally

Requires Node.js 22.13 or newer. The database is a local SQLite file; no database server, URL, password, or setup is needed.

1. Install project dependencies:

   ```powershell
   npm install
   ```

2. Start the app:

```sh
npm run dev
```

On first run, SmartCart creates `data\smartcart.sqlite` and applies its SQL migrations automatically. This file keeps accounts, baskets, and orders between runs. The folder is excluded from source control. The dev command opens Microsoft Edge at [http://localhost:3000](http://localhost:3000); if it does not open automatically, paste that URL into Edge. Press **Ctrl+C** to stop the server. `npm start` starts the server without opening a browser.

## Deploy to an existing Azure VM

The existing-VM setup is intended for an Ubuntu 22.04/24.04 VM with a public IP, an SSH login, and a DNS hostname pointing to that IP. The setup installs Node.js 22, Ollama with Llama 3.2, Nginx, and HTTPS; creates a restricted deployment command; and leaves SQLite data at `/var/lib/smartcart/smartcart.sqlite`. Image generation continues to use AI Horde over the internet.

1. Make sure the Azure Network Security Group permits inbound TCP 80/443 and SSH (TCP 22) from trusted networks. GitHub Actions must also be able to reach SSH; hosted-runner IP ranges can change, so consider a self-hosted runner or another restricted deployment network rather than leaving SSH open to everyone.
2. Ensure the DNS hostname for the VM resolves publicly to its IP. Let's Encrypt requires this and inbound HTTP/HTTPS to be reachable.
3. From PowerShell in the project folder, run:

   ```powershell
   .\setup-existing-azure-vm.ps1
   ```

4. Enter the VM hostname/IP, Ubuntu administrator SSH username, public DNS hostname, and certificate email. OpenSSH prompts for the VM password during first-time setup; the script does not read or save that password. `sudo` may prompt for it again. When `ssh-keygen` prompts for a passphrase, press Enter twice to leave it empty so GitHub Actions can use the dedicated Ed25519 key. The key stays under your user `.ssh` directory, outside the project. A key-only `smartcart-deploy` account is created for GitHub Actions so its key does not use your administrator account.

### Deploy automatically after pushing to GitHub

The workflow at `.github/workflows/deploy-azure-vm.yml` deploys on every push to `main` and can also be started from the GitHub Actions tab. First run `setup-existing-azure-vm.ps1` to configure the existing VM, then add the GitHub variables/secrets below.

Do **not** put Azure credentials, VM passwords, or SSH private keys in `.env`, source code, or a commit. `.env` is ignored by Git and is not used by this workflow. Configure the following under the repository's **Settings > Secrets and variables > Actions**:

Repository variables:

- `AZURE_VM_HOST`: VM hostname used for SSH, without `https://`.
- `AZURE_VM_USER`: `smartcart-deploy` (the restricted deployment account).

Repository secrets:

- `AZURE_VM_SSH_KEY`: the entire private-key file created at `%USERPROFILE%\.ssh\smartcart_github_deploy` (or the alternate filename selected). Never commit it, put it in `.env`, or share it in chat.
- `AZURE_VM_KNOWN_HOSTS`: the verified `known_hosts` line for the VM hostname. Get the host fingerprint through the Azure portal/VM console (`sudo ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`), compare it to `ssh-keyscan -H <vm-host>`, and only then save the matching line.

The bootstrap prompts for the existing VM administrator password through OpenSSH and never saves it. It installs the public half of the deployment key on the key-only `smartcart-deploy` account; GitHub Actions uses only the private half stored as a repository secret. That account can run only the root-owned, restricted deploy command via `sudo`. The workflow uses no Azure client secret. Protect the repository and restrict who can push to `main` or edit workflows.

The workflow packages the app, deploys it over SSH, restarts the systemd service, checks `/api/catalog`, and rolls back to the previous app files if the health check fails. The SQLite database remains at `/var/lib/smartcart/smartcart.sqlite`; application deployments do not overwrite it. VM creation and first-time bootstrap are separate manual steps.

Azure VMs and attached disks incur charges; check Azure pricing. If you stop the VM, use the Azure portal or `az vm deallocate` for that specific VM. Keep backups of `/var/lib/smartcart/smartcart.sqlite`.

This remains a single-VM educational prototype, not independently deployed microservices. SQLite is local to this VM; the payment provider is simulated, and order events are in memory rather than in a durable queue.

## Technologies used

- **Node.js:** HTTP server, routing, model clients, service modules, and in-process event emitter.
- **SQLite (`node:sqlite`):** a local database file for customer accounts, hashed sessions, customer carts, order snapshots, mock payment records, and notifications. It is built into supported Node.js versions and requires no npm database package.
- **Node.js `crypto.scrypt`:** salted password hashing; session tokens are random, held in HttpOnly/SameSite cookies, and stored in SQLite only as SHA-256 hashes.
- **HTML5:** storefront, cart, AI explainer, architecture view, and campaign-art form.
- **CSS3:** responsive layout, visual styling, and CSS-drawn hero illustration.
- **Browser JavaScript (ES modules not required):** UI interactions and `fetch` calls to the API.
- **Ollama + Llama 3.2:** local text generation for shopping suggestions.
- **AI Horde + community Stable Diffusion workers:** free, on-demand photorealistic product/campaign image generation; no ComfyUI installation, local GPU, or image API key required.
- **Unsplash photo CDN:** ready-made real product photos are used as catalogue defaults; each card can request a generated photorealistic alternative from AI Horde.
- **JSON over HTTP:** API communication between the browser, Node server, local Ollama model, and AI Horde.

## Configure the AI models

Text generation runs locally. Image generation uses free volunteer workers through AI Horde, so it requires internet access but does not require ComfyUI, a local image model, a GPU, an API key, or per-image payment. The free queue can be slow or temporarily unavailable. The rest of the storefront continues working when image workers are offline.

### Text model: Ollama + Llama 3.2

1. Install Ollama for Windows from [ollama.com/download](https://ollama.com/download) and leave it running.
2. In a terminal, download the model:

   ```powershell
   ollama pull llama3.2
   ```

3. SmartCart uses Ollama's local chat API at `http://127.0.0.1:11434` by default.
   The default model is `llama3.2:latest`; it runs locally. Model download, disk, and hardware requirements apply, and Meta's model license still applies.

### Image generation: AI Horde

1. No local image software or model download is needed. SmartCart connects to the public [AI Horde API](https://aihorde.net/api/) using its anonymous, no-key access.
2. Catalogue cards display real food photos from Unsplash. Select **AI photo** on a product card to ask an AI Horde Stable Diffusion worker for a photorealistic version, or enter a prompt in the campaign studio.
3. Keep internet access available and allow a few minutes for a volunteer worker to pick up the request. Worker availability and queue time vary.

Image prompts are sent to AI Horde and an assigned volunteer worker to generate the requested image. AI Horde's anonymous access may share generated images to improve its dataset. Do not include personal or sensitive information in image prompts. Set `AI_HORDE_URL` only if you operate a compatible Horde endpoint. `OLLAMA_URL` and `OLLAMA_MODEL` can be set for the local text model.

## What this demo shows

- **API gateway:** browser requests enter through one HTTP server and are routed to service modules.
- **Bounded capabilities:** catalog, cart, orders, payments, notifications, text AI, and image generation have separate modules and responsibilities.
- **Data boundaries:** catalog data belongs to the catalog module. Customer, cart, order, payment, and notification records are persisted in a local SQLite file; this single-database demo illustrates service ownership but is not physical database-per-service isolation.
- **Asynchronous integration:** checkout persists the order and mock payment record, then emits `order.created`. A background handler authorizes the mock payment and saves a notification. The order can briefly show payment as `processing` before it becomes `paid`.
- **AI learning experience:** shopping prompts and the product catalogue are sent from Node to your local Ollama model. The response is constrained to known catalogue IDs before displaying recommendations.
- **Product and campaign images:** catalogue cards use real Unsplash food photos by default. AI Horde can generate photorealistic product alternatives on demand; the campaign studio uses the same service for custom promotional images.
- **Customer accounts:** register and sign in with email and password. Passwords are salted and hashed; session tokens are opaque, expire after seven days, and are stored only as hashes. Carts, order history, and notifications are scoped to the signed-in customer.
- **Mock payments:** checkout does not request, store, or process card numbers or CVVs. Only mock-provider references, amounts, currency, and payment status are recorded. Use a payment provider for real payments and store only its safe references/status.

## Production boundary

This is an educational prototype, **not** a production microservices deployment. The modules run in one Node process and share a single local SQLite database and in-process event emitter. The payment integration is simulated, and the in-process event is not durable across a server crash.

A production system would deploy services independently; give each service its own durable database and credentials; use a durable broker and idempotent event consumers; add stronger abuse protection, observability, API versioning, and graceful degradation. The local text model and public image-generation service need appropriate endpoint security, moderation, and privacy controls in production; monitor model latency, worker availability, and resource usage.
