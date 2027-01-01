
const $ = (id) => document.getElementById(id);

const STORAGE_KEY = "cameraFill.v1";
const CONFIG_KEY = "cameraFill.supabase";

let categories = [];
let catalogLoaded = false;
let activeCategory = "Todos";
let pendingPhoto = "";
let supabaseBusy = false;
let saveTimer = null;
let collectionMode = false;

const uid = () => crypto.randomUUID
  ? crypto.randomUUID()
  : "id-" + Date.now() + "-" + Math.random().toString(16).slice(2);

const defaultState = () => ({
  cameras: ["Cámara Principal"],
  activeCamera: "Cámara Principal",
  products: [],
  sessions: [],
  current: {
    id: uid(),
    camera: "Cámara Principal",
    items: [],
    startedAt: new Date().toISOString(),
    status: "selection"
  }
});

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!saved || typeof saved !== "object") return defaultState();

    const base = defaultState();

    return {
      ...base,
      ...saved,
      cameras: Array.isArray(saved.cameras) ? saved.cameras : base.cameras,
      products: Array.isArray(saved.products) ? saved.products : [],
      sessions: Array.isArray(saved.sessions) ? saved.sessions : [],
      current: {
        ...base.current,
        ...(saved.current || {}),
        items: Array.isArray(saved.current?.items)
          ? saved.current.items
          : []
      }
    };
  } catch {
    return defaultState();
  }
}

function loadConfig() {
  try {
    return JSON.parse(localStorage.getItem(CONFIG_KEY)) || {
      url: "",
      key: ""
    };
  } catch {
    return { url: "", key: "" };
  }
}

let state = loadState();
let config = loadConfig();

function saveLocal() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function toast(message) {
  const element = $("toast");
  if (!element) return;

  element.textContent = message;
  element.classList.add("show");

  clearTimeout(toast.timer);

  toast.timer = setTimeout(() => {
    element.classList.remove("show");
  }, 2400);
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

function defaultPhoto() {
  return "assets/camera-fill-icon.png";
}

function photoOf(product) {
  return product.photo || product.image || defaultPhoto();
}

function itemFor(id) {
  return state.current.items.find(item =>
    String(item.productId) === String(id)
  );
}

function productFor(id) {
  return state.products.find(product =>
    String(product.id) === String(id)
  );
}

function selectedItems() {
  return state.current.items.filter(item => item.qty > 0);
}

function selectedCount() {
  return selectedItems().length;
}

function itemTotal() {
  return selectedItems().reduce(
    (total, item) => total + Number(item.qty || 0),
    0
  );
}

function collectedCount() {
  return selectedItems().filter(item => item.collected).length;
}

function pendingCount() {
  return selectedCount() - collectedCount();
}

/* =========================================================
   COMPATIBILIDAD Y ESTRUCTURA
========================================================= */

function ensureState() {
  if (!Array.isArray(state.cameras)) state.cameras = [];
  if (!Array.isArray(state.products)) state.products = [];
  if (!Array.isArray(state.sessions)) state.sessions = [];

  if (!state.current || typeof state.current !== "object") {
    state.current = defaultState().current;
  }

  if (!Array.isArray(state.current.items)) {
    state.current.items = [];
  }

  if (!state.current.id) state.current.id = uid();

  if (!state.current.startedAt) {
    state.current.startedAt = new Date().toISOString();
  }

  if (!state.current.status) {
    state.current.status = "selection";
  }

  if (!state.activeCamera) {
    state.activeCamera = state.cameras[0] || "Cámara Principal";
  }

  if (!state.current.camera) {
    state.current.camera = state.activeCamera;
  }

  state.current.items.forEach(item => {
    if (typeof item.collected !== "boolean") {
      item.collected = false;
    }
  });
}

ensureState();

/* =========================================================
   CATÁLOGO JSON
========================================================= */

async function loadCatalog() {
  try {
    const response = await fetch("./data/categories.json", {
      cache: "no-cache"
    });

    if (!response.ok) {
      throw new Error("No se pudo cargar categories.json");
    }

    const data = await response.json();

    if (!Array.isArray(data)) {
      throw new Error("Formato incorrecto en categories.json");
    }

    categories = data.filter(camera =>
      camera &&
      camera.id &&
      camera.name &&
      camera.folder &&
      camera.active !== false
    );

    const results = await Promise.all(
      categories.map(async camera => {
        try {
          const result = await fetch("./" + camera.folder, {
            cache: "no-cache"
          });

          if (!result.ok) return [];

          const products = await result.json();

          if (!Array.isArray(products)) return [];

          return products.map(product => ({
            ...product,
            id: String(product.id || uid()),
            name: product.name || "Producto sin nombre",
            cameraId: camera.id,
            cameraName: camera.name,
            category: camera.id,
            photo: product.image || product.photo || ""
          }));

        } catch (error) {
          console.warn("Error cargando", camera.folder, error);
          return [];
        }
      })
    );

    const jsonProducts = results.flat();
    const localProducts = state.products;

    const localById = new Map(
      localProducts.map(product => [
        String(product.id),
        product
      ])
    );

    const jsonIds = new Set(
      jsonProducts.map(product => String(product.id))
    );

    const mergedProducts = jsonProducts.map(product => {
      const local = localById.get(String(product.id));

      if (!local) return product;

      return {
        ...product,
        ...local,
        cameraId: product.cameraId,
        cameraName: product.cameraName,
        category: product.cameraId,
        photo: local.photo || local.image || product.photo
      };
    });

    const localOnly = localProducts.filter(product =>
      !jsonIds.has(String(product.id))
    );

    state.products = [
      ...mergedProducts,
      ...localOnly
    ];

    const cameraNames = categories.map(camera => camera.name);

    state.cameras = [
      ...cameraNames,
      ...state.cameras.filter(name =>
        !cameraNames.includes(name)
      )
    ];

    if (!state.cameras.includes(state.activeCamera)) {
      state.activeCamera = cameraNames[0] || state.cameras[0];
    }

    if (!state.current.camera) {
      state.current.camera = state.activeCamera;
    }

    catalogLoaded = true;

    renderCategoryFilters();
    renderProductCategoryOptions();

    saveLocal();
    render();

    console.log(
      "CAMERA FILL:",
      categories.length,
      "categorías;",
      state.products.length,
      "productos."
    );

  } catch (error) {
    console.error("Error cargando catálogo:", error);
    toast("No se pudo cargar el catálogo JSON");
  }
}

/* =========================================================
   CATEGORÍAS INFERIORES
========================================================= */

function renderCategoryFilters() {
  const filters = $("filters");
  if (!filters) return;

  const buttons = [
    {
      id: "Todos",
      name: "Todos"
    },
    ...categories.map(camera => ({
      id: camera.id,
      name: camera.name
    }))
  ];

  filters.innerHTML = buttons.map(camera => `
    <button
      class="filter ${activeCategory === camera.id ? "active" : ""}"
      data-category="${escapeHtml(camera.id)}">
      ${escapeHtml(camera.name)}
    </button>
  `).join("");
}

function renderProductCategoryOptions() {
  const select = $("productCategory");
  if (!select) return;

  const currentValue = select.value;

  select.innerHTML = categories.map(camera => `
    <option value="${escapeHtml(camera.id)}">
      ${escapeHtml(camera.name)}
    </option>
  `).join("");

  if (categories.some(camera => camera.id === currentValue)) {
    select.value = currentValue;
  } else {
    select.value = categories[0]?.id || "";
  }
}

function selectCategory(id) {
  activeCategory = id;
  renderCategoryFilters();
  renderProducts();
}

/* =========================================================
   INTERFAZ DE RECOLECCIÓN
========================================================= */

function createCollectionView() {
  if ($("collectionView")) return;

  const main = document.querySelector(".layout");
  if (!main) return;

  const section = document.createElement("section");

  section.id = "collectionView";
  section.className = "collection-view hidden";

  section.innerHTML = `
    <div class="collection-header">
      <button class="secondary-btn" id="backCollectionBtn">
        ← Volver al catálogo
      </button>

      <div class="section-heading">
        <div>
          <h1>Recolección de productos</h1>
          <p>Recoge los artículos de esta lista y marca cada uno al terminar.</p>
        </div>

        <span class="count-pill" id="collectionCount">0 productos</span>
      </div>
    </div>

    <div class="collection-summary">
      <div>
        <span>Unidades solicitadas</span>
        <strong id="collectionUnits">0</strong>
      </div>

      <div>
        <span>Productos recogidos</span>
        <strong id="collectionCollected">0</strong>
      </div>

      <div>
        <span>Pendientes</span>
        <strong id="collectionPending">0</strong>
      </div>
    </div>

    <div class="progress-wrap">
      <div class="progress-label">
        <span>Progreso de recolección</span>
        <b id="collectionProgressText">0 de 0</b>
      </div>

      <div class="progress">
        <i id="collectionProgressBar"></i>
      </div>
    </div>

    <div id="collectionItems" class="collection-items"></div>

    <div class="collection-actions">
      <button class="secondary-btn" id="collectionMarkAllBtn">
        ✓ Marcar todos como recogidos
      </button>

      <button class="finish-btn" id="completeCollectionBtn">
        Finalizar recolección
      </button>
    </div>
  `;

  main.parentNode.insertBefore(section, main);

  $("backCollectionBtn").onclick = backToCatalog;
  $("collectionMarkAllBtn").onclick = markAllCollected;
  $("completeCollectionBtn").onclick = finishCollection;
}

function showCollectionView() {
  createCollectionView();

  collectionMode = true;

  document.querySelector(".layout")?.classList.add("hidden");
  $("collectionView")?.classList.remove("hidden");

  renderCollection();
}

function backToCatalog() {
  if (state.current.status === "collection") {
    if (!confirm(
      "¿Volver a la lista de selección? Se conservará el progreso de recolección."
    )) return;
  }

  collectionMode = false;

  $("collectionView")?.classList.add("hidden");
  document.querySelector(".layout")?.classList.remove("hidden");

  render();
}

function renderCollection() {
  const container = $("collectionItems");
  if (!container) return;

  const items = selectedItems();

  container.innerHTML = items.map(item => {
    const product = productFor(item.productId);
    if (!product) return "";

    return `
      <article class="collection-card ${item.collected ? "done" : ""}">

        <img
          src="${escapeHtml(photoOf(product))}"
          alt="${escapeHtml(product.name)}"
          onerror="this.onerror=null;this.src='${defaultPhoto()}'">

        <div class="collection-info">
          <h3>${escapeHtml(product.name)}</h3>

          <p>
            ${escapeHtml(product.presentation || product.cameraName || "")}
          </p>

          <span>
            Cantidad solicitada: <b>${item.qty}</b>
          </span>

          <strong class="collection-status">
            ${item.collected ? "✓ Recogido" : "Pendiente"}
          </strong>
        </div>

        <button
          class="collection-toggle ${item.collected ? "done" : ""}"
          data-collection-id="${escapeHtml(item.productId)}">
          ${item.collected ? "✓" : "Marcar recogido"}
        </button>

      </article>
    `;
  }).join("");

  $("collectionCount").textContent = `${selectedCount()} productos`;
  $("collectionUnits").textContent = itemTotal();
  $("collectionCollected").textContent = collectedCount();
  $("collectionPending").textContent = pendingCount();

  $("collectionProgressText").textContent =
    `${collectedCount()} de ${selectedCount()}`;

  $("collectionProgressBar").style.width =
    (selectedCount()
      ? collectedCount() / selectedCount() * 100
      : 0) + "%";

  $("collectionMarkAllBtn").textContent =
    pendingCount() > 0
      ? "✓ Marcar todos como recogidos"
      : "↻ Marcar todos como pendientes";

  $("completeCollectionBtn").disabled = selectedCount() === 0;
}

/* =========================================================
   RENDER CATÁLOGO
========================================================= */

function renderProducts() {
  const grid = $("productGrid");
  if (!grid) return;

  const query = $("searchInput")?.value.trim().toLowerCase() || "";

  const products = state.products.filter(product => {
    const category = product.cameraId || product.category;

    const categoryMatch =
      activeCategory === "Todos" ||
      category === activeCategory;

    const searchMatch =
      !query ||
      String(product.name || "").toLowerCase().includes(query) ||
      String(product.barcode || "").toLowerCase().includes(query);

    return categoryMatch && searchMatch;
  });

  grid.innerHTML = products.map(product => {
    const item = itemFor(product.id);
    const qty = item?.qty || 0;

    return `
      <article class="product-card">

        <img
          class="product-photo"
          src="${escapeHtml(photoOf(product))}"
          alt="${escapeHtml(product.name)}"
          onerror="this.onerror=null;this.src='${defaultPhoto()}'">

        <div class="product-info">
          <h3>${escapeHtml(product.name)}</h3>

          <p>
            ${product.barcode
              ? `Código: ${escapeHtml(product.barcode)}`
              : "Sin código registrado"}
          </p>

          <span class="tag">
            ${escapeHtml(product.presentation || product.cameraName || "")}
          </span>
        </div>

        <div class="quantity-control">

          <button
            class="qty-btn"
            data-minus="${escapeHtml(product.id)}">
            −
          </button>

          <input
            class="qty-input"
            data-qty="${escapeHtml(product.id)}"
            type="number"
            min="0"
            max="99999"
            value="${qty}">

          <button
            class="qty-btn plus"
            data-plus="${escapeHtml(product.id)}">
            +
          </button>

        </div>

        <div class="product-tools">
          <button class="tiny-tool" data-edit="${escapeHtml(product.id)}">
            Editar
          </button>

          <button class="tiny-tool" data-delete="${escapeHtml(product.id)}">
            ×
          </button>
        </div>

      </article>
    `;
  }).join("");

  $("productCount").textContent = `${state.products.length} productos`;

  $("emptyCatalog").classList.toggle("hidden", products.length > 0);
  grid.classList.toggle("hidden", products.length === 0);
}

function renderRestockList() {
  const container = $("restockList");
  if (!container) return;

  container.innerHTML = selectedItems().map(item => {
    const product = productFor(item.productId);
    if (!product) return "";

    return `
      <div class="restock-row">

        <img
          src="${escapeHtml(photoOf(product))}"
          alt=""
          onerror="this.onerror=null;this.src='${defaultPhoto()}'">

        <div>
          <div class="restock-name">
            ${escapeHtml(product.name)}
          </div>

          <div class="restock-meta">
            ${escapeHtml(product.presentation || product.cameraName || "")}
          </div>
        </div>

        <div class="restock-qty">
          ${item.qty} u.
        </div>

        <button
          class="remove-item"
          data-remove="${escapeHtml(item.productId)}"
          title="Quitar de la lista">
          ×
        </button>

      </div>
    `;
  }).join("");

  const empty = selectedCount() === 0;

  $("emptyList").classList.toggle("hidden", !empty);
  container.classList.toggle("hidden", empty);

  $("selectedCount").textContent = `${selectedCount()} productos`;
  $("totalUnits").textContent = itemTotal();

  $("progressText").textContent =
    `${selectedCount()} productos seleccionados`;

  $("progressBar").style.width =
    selectedCount() ? "100%" : "0%";

  $("sessionLabel").textContent =
    "Selección de productos";
}

function render() {
  renderProducts();
  renderRestockList();

  const status = $("syncStatus");

  if (status) {
    status.textContent = config.url
      ? "● Sincronización configurada"
      : "● Modo local";

    status.classList.toggle("online", !!config.url);
  }

  if (state.current.status === "collection") {
    showCollectionView();
  }
}

/* =========================================================
   CANTIDADES Y CAMBIOS
========================================================= */

function mutate() {
  saveLocal();
  render();

  if (config.url) scheduleCloudSave();
}

function setQty(id, value) {
  if (state.current.status === "collection") {
    toast("La selección ya está cerrada");
    return;
  }

  const qty = Math.max(
    0,
    Math.min(99999, Math.floor(Number(value) || 0))
  );

  const item = itemFor(id);

  if (qty === 0) {
    state.current.items = state.current.items.filter(x =>
      String(x.productId) !== String(id)
    );
  } else if (item) {
    item.qty = qty;
  } else {
    state.current.items.push({
      productId: id,
      qty,
      collected: false
    });
  }

  mutate();
}

function changeQty(id, delta) {
  const item = itemFor(id);
  setQty(id, (item?.qty || 0) + delta);
}

/* =========================================================
   PRODUCTOS Y FOTOGRAFÍAS
========================================================= */

function openDialog(id) {
  $(id)?.showModal();
}

function closeDialog(id) {
  $(id)?.close();
}

function openProduct(product = null) {
  if (state.current.status === "collection") {
    toast("Finaliza la recolección antes de editar");
    return;
  }

  $("productForm").reset();

  $("productId").value = product?.id || "";
  pendingPhoto = product?.photo || product?.image || "";

  $("productDialogTitle").textContent =
    product ? "Editar producto" : "Agregar producto";

  $("photoPreview").src = pendingPhoto || defaultPhoto();

  $("productName").value = product?.name || "";
  $("productBarcode").value = product?.barcode || "";

  $("productCategory").value =
    product?.cameraId ||
    product?.category ||
    categories[0]?.id ||
    "";

  $("productPresentation").value =
    product?.presentation || "";

  openDialog("productDialog");
}

function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      const image = new Image();

      image.onload = () => {
        const max = 480;

        const scale = Math.min(
          1,
          max / Math.max(image.width, image.height)
        );

        const canvas = document.createElement("canvas");

        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);

        const context = canvas.getContext("2d");

        context.drawImage(
          image,
          0,
          0,
          canvas.width,
          canvas.height
        );

        resolve(canvas.toDataURL("image/jpeg", 0.68));
      };

      image.onerror = reject;
      image.src = reader.result;
    };

    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function saveProduct(event) {
  event.preventDefault();

  const id = $("productId").value || uid();
  const cameraId = $("productCategory").value;

  const camera = categories.find(x => x.id === cameraId);
  const existing = productFor(id);

  const product = {
    ...existing,
    id,
    name: $("productName").value.trim(),
    barcode: $("productBarcode").value.trim(),
    category: cameraId,
    cameraId,
    cameraName: camera?.name || "",
    presentation: $("productPresentation").value.trim(),
    photo: pendingPhoto
  };

  if (!product.name) return;

  const index = state.products.findIndex(x => x.id === id);

  if (index >= 0) {
    state.products[index] = product;
  } else {
    state.products.push(product);
  }

  closeDialog("productDialog");

  mutate();

  toast(index >= 0
    ? "Producto actualizado"
    : "Producto agregado");
}

function deleteProduct(id) {
  const product = productFor(id);

  if (!product) return;

  if (!confirm(`¿Eliminar "${product.name}" del catálogo?`)) {
    return;
  }

  state.products = state.products.filter(x => x.id !== id);

  state.current.items = state.current.items.filter(x =>
    String(x.productId) !== String(id)
  );

  mutate();
  toast("Producto eliminado");
}

/* =========================================================
   LISTA DE REPOSICIÓN
========================================================= */

function removeItem(id) {
  if (state.current.status !== "selection") return;

  state.current.items = state.current.items.filter(x =>
    String(x.productId) !== String(id)
  );

  mutate();
  toast("Producto retirado de la lista");
}

function clearList() {
  if (!selectedCount()) {
    toast("La lista ya está vacía");
    return;
  }

  if (!confirm("¿Limpiar toda la lista actual?")) return;

  state.current.items = [];

  mutate();
  toast("Lista limpiada");
}

/* =========================================================
   FINALIZAR SELECCIÓN
========================================================= */

function openFinish() {
  if (!selectedCount()) {
    toast("Selecciona productos antes de continuar");
    return;
  }

  if (state.current.status === "collection") {
    showCollectionView();
    return;
  }

  $("finishProducts").textContent = selectedCount();
  $("finishCollected").textContent = "0";
  $("finishPending").textContent = selectedCount();
  $("finishUnits").textContent = itemTotal();

  $("pendingWarning").classList.add("hidden");

  $("finishDialogTitle").textContent = "Confirmar selección";

  openDialog("finishDialog");
}

function finishSession() {
  if (!selectedCount()) return;

  state.current.status = "collection";
  state.current.selectionFinishedAt = new Date().toISOString();

  state.current.items.forEach(item => {
    item.collected = false;
  });

  closeDialog("finishDialog");

  mutate();

  showCollectionView();

  toast("Selección finalizada. Comienza la recolección.");
}

/* =========================================================
   RECOLECCIÓN
========================================================= */

function toggleCollected(id) {
  const item = itemFor(id);
  if (!item) return;

  item.collected = !item.collected;

  saveLocal();
  renderCollection();

  if (config.url) scheduleCloudSave();

  toast(item.collected
    ? "Producto recogido"
    : "Producto pendiente");
}

function markAllCollected() {
  const mark = pendingCount() > 0;

  selectedItems().forEach(item => {
    item.collected = mark;
  });

  saveLocal();
  renderCollection();

  if (config.url) scheduleCloudSave();

  toast(mark
    ? "Todos los productos marcados como recogidos"
    : "Todos los productos marcados como pendientes");
}

function finishCollection() {
  if (!selectedCount()) return;

  if (pendingCount() > 0) {
    if (!confirm(
      `Todavía hay ${pendingCount()} productos pendientes. ¿Finalizar de todos modos?`
    )) return;
  } else {
    if (!confirm("¿Confirmar que la recolección ha finalizado?")) {
      return;
    }
  }

  const session = {
    ...state.current,
    finishedAt: new Date().toISOString(),
    total: itemTotal(),
    productCount: selectedCount(),
    collectedCount: collectedCount(),
    items: state.current.items.map(item => ({
      ...item,
      productName: productFor(item.productId)?.name || "Producto eliminado"
    }))
  };

  state.sessions.unshift(session);

  state.current = {
    id: uid(),
    camera: state.activeCamera,
    items: [],
    startedAt: new Date().toISOString(),
    status: "selection"
  };

  collectionMode = false;

  $("collectionView")?.classList.add("hidden");
  document.querySelector(".layout")?.classList.remove("hidden");

  mutate();

  toast("Recolección finalizada y guardada en historial");
}

/* =========================================================
   HISTORIAL
========================================================= */

function renderHistory() {
  const container = $("historyList");
  if (!container) return;

  if (!state.sessions.length) {
    container.innerHTML = `
      <div class="empty-list">
        <strong>Aún no hay registros.</strong>
      </div>
    `;
    return;
  }

  container.innerHTML = state.sessions.map(session => `
    <div class="history-card">

      <strong>${escapeHtml(session.camera || "Sin cámara")}</strong>

      <p>
        ${new Date(session.finishedAt).toLocaleString("es-GT")}
        · ${Number(session.total || 0)} unidades
      </p>

      <small>
        ${Number(session.collectedCount || 0)}/${Number(session.productCount || 0)}
        productos recogidos
        · ${session.items?.length || 0} líneas
      </small>

    </div>
  `).join("");
}

/* =========================================================
   ADMINISTRACIÓN DE CÁMARAS
========================================================= */

function renderCameras() {
  const container = $("cameraManageList");
  if (!container) return;

  container.innerHTML = state.cameras.map(camera => `
    <div class="camera-manage-row">

      <span>
        ▣ ${escapeHtml(camera)}
      </span>

      ${state.cameras.length > 1
        ? `<button class="tiny-tool" data-camera-delete="${escapeHtml(camera)}">Eliminar</button>`
        : ""}

    </div>
  `).join("");
}

/* =========================================================
   SUPABASE: CONSERVADO PARA COMPATIBILIDAD
========================================================= */

function connectCloud() {
  config = {
    url: $("supabaseUrl").value.trim().replace(/\/$/, ""),
    key: $("supabaseKey").value.trim()
  };

  if (!config.url || !config.key) {
    toast("Completa la URL y la clave");
    return;
  }

  localStorage.setItem(CONFIG_KEY, JSON.stringify(config));

  closeDialog("settingsDialog");

  toast("Probando conexión…");
  cloudLoad(true);
}

function disconnectCloud() {
  config = { url: "", key: "" };

  localStorage.removeItem(CONFIG_KEY);

  closeDialog("settingsDialog");

  render();
  toast("Modo local activado");
}

async function cloudRequest(method = "GET", body = null) {
  const url = config.url +
    "/rest/v1/camera_fill_state?id=eq.shared";

  const response = await fetch(url, {
    method,
    headers: {
      "apikey": config.key,
      "Authorization": "Bearer " + config.key,
      "Content-Type": "application/json",
      "Prefer": method === "POST"
        ? "resolution=merge-duplicates,return=minimal"
        : "return=representation"
    },
    body: body ? JSON.stringify(body) : undefined
  });

  if (!response.ok) {
    throw new Error((await response.text()).slice(0, 220));
  }

  return method === "GET" ? response.json() : null;
}

async function cloudLoad(showToast = false) {
  if (!config.url) return;

  try {
    const rows = await cloudRequest();

    if (rows && rows[0]?.payload) {
      const remote = rows[0].payload;

      const localTime = Number(
        localStorage.getItem("cameraFill.lastLocalWrite") || 0
      );

      const remoteTime = Number(
        rows[0].updated_at
          ? new Date(rows[0].updated_at).getTime()
          : 0
      );

      if (remoteTime > localTime) {
        state = remote;
        ensureState();

        saveLocal();
        renderCategoryFilters();
        renderProductCategoryOptions();
        render();

        if (showToast) toast("Datos compartidos cargados");

      } else if (showToast) {
        await cloudSave();
        toast("Datos locales publicados en la nube");
      }

    } else {
      await cloudSave();

      if (showToast) {
        toast("Espacio compartido inicializado");
      }
    }

  } catch (error) {
    console.error(error);

    if ($("syncStatus")) {
      $("syncStatus").textContent = "● Error de conexión";
      $("syncStatus").classList.remove("online");
    }

    if (showToast) {
      alert(
        "No se pudo conectar con Supabase.\n\n" +
        error.message
      );
    }
  }
}

async function cloudSave() {
  if (!config.url || supabaseBusy) return;

  supabaseBusy = true;

  try {
    const response = await fetch(
      config.url + "/rest/v1/camera_fill_state",
      {
        method: "POST",
        headers: {
          "apikey": config.key,
          "Authorization": "Bearer " + config.key,
          "Content-Type": "application/json",
          "Prefer": "resolution=merge-duplicates,return=minimal"
        },
        body: JSON.stringify({
          id: "shared",
          payload: state,
          updated_at: new Date().toISOString()
        })
      }
    );

    if (!response.ok) {
      throw new Error("Error guardando en Supabase");
    }

    localStorage.setItem(
      "cameraFill.lastLocalWrite",
      String(Date.now())
    );

  } catch (error) {
    console.error(error);

    if ($("syncStatus")) {
      $("syncStatus").textContent = "● Sin conexión";
      $("syncStatus").classList.remove("online");
    }

  } finally {
    supabaseBusy = false;
  }
}

function scheduleCloudSave() {
  localStorage.setItem(
    "cameraFill.lastLocalWrite",
    String(Date.now())
  );

  clearTimeout(saveTimer);
  saveTimer = setTimeout(cloudSave, 450);
}

/* =========================================================
   EVENTOS
========================================================= */

function bind() {
  $("addProductBtn").onclick = () => openProduct();
  $("emptyAddBtn").onclick = () => openProduct();

  $("productForm").onsubmit = saveProduct;

  $("productPhoto").onchange = async event => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      pendingPhoto = await compressImage(file);
      $("photoPreview").src = pendingPhoto;
    } catch {
      toast("No se pudo leer la fotografía");
    }
  };

  $("searchInput").oninput = renderProducts;

  $("filters").onclick = event => {
    const button = event.target.closest("[data-category]");
    if (!button) return;

    selectCategory(button.dataset.category);
  };

  $("productGrid").onclick = event => {
    const button = event.target.closest("button");
    if (!button) return;

    const id =
      button.dataset.plus ||
      button.dataset.minus ||
      button.dataset.edit ||
      button.dataset.delete;

    if (button.dataset.plus) {
      changeQty(id, 1);
    } else if (button.dataset.minus) {
      changeQty(id, -1);
    } else if (button.dataset.edit) {
      openProduct(productFor(id));
    } else if (button.dataset.delete) {
      deleteProduct(id);
    }
  };

  $("productGrid").onchange = event => {
    if (event.target.dataset.qty) {
      setQty(event.target.dataset.qty, event.target.value);
    }
  };

  $("restockList").onclick = event => {
    const button = event.target.closest("[data-remove]");
    if (button) removeItem(button.dataset.remove);
  };

  $("clearBtn").onclick = clearList;
  $("markBtn").onclick = openFinish;
  $("finishBtn").onclick = openFinish;
  $("confirmFinish").onclick = finishSession;

  $("collectionView").onclick = event => {
    const button = event.target.closest("[data-collection-id]");
    if (button) {
      toggleCollected(button.dataset.collectionId);
    }
  };

  $("settingsBtn").onclick = () => {
    $("supabaseUrl").value = config.url;
    $("supabaseKey").value = config.key;
    openDialog("settingsDialog");
  };

  $("historyBtn").onclick = () => {
    renderHistory();
    openDialog("historyDialog");
  };

  $("cameraManageBtn").onclick = () => {
    renderCameras();
    openDialog("cameraDialog");
  };

  $("connectBtn").onclick = connectCloud;
  $("disconnectBtn").onclick = disconnectCloud;

  document.querySelectorAll("[data-close]").forEach(button => {
    button.onclick = () => closeDialog(button.dataset.close);
  });

  $("cameraForm").onsubmit = event => {
    event.preventDefault();

    const name = $("newCameraName").value.trim();

    if (!name) return;

    if (state.cameras.includes(name)) {
      toast("Esa cámara ya existe");
      return;
    }

    state.cameras.push(name);

    $("newCameraName").value = "";

    mutate();
    renderCameras();

    toast("Cámara agregada");
  };

  $("cameraManageList").onclick = event => {
    const button = event.target.closest("[data-camera-delete]");
    if (!button) return;

    const name = button.dataset.cameraDelete;

    if (state.cameras.length < 2) return;

    if (!confirm(`¿Eliminar la cámara "${name}"?`)) return;

    state.cameras = state.cameras.filter(x => x !== name);

    if (state.activeCamera === name) {
      state.activeCamera = state.cameras[0];
    }

    mutate();
    renderCameras();
  };

  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      document.querySelectorAll("dialog[open]").forEach(dialog => {
        dialog.close();
      });
    }
  });
}

/* =========================================================
   INICIALIZACIÓN
========================================================= */

async function init() {
  bind();

  createCollectionView();

  render();

  await loadCatalog();

  renderCategoryFilters();
  renderProductCategoryOptions();
  render();

  if (config.url) {
    cloudLoad();

    setInterval(() => {
      cloudLoad(false);
    }, 12000);
  }

  if (
    "serviceWorker" in navigator &&
    location.protocol.startsWith("http")
  ) {
    navigator.serviceWorker
      .register("./service-worker.js")
      .catch(error => console.warn(error));
  }
}

init();
