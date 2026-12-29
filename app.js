const $ = (id) => document.getElementById(id);

const STORAGE_KEY = "cameraFill.v1";
const CONFIG_KEY = "cameraFill.supabase";

let categories = [];
let catalogLoaded = false;

const defaultState = () => ({
  cameras: ["Cámara Principal"],
  activeCamera: "Cámara Principal",
  products: [],
  sessions: [],
  current: {
    id: uid(),
    camera: "Cámara Principal",
    items: [],
    startedAt: new Date().toISOString()
  }
});

let state = loadState();
let config = loadConfig();
let activeCategory = "Todos";
let pendingPhoto = "";
let supabaseBusy = false;
let saveTimer;

/* =========================================================
   UTILIDADES Y ALMACENAMIENTO
========================================================= */

function uid() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : "id-" + Date.now() + "-" + Math.random().toString(16).slice(2);
}

function loadState() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || defaultState();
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
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function toast(msg) {
  const t = $("toast");
  if (!t) return;

  t.textContent = msg;
  t.classList.add("show");

  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), 2400);
}

function escapeHtml(s = "") {
  return String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function itemFor(id) {
  return state.current.items.find(x => x.productId === id);
}

function productFor(id) {
  return state.products.find(x => x.id === id);
}

function itemTotal() {
  return state.current.items.reduce(
    (a, x) => a + Math.max(0, Number(x.qty) || 0),
    0
  );
}

function selectedCount() {
  return state.current.items.filter(x => x.qty > 0).length;
}

function collectedCount() {
  return state.current.items.filter(
    x => x.qty > 0 && x.collected
  ).length;
}

function defaultPhoto() {
  return "assets/camera-fill-icon.png";
}

function photoOf(p) {
  return p.photo || p.image || defaultPhoto();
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
          const response = await fetch("./" + camera.folder, {
            cache: "no-cache"
          });

          if (!response.ok) {
            console.warn("No se pudo cargar:", camera.folder);
            return [];
          }

          const products = await response.json();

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

    const localProducts = Array.isArray(state.products)
      ? state.products
      : [];

    const localById = new Map(
      localProducts.map(product => [
        String(product.id),
        product
      ])
    );

    const jsonIds = new Set(
      jsonProducts.map(product => String(product.id))
    );

    /*
      Los productos del JSON mantienen su cámara.
      Los datos locales conservan modificaciones anteriores.
    */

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

    /*
      Los productos locales que no estén en los JSON
      también se conservan.
    */

    const localOnlyProducts = localProducts.filter(
      product => !jsonIds.has(String(product.id))
    );

    state.products = [
      ...mergedProducts,
      ...localOnlyProducts
    ];

    /*
      Cargar cámaras activas desde categories.json.
      Se conservan las cámaras locales adicionales.
    */

    const cameraNames = categories.map(camera => camera.name);

    state.cameras = [
      ...cameraNames,
      ...state.cameras.filter(name => !cameraNames.includes(name))
    ];

    if (!state.cameras.includes(state.activeCamera)) {
      state.activeCamera =
        cameraNames[0] || state.cameras[0] || "";
    }

    if (!state.current || typeof state.current !== "object") {
      state.current = {
        id: uid(),
        camera: state.activeCamera,
        items: [],
        startedAt: new Date().toISOString()
      };
    }

    if (!Array.isArray(state.current.items)) {
      state.current.items = [];
    }

    if (
      !state.current.camera ||
      !state.cameras.includes(state.current.camera)
    ) {
      state.current.camera = state.activeCamera;
    }

    if (!Array.isArray(state.sessions)) {
      state.sessions = [];
    }

    catalogLoaded = true;

    renderCategoryFilters();
    renderProductCategoryOptions();

    saveLocal();
    render();

    console.log(
      "CAMERA FILL: catálogo cargado.",
      categories.length,
      "cámaras;",
      state.products.length,
      "productos."
    );

  } catch (error) {
    console.error("Error cargando catálogo:", error);
    toast("No se pudo cargar el catálogo JSON");
  }
}

/* =========================================================
   FILTROS DE CÁMARAS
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

/* =========================================================
   RENDER PRINCIPAL
========================================================= */

function render() {
  if (!$("cameraSelect")) return;

  $("cameraSelect").innerHTML = state.cameras.map(camera => `
    <option value="${escapeHtml(camera)}"
      ${camera === state.activeCamera ? "selected" : ""}>
      ${escapeHtml(camera)}
    </option>
  `).join("");

  $("productCount").textContent =
    `${state.products.length} productos`;

  const q = $("searchInput").value.trim().toLowerCase();

  const products = state.products.filter(product => {
    const productCategory = product.cameraId || product.category;

    const categoryMatch =
      activeCategory === "Todos" ||
      productCategory === activeCategory;

    const searchMatch =
      !q ||
      String(product.name || "").toLowerCase().includes(q) ||
      String(product.barcode || "").toLowerCase().includes(q);

    return categoryMatch && searchMatch;
  });

  $("productGrid").innerHTML = products.map(product => {
    const it = itemFor(product.id);
    const qty = it?.qty || 0;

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
              product.category ||
              ""
            )}
          </span>
        </div>

        <div class="quantity-control">

          <button
            class="qty-btn"
            data-minus="${escapeHtml(product.id)}"
            aria-label="Restar">
            −
          </button>

          <input
            class="qty-input"
            data-qty="${escapeHtml(product.id)}"
            type="number"
            min="0"
            max="99999"
            value="${qty}"
            aria-label="Cantidad">

          <button
            class="qty-btn plus"
            data-plus="${escapeHtml(product.id)}"
            aria-label="Sumar">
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

  $("emptyCatalog").classList.toggle(
    "hidden",
    products.length !== 0
  );

  $("productGrid").classList.toggle(
    "hidden",
    products.length === 0
  );

  $("restockList").innerHTML = state.current.items
    .filter(item => item.qty > 0)
    .map(item => {
      const product = productFor(item.productId);
      if (!product) return "";

      return `
        <div class="restock-row ${item.collected ? "done" : ""}">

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
            ${item.qty} u.
          </div>

          <button
            class="collected-toggle ${item.collected ? "done" : ""}"
            data-collected="${escapeHtml(product.id)}"
            title="${item.collected ? "Marcar pendiente" : "Marcar recogido"}">
            ${item.collected ? "✓" : ""}
          </button>

        </div>
      `;
    })
    .join("");

  const empty = selectedCount() === 0;

  $("emptyList").classList.toggle("hidden", !empty);
  $("restockList").classList.toggle("hidden", empty);

  $("selectedCount").textContent =
    `${selectedCount()} productos`;

  $("totalUnits").textContent = itemTotal();

  $("progressText").textContent =
    `${collectedCount()} de ${selectedCount()}`;

  $("progressBar").style.width =
    (selectedCount()
      ? collectedCount() / selectedCount() * 100
      : 0) + "%";

  $("sessionLabel").textContent =
    state.current.camera + " · Llenado actual";

  $("markBtn").textContent =
    state.current.items.some(
      x => x.qty > 0 && !x.collected
    )
      ? "✓ Marcar pendientes"
      : "✓ Todo recogido";

  $("syncStatus").textContent = config.url
    ? "● Sincronización configurada"
    : "● Modo local";

  $("syncStatus").classList.toggle("online", !!config.url);
}

/* =========================================================
   MODIFICACIONES Y CANTIDADES
========================================================= */

function mutate() {
  saveLocal();
  render();
  scheduleCloudSave();
}

function setQty(id, value) {
  const qty = Math.max(
    0,
    Math.min(99999, Math.floor(Number(value) || 0))
  );

  const it = itemFor(id);

  if (qty === 0) {
    state.current.items = state.current.items.filter(
      x => x.productId !== id
    );
  } else if (it) {
    it.qty = qty;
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
  const it = itemFor(id);
  setQty(id, (it?.qty || 0) + delta);
}

/* =========================================================
   PRODUCTOS Y FOTOGRAFÍAS
========================================================= */

function openDialog(id) {
  $(id).showModal();
}

function closeDialog(id) {
  $(id).close();
}

function openProduct(p = null) {
  $("productForm").reset();

  $("productId").value = p?.id || "";
  pendingPhoto = p?.photo || p?.image || "";

  $("productDialogTitle").textContent =
    p ? "Editar producto" : "Agregar producto";

  $("photoPreview").src = pendingPhoto || defaultPhoto();

  $("productName").value = p?.name || "";
  $("productBarcode").value = p?.barcode || "";

  const selectedCamera =
    p?.cameraId ||
    p?.category ||
    categories.find(camera =>
      camera.name === state.activeCamera
    )?.id ||
    categories[0]?.id ||
    "";

  $("productCategory").value = selectedCamera;

  $("productPresentation").value =
    p?.presentation || "";

  openDialog("productDialog");
}

function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      const img = new Image();

      img.onload = () => {
        const max = 480;

        const scale = Math.min(
          1,
          max / Math.max(img.width, img.height)
        );

        const canvas = document.createElement("canvas");

        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);

        canvas.getContext("2d").drawImage(
          img,
          0,
          0,
          canvas.width,
          canvas.height
        );

        resolve(canvas.toDataURL("image/jpeg", 0.68));
      };

      img.onerror = reject;
      img.src = reader.result;
    };

    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function saveProduct(e) {
  e.preventDefault();

  const id = $("productId").value || uid();
  const cameraId = $("productCategory").value;
  const camera = categories.find(x => x.id === cameraId);
  const existing = productFor(id);

  const p = {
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

  if (!p.name) return;

  const index = state.products.findIndex(x => x.id === id);

  if (index >= 0) {
    state.products[index] = p;
  } else {
    state.products.push(p);
  }

  closeDialog("productDialog");
  mutate();

  toast(index >= 0
    ? "Producto actualizado"
    : "Producto agregado");
}

function deleteProduct(id) {
  const p = productFor(id);

  if (
    !p ||
    !confirm(`¿Eliminar "${p.name}" del catálogo?`)
  ) return;

  state.products = state.products.filter(x => x.id !== id);

  state.current.items = state.current.items.filter(
    x => x.productId !== id
  );

  mutate();
  toast("Producto eliminado");
}

/* =========================================================
   LISTA DE REPOSICIÓN
========================================================= */

function markCollected(id) {
  const it = itemFor(id);

  if (it) {
    it.collected = !it.collected;
    mutate();

    toast(it.collected
      ? "Producto marcado como recogido"
      : "Producto marcado como pendiente");
  }
}

function markPending() {
  const hasPending = state.current.items.some(
    x => x.qty > 0 && !x.collected
  );

  state.current.items.forEach(x => {
    if (x.qty > 0) x.collected = hasPending;
  });

  mutate();

  toast(hasPending
    ? "Todos marcados como recogidos"
    : "Todos marcados como pendientes");
}

function clearList() {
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
  if (!selectedCount()) {
    toast("Agrega productos antes de finalizar");
    return;
  }

  $("finishProducts").textContent = selectedCount();
  $("finishCollected").textContent = collectedCount();

  $("finishPending").textContent =
    selectedCount() - collectedCount();

  $("finishUnits").textContent = itemTotal();

  $("pendingWarning").classList.toggle(
    "hidden",
    collectedCount() === selectedCount()
  );

  openDialog("finishDialog");
}

function finishSession() {
  const session = {
    ...state.current,
    finishedAt: new Date().toISOString(),
    total: itemTotal(),
    productCount: selectedCount(),
    collectedCount: collectedCount(),
    items: state.current.items.map(x => ({ ...x }))
  };

  state.sessions.unshift(session);

  state.current = {
    id: uid(),
    camera: state.activeCamera,
    items: [],
    startedAt: new Date().toISOString()
  };

  closeDialog("finishDialog");

  mutate();
  toast("Llenado finalizado y guardado en historial");
}

/* =========================================================
   HISTORIAL
========================================================= */

function renderHistory() {
  if (!state.sessions.length) {
    $("historyList").innerHTML = `
      <div class="empty-list">
        <strong>Aún no hay llenados finalizados.</strong>
      </div>
    `;
    return;
  }

  $("historyList").innerHTML = state.sessions.map(s => `
    <div class="history-card">
      <strong>${escapeHtml(s.camera)}</strong>

      <p>
        ${new Date(s.finishedAt).toLocaleString("es-GT")}
        · ${s.total} unidades
      </p>

      <small>
        ${s.collectedCount}/${s.productCount}
        productos recogidos · ${s.items.length} líneas
      </small>
    </div>
  `).join("");
}

/* =========================================================
   ADMINISTRACIÓN DE CÁMARAS
========================================================= */

function renderCameras() {
  $("cameraManageList").innerHTML = state.cameras.map(c => `
    <div class="camera-manage-row">

      <span>
        ▣ ${escapeHtml(c)}
        ${c === state.activeCamera ? "(activa)" : ""}
      </span>

      ${state.cameras.length > 1
        ? `<button class="tiny-tool" data-camera-delete="${escapeHtml(c)}">Eliminar</button>`
        : ""}

    </div>
  `).join("");
}

function switchCamera(name) {
  state.activeCamera = name;
  state.current.camera = name;

  mutate();
  toast("Cámara seleccionada: " + name);
}

/* =========================================================
   SINCRONIZACIÓN SUPABASE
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

  closeDialog("settingsDialog");
  render();

  toast("Modo local activado");
}

async function cloudRequest(method = "GET", body = null) {
  const url =
    config.url + "/rest/v1/camera_fill_state?id=eq.shared";

  const res = await fetch(url, {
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

  if (!res.ok) {
    throw new Error((await res.text()).slice(0, 220));
  }

  return method === "GET" ? res.json() : null;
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

        saveLocal();
        renderCategoryFilters();
        renderProductCategoryOptions();
        render();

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

  } catch (err) {
    $("syncStatus").textContent = "● Error de conexión";
    $("syncStatus").classList.remove("online");

    if (showToast) {
      alert(
        "No se pudo conectar con Supabase. Revisa la URL, la clave y el SQL del README.\n\n" +
        err.message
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

  } catch (e) {
    $("syncStatus").textContent = "● Sin conexión";
    $("syncStatus").classList.remove("online");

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

  $("productPhoto").onchange = async e => {
    const f = e.target.files?.[0];
    if (!f) return;

    try {
      pendingPhoto = await compressImage(f);
      $("photoPreview").src = pendingPhoto;
    } catch {
      toast("No se pudo leer la fotografía");
    }
  };

  $("searchInput").oninput = render;

  $("filters").onclick = e => {
    const b = e.target.closest("[data-category]");
    if (!b) return;

    activeCategory = b.dataset.category;

    document.querySelectorAll(".filter").forEach(x => {
      x.classList.toggle("active", x === b);
    });

    render();
  };

  $("productGrid").onclick = e => {
    const b = e.target.closest("button");
    if (!b) return;

    const id =
      b.dataset.plus ||
      b.dataset.minus ||
      b.dataset.edit ||
      b.dataset.delete;

    if (b.dataset.plus) {
      changeQty(id, 1);
    } else if (b.dataset.minus) {
      changeQty(id, -1);
    } else if (b.dataset.edit) {
      openProduct(productFor(id));
    } else if (b.dataset.delete) {
      deleteProduct(id);
    }
  };

  $("productGrid").onchange = e => {
    if (e.target.dataset.qty) {
      setQty(e.target.dataset.qty, e.target.value);
    }
  };

  $("productGrid").onkeydown = e => {
    if (e.key === "Enter" && e.target.dataset.qty) {
      e.target.blur();
    }
  };

  $("restockList").onclick = e => {
    const b = e.target.closest("[data-collected]");
    if (b) markCollected(b.dataset.collected);
  };

  $("clearBtn").onclick = clearList;
  $("markBtn").onclick = markPending;
  $("finishBtn").onclick = openFinish;
  $("confirmFinish").onclick = finishSession;

  $("cameraSelect").onchange = e => {
    switchCamera(e.target.value);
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

  document.querySelectorAll("[data-close]").forEach(b => {
    b.onclick = () => closeDialog(b.dataset.close);
  });

  $("cameraSelect").ondblclick = () => {
    renderCameras();
    openDialog("cameraDialog");
  };

  $("cameraForm").onsubmit = e => {
    e.preventDefault();

    const n = $("newCameraName").value.trim();

    if (n && !state.cameras.includes(n)) {
      state.cameras.push(n);
      $("newCameraName").value = "";

      mutate();
      renderCameras();
      render();
    }
  };

  $("cameraManageList").onclick = e => {
    const b = e.target.closest("[data-camera-delete]");
    if (!b) return;

    const n = b.dataset.cameraDelete;

    if (state.cameras.length < 2) return;

    if (!confirm("¿Eliminar la cámara " + n + "?")) return;

    state.cameras = state.cameras.filter(x => x !== n);

    if (state.activeCamera === n) {
      state.activeCamera = state.cameras[0];
      state.current.camera = state.activeCamera;
    }

    mutate();
    renderCameras();
    render();
  };

  $("footer")?.addEventListener("dblclick", () => {
    renderHistory();
    openDialog("historyDialog");
  });

  document.querySelector(".footer")?.addEventListener("click", e => {
    if (e.target.closest(".sync-status")) {
      renderHistory();
      openDialog("historyDialog");
    }
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      document.querySelectorAll("dialog[open]").forEach(d => d.close());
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

    setInterval(() => cloudLoad(false), 12000);
  }

  if (
    "serviceWorker" in navigator &&
    location.protocol.startsWith("http")
  ) {
    navigator.serviceWorker
      .register("./service-worker.js")
      .catch(() => {});
  }
}

init();
