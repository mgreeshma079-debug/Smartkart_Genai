const state = {
  user: null,
  authMode: "login",
  pendingProductId: null,
  products: [],
  cart: { items: [], subtotal: 0, deliveryFee: 0, total: 0 },
  activeCategory: "All",
  search: "",
  toastTimer: null,
  generatedImageUrl: null,
  productImages: new Map(),
  generatingProductIds: new Set(),
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const money = (amount) => `₹${Number(amount).toLocaleString("en-IN")}`;

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    credentials: "same-origin",
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || "Something went wrong");
    error.status = response.status;
    throw error;
  }
  return data;
}

async function initialize() {
  try {
    const [catalog, session] = await Promise.all([api("/api/catalog"), api("/api/auth/me")]);
    state.products = catalog.products;
    state.user = session.user;
    if (state.user) state.cart = await api("/api/cart");
    updateAccountButton();
    renderProducts();
    renderCart();
    await refreshModelStatus();
  } catch (error) {
    $("#productGrid").innerHTML = `<p class="loading-state">Couldn't load the shop. ${escapeHtml(error.message)}</p>`;
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function renderProducts() {
  const filtered = state.products.filter((product) => {
    const categoryMatch = state.activeCategory === "All" || product.category === state.activeCategory;
    const searchMatch = !state.search || `${product.name} ${product.detail} ${product.category}`.toLowerCase().includes(state.search.toLowerCase());
    return categoryMatch && searchMatch;
  });
  $("#productTitle").innerHTML = state.search
    ? `Search <em>results.</em>`
    : state.activeCategory === "All" ? `Neighbourhood <em>favourites.</em>` : `${escapeHtml(state.activeCategory)} <em>for you.</em>`;
  $("#productCount").textContent = `${filtered.length} lovely things`;
  $("#productGrid").innerHTML = filtered.length ? filtered.map((product) => {
    const generatedPhoto = state.productImages.get(product.id);
    const photoUrl = generatedPhoto || `https://images.unsplash.com/${product.photo}?auto=format&fit=crop&w=700&q=80`;
    const generating = state.generatingProductIds.has(product.id);
    return `
    <article class="product-card">
      <div class="product-image ${product.tone}">
        <img class="product-photo" data-product-photo src="${photoUrl}" alt="${escapeHtml(product.name)}" loading="lazy">
        <span class="product-fallback" aria-hidden="true">${product.emoji}</span>
        <small class="product-badge">${escapeHtml(generatedPhoto ? "AI photo" : product.badge)}</small>
        <button class="heart-button" aria-label="Save ${escapeHtml(product.name)}">♡</button>
        <button class="product-photo-button" data-generate-product="${product.id}" ${generating ? "disabled" : ""}>${generating ? "Generating…" : "✦ AI photo"}</button>
      </div>
      <div class="product-info"><h3 class="product-name">${escapeHtml(product.name)}</h3><p class="product-detail">${escapeHtml(product.detail)}</p><div class="product-bottom"><span class="price">${money(product.price)}<small class="mrp">${money(product.mrp)}</small></span><button class="add-button" data-add="${product.id}" aria-label="Add ${escapeHtml(product.name)} to basket">+</button></div></div>
    </article>`;
  }).join("") : `<p class="loading-state">Nothing on the shelf for that search just yet. Try another word.</p>`;
  bindProductPhotos($("#productGrid"));
  $$("[data-add]").forEach((button) => button.addEventListener("click", () => addToCart(button.dataset.add)));
  $$("[data-generate-product]").forEach((button) => button.addEventListener("click", () => generateProductPhoto(button.dataset.generateProduct)));
  $$(".heart-button").forEach((button) => button.addEventListener("click", () => {
    button.classList.toggle("saved");
    button.textContent = button.classList.contains("saved") ? "♥" : "♡";
    showToast(button.classList.contains("saved") ? "Saved to your favourites." : "Removed from your favourites.");
  }));
}

function bindProductPhotos(root) {
  root.querySelectorAll("[data-product-photo]").forEach((image) => {
    image.addEventListener("load", () => image.parentElement.classList.add("photo-loaded"), { once: true });
    image.addEventListener("error", () => image.remove(), { once: true });
    if (image.complete && image.naturalWidth) image.parentElement.classList.add("photo-loaded");
  });
}

async function generateProductPhoto(productId) {
  const product = state.products.find((item) => item.id === productId);
  if (!product || state.generatingProductIds.has(productId)) return;
  state.generatingProductIds.add(productId);
  renderProducts();
  try {
    const { imageBase64, mimeType } = await api("/api/ai/images", {
      method: "POST",
      body: JSON.stringify({
        prompt: `${product.name}, ${product.detail}, a single real grocery product photographed for an online shop`,
      }),
    });
    const bytes = Uint8Array.from(atob(imageBase64), (character) => character.charCodeAt(0));
    const previousUrl = state.productImages.get(productId);
    if (previousUrl?.startsWith("blob:")) URL.revokeObjectURL(previousUrl);
    state.productImages.set(productId, URL.createObjectURL(new Blob([bytes], { type: mimeType })));
    showToast(`Photorealistic ${product.name} image is ready.`);
  } catch (error) {
    showToast(`Couldn't generate a product photo: ${error.message}`);
  } finally {
    state.generatingProductIds.delete(productId);
    renderProducts();
  }
}

async function addToCart(productId) {
  if (!state.user) {
    state.pendingProductId = productId;
    openAccount();
    return;
  }
  try {
    state.cart = await api("/api/cart/items", { method: "POST", body: JSON.stringify({ productId, quantity: 1 }) });
    renderCart();
    const product = state.products.find((item) => item.id === productId);
    showToast(`${product.name} added to your basket.`);
  } catch (error) {
    if (error.status === 401) {
      state.user = null;
      state.pendingProductId = productId;
      updateAccountButton();
      renderCart();
      openAccount();
      return;
    }
    showToast(error.message);
  }
}

function renderCart() {
  const count = state.cart.items.reduce((total, item) => total + item.quantity, 0);
  $("#headerCartCount").textContent = count;
  $("#drawerCartCount").textContent = `(${count})`;
  if (!state.cart.items.length) {
    const emptyMessage = state.user
      ? `<strong>Your basket's looking a little light.</strong><p>Let's add something lovely.</p><button class="primary-button" data-close>Explore the good stuff ↗</button>`
      : `<strong>Sign in to start your basket.</strong><p>Your basket will be saved to your account.</p><button class="primary-button" data-open-account>Sign in or create account ↗</button>`;
    $("#cartItems").innerHTML = `<div class="empty-cart"><span>🧺</span>${emptyMessage}</div>`;
    $("#cartSummary").classList.add("empty");
    $("#cartItems [data-open-account]")?.addEventListener("click", openAccount);
  } else {
    $("#cartItems").innerHTML = state.cart.items.map(({ product, quantity, lineTotal }) => {
      const photoUrl = state.productImages.get(product.id) || `https://images.unsplash.com/${product.photo}?auto=format&fit=crop&w=140&h=140&q=70`;
      return `
      <div class="cart-item"><div class="cart-item-art ${product.tone}"><img data-product-photo src="${photoUrl}" alt="" loading="lazy"><span aria-hidden="true">${product.emoji}</span></div><div class="cart-item-copy"><strong>${escapeHtml(product.name)} × ${quantity}</strong><small>${escapeHtml(product.detail)}</small></div><strong class="cart-item-price">${money(lineTotal)}</strong><button class="remove-item" data-remove="${product.id}" aria-label="Remove ${escapeHtml(product.name)}">×</button></div>`;
    }).join("");
    bindProductPhotos($("#cartItems"));
    $("#cartSummary").classList.remove("empty");
    $$("[data-remove]").forEach((button) => button.addEventListener("click", () => removeFromCart(button.dataset.remove)));
  }
  $("#cartSubtotal").textContent = money(state.cart.subtotal);
  $("#cartDelivery").textContent = state.cart.deliveryFee ? money(state.cart.deliveryFee) : "Free";
  $("#cartTotal").textContent = money(state.cart.total);
  const gap = Math.max(0, 299 - state.cart.subtotal);
  $("#deliveryGap").textContent = gap ? money(gap) : "Free!";
  $("#deliveryMessage").textContent = gap ? "Add a little more for free delivery" : "Lovely! You've unlocked free delivery";
  $("#deliveryProgress").style.width = `${Math.min(100, state.cart.subtotal / 299 * 100)}%`;
}

async function removeFromCart(productId) {
  try {
    state.cart = await api(`/api/cart/items/${encodeURIComponent(productId)}`, { method: "DELETE" });
    renderCart();
  } catch (error) {
    showToast(error.message);
  }
}

function setScrim(open) {
  $("#scrim").classList.toggle("open", open);
  document.body.style.overflow = open ? "hidden" : "";
}

function openDrawer() {
  if (!state.user) {
    openAccount();
    return;
  }
  $("#cartDrawer").classList.add("open");
  $("#cartDrawer").setAttribute("aria-hidden", "false");
  setScrim(true);
}

function openModal(id) {
  closeDrawer();
  $$(".modal-panel").forEach((panel) => {
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
  });
  $(`#${id}`).classList.add("open");
  $(`#${id}`).setAttribute("aria-hidden", "false");
  setScrim(true);
}

function updateAccountButton() {
  const button = $("#profileButton");
  button.textContent = state.user ? state.user.name.trim().charAt(0).toUpperCase() : "↗";
  button.setAttribute("aria-label", state.user ? `Account for ${state.user.name}` : "Sign in or create an account");
}

function renderAuthMode() {
  const isRegister = state.authMode === "register";
  $("#nameField").hidden = !isRegister;
  $("#authName").required = isRegister;
  $("#authPassword").autocomplete = isRegister ? "new-password" : "current-password";
  $("#authPassword").minLength = isRegister ? 12 : 1;
  $("#passwordHint").textContent = isRegister ? "Use at least 12 characters." : "Use your account password.";
  $("#authSubmit").innerHTML = `${isRegister ? "Create account" : "Sign in"} <span>↗</span>`;
  $("#accountTitle").innerHTML = isRegister ? "Let's get <em>started.</em>" : "Good to <em>see you.</em>";
  $("#accountDescription").textContent = isRegister
    ? "Create an account to save your basket and orders."
    : "Sign in to see your saved basket and orders.";
  $$(".auth-tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.authMode === state.authMode));
}

async function openAccount() {
  $("#authPanel").hidden = Boolean(state.user);
  $("#accountPanel").hidden = !state.user;
  if (state.user) {
    $("#accountEmail").textContent = `${state.user.name} · ${state.user.email}`;
    $("#orderHistory").innerHTML = `<p>Loading your orders…</p>`;
    try {
      const { orders } = await api("/api/orders");
      $("#orderHistory").innerHTML = orders.length ? orders.map((order) => `
        <article class="order-card">
          <div><strong>${escapeHtml(order.id)}</strong><span>${new Date(order.createdAt).toLocaleDateString()}</span></div>
          <p>${order.items.map((item) => `${escapeHtml(item.product.name)} × ${item.quantity}`).join(", ")}</p>
          <div><span>${money(order.total)} · ${escapeHtml(order.paymentStatus)}</span><strong>${escapeHtml(order.status)}</strong></div>
        </article>`).join("") : `<p>No orders yet. Your completed orders will show up here.</p>`;
    } catch (error) {
      $("#orderHistory").innerHTML = `<p class="auth-error">${escapeHtml(error.message)}</p>`;
    }
  } else {
    $("#authError").textContent = "";
    renderAuthMode();
  }
  openModal("accountModal");
}

async function submitAuth(event) {
  event.preventDefault();
  const submitButton = $("#authSubmit");
  submitButton.disabled = true;
  $("#authError").textContent = "";
  const values = Object.fromEntries(new FormData(event.currentTarget).entries());
  try {
    const { user } = await api(`/api/auth/${state.authMode}`, {
      method: "POST",
      body: JSON.stringify(values),
    });
    state.user = user;
    state.cart = await api("/api/cart");
    updateAccountButton();
    renderCart();
    closeOverlays();
    showToast(`Welcome, ${user.name}!`);
    const pendingProductId = state.pendingProductId;
    state.pendingProductId = null;
    if (pendingProductId) await addToCart(pendingProductId);
  } catch (error) {
    $("#authError").textContent = error.message;
  } finally {
    submitButton.disabled = false;
  }
}

async function signOut() {
  try {
    await api("/api/auth/logout", { method: "POST", body: JSON.stringify({}) });
    state.user = null;
    state.cart = { items: [], subtotal: 0, deliveryFee: 0, total: 0 };
    updateAccountButton();
    renderCart();
    closeOverlays();
    showToast("You've signed out.");
  } catch (error) {
    showToast(error.message);
  }
}

function closeDrawer() {
  $("#cartDrawer").classList.remove("open");
  $("#cartDrawer").setAttribute("aria-hidden", "true");
  if (!$(".modal-panel.open")) setScrim(false);
}

function closeOverlays() {
  $("#cartDrawer").classList.remove("open");
  $("#cartDrawer").setAttribute("aria-hidden", "true");
  $$(".modal-panel").forEach((panel) => {
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
  });
  setScrim(false);
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

async function checkout() {
  if (!state.cart.items.length) return showToast("Your basket is empty. Add something lovely first.");
  $("#checkoutButton").disabled = true;
  $("#checkoutButton").textContent = "Placing your order…";
  try {
    const { order } = await api("/api/orders", { method: "POST", body: JSON.stringify({}) });
    state.cart = await api("/api/cart");
    renderCart();
    closeOverlays();
    showToast(`Order ${order.id} confirmed! Payment is processing in the background.`);
    window.setTimeout(async () => {
      try {
        const [orderResult, notifications] = await Promise.all([
          api(`/api/orders/${encodeURIComponent(order.id)}`),
          api("/api/notifications"),
        ]);
        if (orderResult.order.paymentStatus === "paid") showToast(`Payment received — ${order.id} is on its way!`);
        if (notifications.notifications.length) $("#notificationDot").style.display = "block";
      } catch (error) {
        showToast(`Order placed. Update check failed: ${error.message}`);
      }
    }, 750);
  } catch (error) {
    if (error.status === 401) {
      state.user = null;
      updateAccountButton();
      renderCart();
      openAccount();
      return;
    }
    showToast(error.message);
  } finally {
    $("#checkoutButton").disabled = false;
    $("#checkoutButton").innerHTML = `Continue to checkout <span>↗</span>`;
  }
}

async function submitAiPrompt(prompt) {
  const input = $("#aiPrompt");
  const chat = $("#aiChat");
  const value = (prompt || input.value).trim();
  if (!value) return;
  input.value = "";
  chat.insertAdjacentHTML("beforeend", `<div class="chat-message user"><p>${escapeHtml(value)}</p></div><div class="chat-message assistant" id="aiThinking"><p>Asking the local model… This can take a moment while it loads.</p></div>`);
  chat.scrollTop = chat.scrollHeight;
  try {
    const result = await api("/api/ai/search", { method: "POST", body: JSON.stringify({ prompt: value }) });
    $("#aiThinking").remove();
    chat.insertAdjacentHTML("beforeend", `<div class="chat-message assistant"><p>${escapeHtml(result.answer)}</p><small class="model-attribution">Local model · ${escapeHtml(result.model)}</small></div>`);
    if (result.products.length) {
      const cards = result.products.map((product) => `<button class="ai-result" data-ai-add="${product.id}"><span>${product.emoji}</span><strong>${escapeHtml(product.name)}</strong><small>${money(product.price)} · add +</small></button>`).join("");
      chat.insertAdjacentHTML("beforeend", `<div class="ai-results">${cards}</div>`);
      $$("[data-ai-add]").forEach((button) => button.addEventListener("click", async () => {
        await addToCart(button.dataset.aiAdd);
        openDrawer();
      }));
    }
    chat.scrollTop = chat.scrollHeight;
  } catch (error) {
    $("#aiThinking").innerHTML = `<p>Sorry, I couldn't search just now: ${escapeHtml(error.message)}</p>`;
  }
}

async function generateCampaignImage(event) {
  event.preventDefault();
  const input = $("#imagePrompt");
  const button = $("#generateImage");
  const preview = $("#studioPreview");
  const prompt = input.value.trim();
  if (!prompt) return;

  button.disabled = true;
  button.innerHTML = "Making your artwork… <span>✦</span>";
  if (state.generatedImageUrl) {
    URL.revokeObjectURL(state.generatedImageUrl);
    state.generatedImageUrl = null;
  }
  preview.innerHTML = `<div class="preview-placeholder generating"><span>✳</span><strong>Finding a free AI Horde worker…</strong><small>Photorealistic image generation may take a few minutes</small></div>`;
  try {
    const artwork = await api("/api/ai/images", { method: "POST", body: JSON.stringify({ prompt }) });
    const bytes = Uint8Array.from(atob(artwork.imageBase64), (character) => character.charCodeAt(0));
    const imageUrl = URL.createObjectURL(new Blob([bytes], { type: artwork.mimeType }));
    state.generatedImageUrl = imageUrl;
    preview.innerHTML = `<div class="generated-art"><img src="${imageUrl}" alt="Photorealistic generated image for ${escapeHtml(prompt)}"><div class="generated-art-footer"><span><strong>Generated with AI Horde</strong><small>${escapeHtml(prompt)}</small></span><a class="download-art" href="${imageUrl}" download="${escapeHtml(artwork.filename)}" aria-label="Download generated image">↓</a></div><small class="generated-art-note">Free community workers · Your prompt is sent to AI Horde</small></div>`;
  } catch (error) {
    preview.innerHTML = `<div class="preview-error"><strong>Couldn't make the artwork.</strong><span>${escapeHtml(error.message)}</span></div>`;
  } finally {
    button.disabled = false;
    button.innerHTML = `Make campaign art <span>✦</span>`;
  }
}

async function refreshModelStatus() {
  const textElement = $("#textModelStatus");
  const imageElement = $("#imageModelStatus");
  try {
    const { text, image } = await api("/api/ai/status");
    textElement.textContent = text.message;
    textElement.classList.toggle("model-ready", text.ready);
    textElement.classList.toggle("model-unavailable", !text.ready);
    imageElement.textContent = image.message;
    imageElement.classList.toggle("model-ready", image.ready);
    imageElement.classList.toggle("model-unavailable", !image.ready);
  } catch (error) {
    textElement.textContent = `Couldn't check Ollama: ${error.message}`;
    imageElement.textContent = `Couldn't check AI Horde: ${error.message}`;
    textElement.classList.add("model-unavailable");
    imageElement.classList.add("model-unavailable");
  }
}

function activateAi(prompt) {
  openModal("aiModal");
  if (prompt) window.setTimeout(() => submitAiPrompt(prompt), 100);
  else window.setTimeout(() => $("#aiPrompt").focus(), 180);
}

$("#profileButton").addEventListener("click", openAccount);
$("#authForm").addEventListener("submit", submitAuth);
$$(".auth-tab").forEach((tab) => tab.addEventListener("click", () => {
  state.authMode = tab.dataset.authMode;
  $("#authForm").reset();
  $("#authError").textContent = "";
  renderAuthMode();
}));
$("#logoutButton").addEventListener("click", signOut);
$("#categoryList").addEventListener("click", (event) => {
  const button = event.target.closest("[data-category]");
  if (!button) return;
  state.activeCategory = button.dataset.category;
  state.search = "";
  $("#searchInput").value = "";
  $$(".category-chip").forEach((chip) => chip.classList.toggle("active", chip === button));
  renderProducts();
  $("#productsSection").scrollIntoView({ behavior: "smooth", block: "start" });
});
$("#searchInput").addEventListener("input", (event) => {
  state.search = event.target.value.trim();
  state.activeCategory = "All";
  $$(".category-chip").forEach((chip) => chip.classList.toggle("active", chip.dataset.category === "All"));
  renderProducts();
});
$("#shopFresh").addEventListener("click", () => $("#productsSection").scrollIntoView({ behavior: "smooth" }));
$("#viewAll").addEventListener("click", () => {
  state.activeCategory = "All";
  state.search = "";
  $("#searchInput").value = "";
  $$(".category-chip").forEach((chip) => chip.classList.toggle("active", chip.dataset.category === "All"));
  renderProducts();
});
$("#openCart").addEventListener("click", openDrawer);
$("#checkoutButton").addEventListener("click", checkout);
$("#scrim").addEventListener("click", closeOverlays);
$("#cartItems").addEventListener("click", (event) => {
  if (event.target.closest("[data-close]")) closeOverlays();
});
$$("[data-close]").forEach((button) => button.addEventListener("click", closeOverlays));
$("#openAi").addEventListener("click", () => activateAi());
$("#bannerAskAi").addEventListener("click", () => activateAi());
$$(".suggestion-prompt").forEach((button) => button.addEventListener("click", () => activateAi(button.dataset.prompt)));
$("#aiForm").addEventListener("submit", (event) => {
  event.preventDefault();
  submitAiPrompt();
});
$("#imageForm").addEventListener("submit", generateCampaignImage);
$("#imagePrompt").addEventListener("input", (event) => {
  $("#imageCharCount").textContent = `${event.target.value.length} / 500`;
});
$("#howItWorks").addEventListener("click", () => openModal("infoModal"));
$("#learnAi").addEventListener("click", () => openModal("infoModal"));
$("#architectureLink").addEventListener("click", () => openModal("architectureModal"));
$("#showArchitecture").addEventListener("click", () => openModal("architectureModal"));
$("#locationButton").addEventListener("click", () => showToast("Delivery location is set to Indiranagar for this demo."));
$("#notificationButton").addEventListener("click", async () => {
  if (!state.user) {
    openAccount();
    return;
  }
  try {
    const result = await api("/api/notifications");
    showToast(result.notifications[0]?.message || "You're all caught up. No new updates yet.");
    $("#notificationDot").style.display = "none";
  } catch (error) {
    showToast(error.message);
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeOverlays();
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    $("#searchInput").focus();
  }
});

initialize();
