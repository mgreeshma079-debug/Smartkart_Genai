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

## Deploy to your existing Azure VM

Use an Ubuntu VM. In Azure, add inbound TCP port `3000` for browser access and TCP port `22` from **My IP** for SSH. Do not expose SSH to everyone.

From PowerShell in the project folder, run:

```powershell
.\deploy-azure-vm.ps1
```

Enter the VM's public IP or DNS name and Ubuntu username. SSH prompts for your VM password; the script does not save it. The script installs Node.js 22 if needed, uploads the app, and starts it as a service. Open `http://<VM-public-IP>:3000`.

The app's data is stored on the VM at `/var/lib/smartcart/smartcart.sqlite`. Image generation uses AI Horde. Text recommendations need Ollama installed and running on the VM.

**Demo warning:** port 3000 uses plain HTTP, not HTTPS. Do not enter real passwords, payment information, or other sensitive customer data.

**Demo warning:** direct port 3000 uses plain HTTP, not HTTPS. Do not enter real passwords, payment information, or other sensitive customer data. For production, put the app behind HTTPS with a domain and TLS certificate.

Azure VMs and attached disks incur charges; check Azure pricing. Stop the VM from the Azure portal when not in use. Keep backups of `/var/lib/smartcart/smartcart.sqlite`.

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
