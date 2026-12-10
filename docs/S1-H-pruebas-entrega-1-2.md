# S1-H — Pruebas manuales, Entrega 1.2 "Agente vigilante"

Pruebas en `mia-dev` (no en producción). Todo lo que se aprueba durante estas pruebas queda en el catálogo de `mia-dev` de verdad — si algo sale mal, se puede corregir a mano o rechazar, nunca hay que borrar nada.

1. **Fuentes.** En `/admin/vigilante` → pestaña "Fuentes": agrega una fuente tipo "Página pública" a un benefactor real con una URL que sepas que tiene beneficios (ej. una página de convenios). Agrega una segunda fuente tipo "Documento cargado" subiendo un PDF cualquiera, marcando "Público". Verifica que ambas aparecen en la tabla de abajo, y que el botón "Inactivar"/"Activar" cambia su estado.

2. **Probar revisión (primera vez, sin perfil previo).** En la pestaña "Revisiones", busca el benefactor de la fuente que acabas de agregar y da clic en "Probar revisión". Espera (puede tardar uno o dos minutos). Refresca la página y verifica que aparece una fila nueva en el historial con estado `completada`, con al menos 1 fuente revisada y un costo mayor a $0 pero bien por debajo de $0.50.

3. **Propuestas pendientes.** Ve a la pestaña "Propuestas pendientes" — debería haber una o más propuestas tipo `nuevo` (si la fuente tenía beneficios que no estaban en el catálogo). Revisa que cada una muestra la confianza y la razón.
   - Aprueba una propuesta de confianza alta tal cual — verifica que el beneficio aparece en `/admin` (Catálogo) como nuevo, activo.
   - En otra, usa "Corregir" para cambiar un campo (ej. la categoría) antes de aprobar — verifica que el beneficio queda con el valor corregido, no con el original.
   - Rechaza una tercera — verifica que no se crea ningún beneficio ni cambio.

4. **Repetir la misma revisión sin cambios.** Da clic en "Probar revisión" otra vez sobre el mismo benefactor, sin haber cambiado nada en la fuente. Verifica que esta corrida es mucho más rápida y su costo es $0 o casi $0 (no debería volver a llamar a la IA si el contenido no cambió).

5. **"Ver condiciones oficiales" y "Verificado el".** Abre en la app (o vía `/api/mia`, el endpoint de detalle) el beneficio que aprobaste en el punto 3. Confirma que trae una fecha de verificación reciente y, si la fuente era un documento público, que el enlace a condiciones oficiales funciona (abre el PDF).

6. **Categorías MIA.** En la pestaña "Categorías MIA", revisa la lista de comercios en "Otros". Reclasifica uno a una categoría real y confirma que queda registrada la fecha de reclasificación en la tabla.

7. **Tope de costo (opcional, solo si quieres forzarlo).** No hay una forma sencilla de forzar el tope de $0.50 con datos reales pequeños — se puede dar por verificado con la revisión del lector de código (ya quedó documentado en `DI-TECH-002 v2` cómo se calcula). Si en el futuro un benefactor muy grande se acerca al tope, buscar en "Revisiones" una corrida con estado `detenida_por_costo`.

8. **Informe de vigencia por categoría.** Entra a `/admin/informes/vigencia-categoria`. Verifica que carga una tabla agrupada por benefactor, que el botón "Descargar CSV" baja un archivo que abre bien en Excel, y que "Imprimir / Guardar como PDF" abre el diálogo de impresión del navegador sin el menú ni los botones (deben desaparecer en la vista de impresión).

9. **Propuesta `por_vencer` (si hay algún beneficio por vencer en los próximos 30 días).** Si alguna revisión genera una propuesta `por_vencer`, apruébala y confirma en `/admin/tasks` que aparece una tarea nueva de seguimiento — y que el beneficio en sí **no cambió** (la fecha de vencimiento sigue igual hasta que la fuente confirme una nueva).
