const $ = (id) => document.getElementById(id);

const STORAGE_KEY = "cameraFill.v1";
const CONFIG_KEY = "cameraFill.supabase";
const LAST_WRITE_KEY = "cameraFill.lastLocalWrite";

let categories = [];
let catalogLoaded = false;
let activeCategory = "Todos";
let pendingPhoto = "";
let supabaseBusy = false;
let saveTimer;
let cloudInterval;

const defaultState = () => ({
  cameras: ["Cámara Principal"],
  activeCamera: "Cámara Principal",
  products: [],
  sessions: [],
  collection: null,
  current: {
    id: uid(),
    camera: "Selección general",
    items: [],
    startedAt: new Date().toISOString()
  }
});

let state = loadState();
let config = loadConfig();

/* =========================================================
   UTILIDADES
========================================================= */

function uid() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : "id-" + Date.now() + "-" + Math.random().toString(16).slice(2);
}

function normalizeState(data) {
  const base = defaultState();

  if (!data || typeof data !== "object") return base;

  data.cameras = Array.isArray(data.cameras)
    ? data.cameras
    : base.cameras;

  data.products = Array.isArray(data.products)
    ? data.products
    : [];

  data.sessions = Array.isArray(data.sessions)
    ? data.sessions
    : [];

  data.current = data.current && typeof data.current === "object"
    ? data.current
    : base.current;

  data.current.items = Array.isArray(data.current.items)
    ? data.current.items
    : [];

  data.current.id ||= uid();
  data.current.camera ||= "Selección general";
  data.current.startedAt ||= new Date().toISOString();

  data.collection =
    data.collection && typeof data.collection === "object"
      ? data.collection
      : null;

  if (data.collection) {
    data.collection.items = Array.isArray(data.collection.items)
      ? data.collection.items
      : [];

    data.collection.items.forEach(item => {
      item.collected = Boolean(item.collected);
      item.qty = Math.max(0, Number(item.qty) || 0);
    });
  }

  data.activeCamera ||= data.cameras[0] || "Cámara Principal";

  return data;
}

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return normalizeState(saved);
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

function saveLocal() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (error) {
    console.error("Error guardando datos locales:", error);
    toast("Almacenamiento local lleno");
    return false;
  }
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
  return product?.photo || product?.image || defaultPhoto();
}

function itemFor(id) {
  return state.current.items.find(
    item => String(item.productId) === String(id)
  );
}

function productFor(id) {
  return state.products.find(
    product => String(product.id) === String(id)
  );
}

function itemTotal(items = state.current.items) {
  return items.reduce(
    (total, item) => total + Math.max(0, Number(item.qty) || 0),
    0
  );
}

function selectedCount(items = state.current.items) {
  return items.filter(item => Number(item.qty) > 0).length;
}

function collectedCount(items = state.current.items) {
  return items.filter(
    item => Number(item.qty) > 0 && item.collected
  ).length;
}

function pendingCount(items = state.current.items) {
  return selectedCount(items) - collectedCount(items);
}

function isCollecting() {
  return Boolean(state.collection);
}

function getCamera(id) {
  return categories.find(camera => camera.id === id);
}

function getCameraName(id) {
  return getCamera(id)?.name || id || "";
}

/* =========================================================
   CATÁLOGO JSON
========================================================= */

async function loadCatalog() {
  try {
    const response = await fetch("./data/categories.json", {
      cache: "no-cache"
    });

    if (!response.ok) {
      throw new Error("No se pudo cargar data/categories.json");
    }

    const cameraData = await response.json();

    if (!Array.isArray(cameraData)) {
      throw new Error("Formato incorrecto en categories.json");
    }

    categories = cameraData.filter(camera =>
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

          if (!result.ok) {
            console.warn("No se pudo cargar:", camera.folder);
            return [];
          }

          const products = await result.json();

          if (!Array.isArray(products)) {
            console.warn("Catálogo inválido:", camera.folder);
            return [];
          }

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
          console.warn("Error en " + camera.folder, error);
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

      return local
        ? {
            ...product,
            ...local,
            cameraId: product.cameraId,
            cameraName: product.cameraName,
            category: product.cameraId,
            photo: local.photo || local.image || product.photo
          }
        : product;
    });

    const localOnlyProducts = localProducts.filter(
      product => !jsonIds.has(String(product.id))
    );

    state.products = [
      ...mergedProducts,
      ...localOnlyProducts
    ];

    const cameraNames = categories.map(camera => camera.name);

    state.cameras = [
      ...cameraNames,
      ...state.cameras.filter(
        name => !cameraNames.includes(name)
      )
    ];

    if (!state.cameras.includes(state.activeCamera)) {
      state.activeCamera =
        cameraNames[0] || state.cameras[0] || "";
    }

    state = normalizeState(state);
    catalogLoaded = true;

    renderCategoryFilters();
    renderProductCategoryOptions();

    saveLocal();
    render();

    console.log(
      "CAMERA FILL:",
      categories.length,
      "cámaras;",
      state.products.length,
      "productos."
    );

    if (state.collection) {
      openCollection();
    }

  } catch (error) {
    console.error("Error cargando catálogo:", error);
    toast("No se pudo cargar el catálogo JSON");
  }
}

/* =========================================================
   FILTROS INFERIORES
========================================================= */

function renderCategoryFilters() {
  const filters = $("filters");
  if (!filters) return;

  const buttons = [
    `
      <button
        class="filter ${activeCategory === "Todos" ? "active" : ""}"
        data-category="Todos">
        Todos
      </button>
    `,
    ...categories.map(camera => `
      <button
        class="filter ${activeCategory === camera.id ? "active" : ""}"
        data-category="${escapeHtml(camera.id)}">
        ${escapeHtml(camera.name)}
      </button>
    `)
  ];

  filters.innerHTML = buttons.join("");
}

function renderProductCategoryOptions() {
  const select = $("productCategory");
  if (!select) return;

  const previousValue = select.value;

  const options = categories.map(camera => `
    <option value="${escapeHtml(camera.id)}">
      ${escapeHtml(camera.name)}
    </option>
  `);

  const jsonNames = new Set(
    categories.map(camera => camera.name)
  );

  state.cameras
    .filter(name => !jsonNames.has(name))
    .forEach(name => {
      options.push(`
        <option value="${escapeHtml(name)}">
          ${escapeHtml(name)}
        </option>
      `);
    });

  select.innerHTML = options.join("");

  if (
    [...select.options].some(option =>
      option.value === previousValue
    )
  ) {
    select.value = previousValue;
  }
}

/* =========================================================
   RENDER PRINCIPAL
========================================================= */

function render() {
  const productGrid = $("productGrid");
  if (!productGrid) return;

  const search = $("searchInput")?.value.trim().toLowerCase() || "";

  const products = state.products.filter(product => {
    const category = product.cameraId || product.category;

    const categoryMatch =
      activeCategory === "Todos" ||
      category === activeCategory;

    const searchMatch =
      !search ||
      String(product.name || "").toLowerCase().includes(search) ||
      String(product.barcode || "").toLowerCase().includes(search);

    return categoryMatch && searchMatch;
  });

  if ($("productCount")) {
    $("productCount").textContent =
      `${state.products.length} productos`;
  }

  productGrid.innerHTML = products.map(product => {
    const item = itemFor(product.id);
    const qty = item?.qty || 0;
    const disabled = isCollecting() ? "disabled" : "";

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
            ${escapeHtml(
              product.presentation ||
              product.cameraName ||
              getCameraName(product.cameraId) ||
              product.category ||
              ""
            )}
          </span>

        </div>

        <div class="quantity-control">

          <button
            class="qty-btn"
            data-minus="${escapeHtml(product.id)}"
            aria-label="Restar"
            ${disabled}>
            −
          </button>

          <input
            class="qty-input"
            data-qty="${escapeHtml(product.id)}"
            type="number"
            min="0"
            max="99999"
            value="${qty}"
            aria-label="Cantidad"
            ${disabled}>

          <button
            class="qty-btn plus"
            data-plus="${escapeHtml(product.id)}"
            aria-label="Sumar"
            ${disabled}>
            +
          </button>

        </div>

        <div class="product-tools">

          <button
            class="tiny-tool"
            data-edit="${escapeHtml(product.id)}">
            Editar
          </button>

          <button
            class="tiny-tool"
            data-delete="${escapeHtml(product.id)}">
            ×
          </button>

        </div>

      </article>
    `;
  }).join("");

  $("emptyCatalog")?.classList.toggle(
    "hidden",
    products.length !== 0
  );

  productGrid.classList.toggle(
    "hidden",
    products.length === 0
  );

  renderRestockList();
  renderCollectionButton();
  renderSyncStatus();
}

function renderRestockList() {
  const list = $("restockList");
  if (!list) return;

  list.innerHTML = state.current.items
    .filter(item => item.qty > 0)
    .map(item => {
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
              ${escapeHtml(
                product.presentation ||
                product.cameraName ||
                product.category ||
                ""
              )}
            </div>
          </div>

          <div class="restock-qty">
            ${Number(item.qty)} u.
          </div>

        </div>
      `;
    })
    .join("");

  const empty = selectedCount() === 0;

  $("emptyList")?.classList.toggle("hidden", !empty);
  list.classList.toggle("hidden", empty);

  if ($("selectedCount")) {
    $("selectedCount").textContent =
      `${selectedCount()} productos`;
  }

  if ($("totalUnits")) {
    $("totalUnits").textContent = itemTotal();
  }

  if ($("progressText")) {
    $("progressText").textContent = isCollecting()
      ? "Recogida en proceso"
      : "Pendiente de recogida";
  }

  if ($("progressBar")) {
    $("progressBar").style.width =
      isCollecting()
        ? (
            selectedCount(state.collection.items)
              ? collectedCount(state.collection.items) /
                selectedCount(state.collection.items) * 100
              : 0
          ) + "%"
        : "0%";
  }

  if ($("sessionLabel")) {
    $("sessionLabel").textContent = isCollecting()
      ? "Recogida en proceso"
      : "Selección general · Llenado actual";
  }

  if ($("markBtn")) {
    $("markBtn").textContent = isCollecting()
      ? "Continuar recogida"
      : "Revisar lista";
  }

  if ($("finishBtn")) {
    $("finishBtn").textContent = isCollecting()
      ? "Continuar recogida"
      : "Finalizar llenado";
  }
}

function renderCollectionButton() {
  const button = $("finishBtn");
  if (!button) return;

  button.disabled = !isCollecting() && selectedCount() === 0;
}

function renderSyncStatus() {
  const element = $("syncStatus");
  if (!element) return;

  element.textContent = config.url
    ? "● Sincronización configurada"
    : "● Modo local";

  element.classList.toggle("online", Boolean(config.url));
}

/* =========================================================
   CANTIDADES
========================================================= */

function mutate() {
  saveLocal();
  render();
  scheduleCloudSave();
}

function setQty(id, value) {
  if (isCollecting()) {
    toast("Termina la recogida actual primero");
    return;
  }

  const qty = Math.max(
    0,
    Math.min(99999, Math.floor(Number(value) || 0))
  );

  const item = itemFor(id);

  if (qty === 0) {
    state.current.items = state.current.items.filter(
      entry => String(entry.productId) !== String(id)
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
  if (isCollecting()) {
    toast("Termina la recogida actual primero");
    return;
  }

  const item = itemFor(id);
  setQty(id, (item?.qty || 0) + delta);
}

/* =========================================================
   PRODUCTOS Y FOTOGRAFÍAS
========================================================= */

function openDialog(id) {
  const dialog = $(id);
  if (dialog && !dialog.open) dialog.showModal();
}

function closeDialog(id) {
  const dialog = $(id);
  if (dialog?.open) dialog.close();
}

function openProduct(product = null) {
  $("productForm")?.reset();

  $("productId").value = product?.id || "";
  pendingPhoto = product?.photo || product?.image || "";

  $("productDialogTitle").textContent =
    product ? "Editar producto" : "Agregar producto";

  $("photoPreview").src = pendingPhoto || defaultPhoto();

  $("productName").value = product?.name || "";
  $("productBarcode").value = product?.barcode || "";

  const selectedCamera =
    product?.cameraId ||
    product?.category ||
    categories[0]?.id ||
    state.cameras[0] ||
    "";

  renderProductCategoryOptions();

  $("productCategory").value = selectedCamera;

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

        if (!context) {
          reject(new Error("No se pudo procesar la imagen"));
          return;
        }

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
  const camera = getCamera(cameraId);
  const existing = productFor(id);

  const localCameraName = state.cameras.includes(cameraId)
    ? cameraId
    : "";

  const product = {
    ...existing,
    id,
    name: $("productName").value.trim(),
    barcode: $("productBarcode").value.trim(),
    category: cameraId,
    cameraId: camera?.id || cameraId,
    cameraName: camera?.name || localCameraName,
    presentation: $("productPresentation").value.trim(),
    photo: pendingPhoto
  };

  if (!product.name) {
    toast("Escribe el nombre del producto");
    return;
  }

  const index = state.products.findIndex(
    item => String(item.id) === String(id)
  );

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

  if (
    !product ||
    !confirm(`¿Eliminar "${product.name}" del catálogo?`)
  ) return;

  state.products = state.products.filter(
    item => String(item.id) !== String(id)
  );

  state.current.items = state.current.items.filter(
    item => String(item.productId) !== String(id)
  );

  mutate();
  toast("Producto eliminado");
}

/* =========================================================
   LISTA ACTUAL
========================================================= */

function clearList() {
  if (isCollecting()) {
    toast("Termina la recogida actual primero");
    return;
  }

  if (!selectedCount()) {
    toast("La lista ya está vacía");
    return;
  }

  if (!confirm(
    "¿Limpiar la lista actual? Esta acción no se puede deshacer."
  )) return;

  state.current.items = [];

  mutate();
  toast("Lista limpiada");
}

/* =========================================================
   FINALIZAR LLENADO
========================================================= */

function openFinish() {
  if (isCollecting()) {
    openCollection();
    return;
  }

  if (!selectedCount()) {
    toast("Agrega productos antes de finalizar");
    return;
  }

  $("finishProducts").textContent = selectedCount();
  $("finishCollected").textContent = "0";
  $("finishPending").textContent = selectedCount();
  $("finishUnits").textContent = itemTotal();

  $("pendingWarning")?.classList.remove("hidden");

  openDialog("finishDialog");
}

/* =========================================================
   PANTALLA DE RECOGIDA
========================================================= */

function ensureCollectionDialog() {
  let dialog = $("collectionDialog");

  if (dialog) return dialog;

  dialog = document.createElement("dialog");
  dialog.id = "collectionDialog";
  dialog.className = "modal collection-modal";

  dialog.innerHTML = `
    <div class="dialog-head">
      <div>
        <span class="eyebrow">CAMERA FILL</span>
        <h2>Recogida de productos</h2>
        <p id="collectionSubtitle">
          Marca cada producto cuando lo hayas recogido.
        </p>
      </div>

      <button
        type="button"
        class="icon-btn"
        data-collection-close
        aria-label="Cerrar">
        ×
      </button>
    </div>

    <div class="collection-summary">

      <div>
        <span>Productos</span>
        <strong id="collectionTotalUnits">0</strong>
      </div>

      <div>
        <span>Recogidos</span>
        <strong id="collectionCollectedCount">0</strong>
      </div>

      <div>
        <span>Pendientes</span>
        <strong id="collectionPendingCount">0</strong>
      </div>

    </div>

    <div class="collection-progress">
      <div class="progress-track">
        <div id="collectionProgressBar"></div>
      </div>

      <p id="collectionProgressText">0 de 0 productos recogidos</p>
    </div>

    <div id="collectionList" class="collection-list"></div>

    <div class="collection-actions">
      <button
        type="button"
        class="secondary-btn"
        data-collection-close>
        Cerrar por ahora
      </button>

      <button
        type="button"
        class="primary-btn"
        id="completeCollectionBtn">
        Completar recogida
      </button>
    </div>
  `;

  document.body.appendChild(dialog);

  dialog.addEventListener("click", event => {
    if (event.target === dialog) {
      dialog.close();
      return;
    }

    if (event.target.closest("[data-collection-close]")) {
      dialog.close();
    }
  });

  dialog.addEventListener("click", event => {
    const button = event.target.closest("[data-collection-toggle]");

    if (button) {
      toggleCollectionItem(button.dataset.collectionToggle);
    }
  });

  $("completeCollectionBtn").onclick = completeCollection;

  return dialog;
}

function startCollection() {
  if (isCollecting()) {
    openCollection();
    return;
  }

  if (!selectedCount()) {
    toast("No hay productos para recoger");
    return;
  }

  state.collection = {
    id: uid(),
    camera: "Selección general",
    startedAt: new Date().toISOString(),
    items: state.current.items
      .filter(item => Number(item.qty) > 0)
      .map(item => {
        const product = productFor(item.productId);

        return {
          productId: item.productId,
          qty: Number(item.qty),
          collected: false,
          product: product ? { ...product } : {
            id: item.productId,
            name: "Producto no disponible",
            photo: defaultPhoto()
          }
        };
      })
  };

  closeDialog("finishDialog");

  mutate();
  openCollection();

  toast("Lista de recogida preparada");
}

function openCollection() {
  if (!state.collection) return;

  const dialog = ensureCollectionDialog();

  renderCollection();

  if (!dialog.open) dialog.showModal();
}

function renderCollection() {
  if (!state.collection) return;

  const items = state.collection.items;

  const total = selectedCount(items);
  const collected = collectedCount(items);
  const pending = total - collected;

  $("collectionSubtitle").textContent =
    "Marca cada producto cuando lo hayas recogido.";

  $("collectionTotalUnits").textContent = itemTotal(items);
  $("collectionCollectedCount").textContent = collected;
  $("collectionPendingCount").textContent = pending;

  $("collectionProgressText").textContent =
    `${collected} de ${total} productos recogidos`;

  $("collectionProgressBar").style.width =
    (total ? collected / total * 100 : 0) + "%";

  $("collectionList").innerHTML = items.map(item => {
    const product = item.product || productFor(item.productId) || {};
    const done = item.collected;

    return `
      <div class="collection-item ${done ? "done" : ""}">

        <img
          src="${escapeHtml(photoOf(product))}"
          alt=""
          onerror="this.onerror=null;this.src='${defaultPhoto()}'">

        <div class="collection-item-info">
          <strong>${escapeHtml(product.name || "Producto")}</strong>

          <span>
            ${escapeHtml(
              product.presentation ||
              product.cameraName ||
              product.category ||
              ""
            )}
          </span>

          <small>${Number(item.qty)} unidades</small>
        </div>

        <button
          type="button"
          class="collection-check ${done ? "done" : ""}"
          data-collection-toggle="${escapeHtml(item.productId)}"
          aria-label="${done ? "Marcar pendiente" : "Marcar recogido"}">
          ${done ? "✓" : ""}
        </button>

      </div>
    `;
  }).join("");

  const button = $("completeCollectionBtn");

  button.disabled = pending > 0;

  button.textContent = pending > 0
    ? `Faltan ${pending} productos`
    : "Completar recogida";
}

function toggleCollectionItem(id) {
  if (!state.collection) return;

  const item = state.collection.items.find(
    entry => String(entry.productId) === String(id)
  );

  if (!item) return;

  item.collected = !item.collected;

  saveLocal();
  renderCollection();
  render();
  scheduleCloudSave();
}

function completeCollection() {
  if (!state.collection) return;

  const items = state.collection.items;

  const total = selectedCount(items);
  const collected = collectedCount(items);
  const pending = total - collected;

  if (pending > 0) {
    toast(`Todavía faltan ${pending} productos`);
    return;
  }

  const session = {
    id: state.collection.id,
    camera: state.collection.camera || "Selección general",
    startedAt: state.current.startedAt,
    collectionStartedAt: state.collection.startedAt,
    collectionFinishedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    total: itemTotal(items),
    productCount: total,
    collectedCount: collected,
    pendingCount: pending,
    items: items.map(item => ({
      productId: item.productId,
      qty: item.qty,
      collected: item.collected,
      product: item.product ? { ...item.product } : null
    }))
  };

  state.sessions.unshift(session);

  state.collection = null;

  state.current = {
    id: uid(),
    camera: "Selección general",
    items: [],
    startedAt: new Date().toISOString()
  };

  closeDialog("collectionDialog");

  mutate();

  toast("Recogida completada y guardada en historial");
}

/* =========================================================
   HISTORIAL
========================================================= */

function renderHistory() {
  const list = $("historyList");
  if (!list) return;

  if (!state.sessions.length) {
    list.innerHTML = `
      <div class="empty-list">
        <strong>Aún no hay llenados finalizados.</strong>
      </div>
    `;
    return;
  }

  list.innerHTML = state.sessions.map(session => {
    const date = session.finishedAt
      ? new Date(session.finishedAt).toLocaleString("es-GT")
      : "Fecha no disponible";

    return `
      <div class="history-card">

        <strong>${escapeHtml(session.camera || "Selección general")}</strong>

        <p>
          ${escapeHtml(date)}
          · ${Number(session.total || 0)} unidades
        </p>

        <small>
          ${Number(session.collectedCount || 0)}/
          ${Number(session.productCount || 0)}
          productos recogidos
          · ${session.items?.length || 0} líneas
        </small>

      </div>
    `;
  }).join("");
}

/* =========================================================
   ADMINISTRACIÓN DE CÁMARAS
========================================================= */

function renderCameras() {
  const list = $("cameraManageList");
  if (!list) return;

  list.innerHTML = state.cameras.map(camera => `
    <div class="camera-manage-row">

      <span>
        ▣ ${escapeHtml(camera)}
      </span>

      ${state.cameras.length > 1
        ? `
          <button
            class="tiny-tool"
            data-camera-delete="${escapeHtml(camera)}">
            Eliminar
          </button>
        `
        : ""}

    </div>
  `).join("");
}

function switchCamera(name) {
  if (!state.cameras.includes(name)) return;

  state.activeCamera = name;
  mutate();
}

/* =========================================================
   SUPABASE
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

  toast("Conexión guardada. Probando sincronización…");

  cloudLoad(true);
}

function disconnectCloud() {
  config = { url: "", key: "" };

  localStorage.removeItem(CONFIG_KEY);

  if (cloudInterval) clearInterval(cloudInterval);

  closeDialog("settingsDialog");

  renderSyncStatus();

  toast("Modo local activado");
}

async function cloudRequest(method = "GET", body = null) {
  const url =
    config.url + "/rest/v1/camera_fill_state?id=eq.shared";

  const response = await fetch(url, {
    method,
    headers: {
      apikey: config.key,
      Authorization: "Bearer " + config.key,
      "Content-Type": "application/json",
      Prefer: method === "POST"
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
  if (!config.url || supabaseBusy) return;

  try {
    const rows = await cloudRequest();

    if (rows && rows[0]?.payload) {
      const localTime = Number(
        localStorage.getItem(LAST_WRITE_KEY) || 0
      );

      const remoteTime = rows[0].updated_at
        ? new Date(rows[0].updated_at).getTime()
        : 0;

      if (remoteTime > localTime) {
        state = normalizeState(rows[0].payload);

        saveLocal();

        renderCategoryFilters();
        renderProductCategoryOptions();
        render();

        if (state.collection) {
          openCollection();
        }

        if (showToast) {
          toast("Datos compartidos cargados");
        }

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
    console.error("Supabase:", error);

    if ($("syncStatus")) {
      $("syncStatus").textContent = "● Error de conexión";
      $("syncStatus").classList.remove("online");
    }

    if (showToast) {
      alert(
        "No se pudo conectar con Supabase.\n\n" +
        "Revisa la URL, la clave y la configuración de la tabla.\n\n" +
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
          apikey: config.key,
          Authorization: "Bearer " + config.key,
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates,return=minimal"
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
      LAST_WRITE_KEY,
      String(Date.now())
    );

    renderSyncStatus();

  } catch (error) {
    console.error("Error de sincronización:", error);

    if ($("syncStatus")) {
      $("syncStatus").textContent = "● Sin conexión";
      $("syncStatus").classList.remove("online");
    }

  } finally {
    supabaseBusy = false;
  }
}

function scheduleCloudSave() {
  try {
    localStorage.setItem(LAST_WRITE_KEY, String(Date.now()));
  } catch {}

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

  $("searchInput").oninput = render;

  $("filters").onclick = event => {
    const button = event.target.closest("[data-category]");
    if (!button) return;

    activeCategory = button.dataset.category;

    renderCategoryFilters();
    render();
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
      setQty(
        event.target.dataset.qty,
        event.target.value
      );
    }
  };

  $("productGrid").onkeydown = event => {
    if (
      event.key === "Enter" &&
      event.target.dataset.qty
    ) {
      event.target.blur();
    }
  };

  $("clearBtn").onclick = clearList;

  $("markBtn").onclick = () => {
    if (isCollecting()) {
      openCollection();
    } else {
      openFinish();
    }
  };

  $("finishBtn").onclick = openFinish;

  $("confirmFinish").onclick = startCollection;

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
    renderProductCategoryOptions();

    toast("Cámara agregada");
  };

  $("cameraManageList").onclick = event => {
    const button = event.target.closest("[data-camera-delete]");
    if (!button) return;

    const name = button.dataset.cameraDelete;

    if (state.cameras.length < 2) return;

    if (!confirm("¿Eliminar la cámara " + name + "?")) return;

    state.cameras = state.cameras.filter(
      camera => camera !== name
    );

    if (state.activeCamera === name) {
      state.activeCamera = state.cameras[0];
    }

    mutate();

    renderCameras();
    renderProductCategoryOptions();

    toast("Cámara eliminada");
  };

  $("footer")?.addEventListener("dblclick", () => {
    renderHistory();
    openDialog("historyDialog");
  });

  document.querySelector(".footer")?.addEventListener("click", event => {
    if (event.target.closest(".sync-status")) {
      renderHistory();
      openDialog("historyDialog");
    }
  });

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

  render();

  await loadCatalog();

  if (config.url) {
    cloudLoad();

    cloudInterval = setInterval(() => {
      cloudLoad(false);
    }, 12000);
  }

  if (
    "serviceWorker" in navigator &&
    location.protocol.startsWith("http")
  ) {
    navigator.serviceWorker
      .register("./service-worker.js")
      .catch(error => {
        console.warn("Service Worker:", error);
      });
  }
}

init();
