# CAMERA FILL

Aplicación web progresiva para preparar listas de reposición y llenar refrigeradores. No es un sistema de inventario: no descuenta existencias ni administra stock.

## Funciones incluidas
- Catálogo de productos con fotografía, nombre, código de barras, categoría y presentación.
- Agregar, editar y eliminar productos.
- Cantidad con +1, -1 o escritura directa.
- Lista de reposición por cámara.
- Marcar productos recogidos individualmente o en grupo.
- Finalizar llenados, incluso con pendientes, y guardar historial.
- Modo local automático.
- Conexión opcional a Supabase para compartir estado entre dispositivos.
- Diseño adaptable a teléfono y computadora; PWA instalable.

## Publicar en GitHub Pages
1. Crea un repositorio llamado `camera-fill` en GitHub.
2. Sube todos los archivos y carpetas de este proyecto a la raíz del repositorio.
3. En GitHub abre **Settings → Pages**.
4. En **Build and deployment**, selecciona **Deploy from a branch**.
5. Selecciona `main` y `/ (root)`, guarda.
6. Espera la publicación y abre la URL que GitHub Pages te muestre.

## Activar sincronización compartida con Supabase
GitHub Pages es alojamiento estático; la sincronización compartida usa Supabase.

1. Crea un proyecto en https://supabase.com/
2. En **SQL Editor**, ejecuta:

```sql
create table if not exists public.camera_fill_state (
  id text primary key,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.camera_fill_state enable row level security;

drop policy if exists "camera_fill_read" on public.camera_fill_state;
create policy "camera_fill_read"
on public.camera_fill_state for select
to anon
using (id = 'shared');

drop policy if exists "camera_fill_insert" on public.camera_fill_state;
create policy "camera_fill_insert"
on public.camera_fill_state for insert
to anon
with check (id = 'shared');

drop policy if exists "camera_fill_update" on public.camera_fill_state;
create policy "camera_fill_update"
on public.camera_fill_state for update
to anon
using (id = 'shared')
with check (id = 'shared');
```

3. En **Project Settings → API** (o **Connect**) copia la Project URL y la clave pública `anon` / `publishable`.
4. Abre CAMERA FILL, pulsa ⚙ y pega esos dos valores.
5. Pulsa **Guardar conexión**. La aplicación inicializará el estado compartido.
6. Repite la configuración con la misma URL y clave en los otros teléfonos.

### Importante sobre privacidad
Esta configuración inicial permite que cualquier persona que tenga la URL de la aplicación y la clave pública pueda leer y modificar el estado compartido. No pongas información confidencial. Para uso interno con control de acceso real, se debe añadir autenticación de empleados y políticas RLS por usuario o equipo antes de desplegarlo en producción.

## Notas de esta primera versión
- Las fotografías se reducen en el navegador y se guardan como datos dentro del estado compartido. Para catálogos muy grandes conviene migrarlas a Supabase Storage.
- La sincronización es periódica y usa un único registro compartido. Es adecuada para una prueba inicial con pocos usuarios; si varios empleados editan simultáneamente el mismo estado, una actualización puede sobrescribir otra. La siguiente iteración debería usar tablas separadas y actualizaciones por operación para concurrencia robusta.
- El escáner de códigos de barras y el inicio de sesión todavía no están implementados. El código se puede escribir manualmente por ahora.
- El historial se guarda en la misma base de datos compartida.
- Si el navegador bloquea el acceso a cámara, selecciona la foto desde la galería.

## Uso
- Pulsa **Agregar producto** para registrar artículos.
- En cada tarjeta usa `+` / `−` o escribe una cantidad.
- El producto aparece en la lista de reposición.
- Pulsa el círculo de la lista para marcarlo recogido.
- **Marcar pendientes** cambia todos los productos entre recogidos y pendientes.
- **Finalizar llenado** abre un resumen; confirmar guarda el historial y crea una lista nueva.
- Haz doble clic sobre el selector de cámara para administrar cámaras.
- Pulsa el estado inferior de sincronización para abrir el historial.
