# Flor Semanal

Sistema web para registrar la proyección y producción real de flor de dos fincas. La captura conserva la lógica de la planilla original, pero calcula la semana ISO, totales y cumplimiento automáticamente.

## Funciones incluidas

- Dos fincas disponibles desde el selector superior.
- Identificación visual automática: P1 en verde y P2 en azul en todas las secciones.
- Semana ISO actual automática y navegación entre semanas.
- Plantillas fijas para Finca P1 y Finca P2, separadas en Producción 1 y Producción 2 en el orden indicado.
- Bloques y variedades de ambas fincas protegidos contra edición y eliminación, también en el servidor.
- Vista de captura para celular con filas tipo planilla, selector de día y botón de pantalla completa en proyección, temperatura, registro hídrico e inventarios. Al abrir una semana se selecciona el día actual; los demás días se muestran grises y hoy se marca en verde. Proyección se distingue en amarillo y Real en verde claro. El modo ampliado se ajusta al teclado del teléfono para no cerrarse durante la captura.
- Proyección y producción real para lunes a domingo.
- Totales diarios, por producción y por semana en tiempo real; Total arreglos editable por variedad.
- Historial de semanas por finca.
- Las vistas abiertas de producción, temperatura, agua, inventarios, historial y consulta comprueban cambios del servidor cada 15 segundos sin recargar la página; la captura activa y los cambios pendientes de autoguardado no se reemplazan.
- Secciones de **Temperatura** y **Registro hídrico** por finca y semana, con captura diaria adaptable a celular.
- Sección de **Poscosecha** con dos inventarios para P1 (inventario propio y flor que amanece de P2) y uno para P2. El inventario propio de P1 y el de P2 incluyen inventario ramos, flor a granel y de guarde; flor que amanece de P2 solo incluye flor a granel.
- Tres accesos separados: **Producción** (edita proyección, temperatura y agua), **Poscosecha** (edita inventarios) y **Consulta** (ve todos los registros de P1 y P2 sin modificarlos).
- **Informes generales** dentro de Consulta: segunda contraseña y consulta de las tablas externas `public.registros` de P1 y P2, con totales de tallos por fecha, finca y etapa; filtros de bloque, `form` (fin de corte o nacional) y variedades. En Variedad se puede elegir Rojo (solo FREEDOM), Color (todas excepto FREEDOM) o marcar varias variedades concretas. La búsqueda por campo excluye los re-registros. Una tabla resume los tallos por mes, variedad y bloque e incluye plantas y camas editables por fila. P1 trae los valores de la planilla de referencia; P2 puede llenarse en la misma tabla. El coeficiente es producción total ÷ plantas ÷ meses del rango; área = camas × 47,6 m²; flor/m² = producción total ÷ área. Los valores editados se guardan en la base propia del sistema al salir de la casilla. Los registros individuales están plegados y se abren al tocarlos. Las bases externas siguen siendo de solo lectura.
- Captura por fecha para inventario ramos y por mes/día para granel y guarde; tanto granel como guarde cuentan tabacos, y los tallos se calculan con los factores de cada plantilla.
- Promedios semanales de temperatura, humedad y precipitación a partir de los días registrados.
- Consumo de P1 calculado como lectura final menos lectura inicial; consumo de P2 como goteo más cacho. El consumo acumulado en litros por cama usa el consumo m³ × 1000 / número de camas.
- Exportación `.xlsx` de proyección, temperatura, registro hídrico, cada inventario y total mensual de inventarios por finca.
- Total mensual de tallos por finca en Poscosecha, sumando inventario ramos, granel, guarde y FN de todos los inventarios disponibles para esa finca.
- Persistencia PostgreSQL y migración automática al iniciar.
- Modo temporal en memoria cuando no existe `DATABASE_URL`, útil para revisar la interfaz localmente.
- Configuración de salud y despliegue para Railway.

## Ejecutar localmente

```powershell
npm install
npm start
```

Abrir `http://localhost:3000`. Sin una base configurada, los datos duran hasta que se reinicia el servidor.

Para persistencia local, crear `.env` a partir de `.env.example` y colocar la URL de una base PostgreSQL.

El acceso requiere `AUTH_PRODUCTION_PASSWORD`, `AUTH_POSCOSECHA_PASSWORD`, `AUTH_VIEWER_PASSWORD` y `SESSION_SECRET` en `.env`. Las tres contraseñas deben ser distintas y tener al menos 5 caracteres; pueden ser más largas. Una contraseña de 5 caracteres es fácil de adivinar, especialmente si se comparte la página: usa valores no obvios y cámbialos si se divulgan. `SESSION_SECRET` es una clave interna distinta y debe conservar al menos 32 caracteres aleatorios. El archivo `.env` está excluido de Git. Para compartir la consulta, entrega a esas personas la URL desplegada, el tipo de acceso **Consulta** y solo su contraseña. La contraseña de Consulta es compartida: para retirar el acceso de alguien, cámbiala y distribuye la nueva a quienes deban conservarlo.

Para activar **Informes generales**, configura `AUTH_INFORMES_PASSWORD` con una clave distinta de `AUTH_VIEWER_PASSWORD` en Railway (mínimo 5 caracteres). Si falta o no cumple estas condiciones, el sitio sigue funcionando y solo Informes generales queda bloqueado con un mensaje de configuración. La clave adicional se verifica en el servidor y no aparece en el navegador. La variable de Railway no configura el servidor local: para probar esa sección en `localhost`, agrega también la clave a tu `.env` local.

Para conectar los registros externos, agrega en el servicio web de Railway `EXTERNAL_P1_DATABASE_URL` y `EXTERNAL_P2_DATABASE_URL`, cada una como referencia a la `DATABASE_URL` de su servicio PostgreSQL correspondiente. No reemplaces la `DATABASE_URL` principal del sistema. Cada base externa debe contener la tabla `public.registros` con las columnas mostradas en Informes generales. Si falta una referencia, esa finca aparece como no configurada y la otra puede consultarse. Las conexiones externas usan `default_transaction_read_only=on`, solo ejecutan consultas `SELECT` y excluyen `es_reregistro = true`. Para una restricción adicional en PostgreSQL, asigna a estas URLs un usuario con permiso `SELECT` sobre `public.registros` y sin permisos de escritura. Sus tallos se presentan aparte de los valores reales de la planilla; no se suman entre sí. El día de cada escaneo se interpreta en la zona horaria `INVENTORY_TIME_ZONE` (por defecto `America/Bogota`).

## Desplegar en Railway

1. Subir esta carpeta a un repositorio de GitHub.
2. En Railway, crear un proyecto desde ese repositorio.
3. Agregar un servicio **PostgreSQL** al mismo proyecto.
4. En el servicio web, crear una referencia de variable `DATABASE_URL` apuntando a `Postgres.DATABASE_URL` si Railway no la agregó automáticamente. Configurar también las variables de acceso del párrafo anterior, `AUTH_INFORMES_PASSWORD` y `NODE_ENV=production`.
5. Desplegar. El sistema crea las tablas y las dos fincas al arrancar.
6. En **Settings → Networking**, generar el dominio público.

Railway usa `railway.json`, instala las dependencias y ejecuta `npm start`. La ruta `/api/health` confirma si PostgreSQL está conectado.

## Personalizar los nombres de las fincas

Después del primer despliegue se pueden cambiar directamente en PostgreSQL:

```sql
UPDATE farms SET name = 'Nombre finca norte' WHERE code = 'F1';
UPDATE farms SET name = 'Nombre finca sur' WHERE code = 'F2';
```

Los registros se guardan como datos estructurados, no como archivos Excel. Cada Excel se genera bajo demanda a partir de los registros guardados. Los botones de exportación guardan primero los cambios pendientes cuando el acceso permite editar.

Las plantillas de Finca P1 y P2 aparecen automáticamente en las semanas nuevas con cantidades en cero. Al modificar un dato, se autoguarda aproximadamente un segundo después de dejar de escribir; **Guardar semana** sigue disponible para guardar de inmediato. Las semanas que ya tienen registros conservan sus cantidades; ambos formatos muestran siempre las filas oficiales en su orden fijo.

Los registros de temperatura y agua también se autoguardan al modificar un dato; **Guardar registro** permite hacerlo de inmediato. Comparten los datos de la misma finca y semana. El número de camas aparece precargado en 1.523 para P1 y 1.313 para P2 según las planillas de referencia, pero puede modificarse para cada semana. Los días sin medición se dejan vacíos; un cero ingresado sí cuenta para el promedio.

En **Poscosecha**, elige la finca y el tipo de inventario. **Fecha del inventario** identifica la planilla que consultas; **Día de la flor** elige independientemente una de las 31 casillas de esa planilla. Por ejemplo, en una planilla de noviembre puedes editar la flor del día 28 o 29 que pasó de octubre. Los días 1–31 siempre están disponibles en P1 y P2, incluso si el mes del calendario tiene menos días. Al abrir un mes nuevo, el sistema copia todas las casillas del mes anterior al mismo día y sección del nuevo mes, con sus cantidades tal como quedaron; FN también se copia. El mes anterior permanece disponible para consulta. Los inventarios se autoguardan por finca, tipo, año y mes en PostgreSQL; **Guardar inventario** permite hacerlo de inmediato. Las presentaciones sin factor de tallos quedan en «Cantidades sin conversión», sin inventarles un equivalente. En modo demostración, los datos duran hasta reiniciar el servidor.

En ambas fincas, el selector de fecha muestra la fecha actual al abrir la finca. Al elegir una fecha anterior se abre automáticamente, en solo lectura, la copia guardada hasta esa fecha y su total mensual; al volver a hoy aparece la planilla editable. **Día de la flor** sigue siendo independiente y permite revisar las 31 posiciones del cierre seleccionado. Las copias detalladas se conservan desde esta actualización. Los registros históricos anteriores pueden contener solo el total. La tabla mensual conserva las posiciones 1–31 de cada mes.

El cuadro **Total tallos de todos los inventarios** muestra el total actual al seleccionar hoy. Al elegir una fecha anterior, muestra el total mensual guardado al cierre de esa fecha; si no existe un cierre anterior, indica que no hay total guardado.

En **Flor a granel**, la columna **FN** (fin de corte) aparece después del día 31. Sus cantidades son tallos directos: se suman a **Total tallos** sin multiplicarse por el factor de tallos por tabaco ni aumentar **Total tabacos**. En celular, FN tiene una sección propia debajo de la captura diaria.

En celular, **Ver mes completo** abre una tabla de solo lectura con todos los días del inventario, las variedades, FN cuando aplica y los totales. La tabla se desplaza horizontalmente y mantiene visible la variedad; **Captura por día** regresa a la edición. En inventario ramos, la vista mensual muestra tallos convertidos por variedad y día.

El día seleccionado se resalta en la planilla. En celular, el selector muestra las cantidades ingresadas para ese día. FN permanece en su propia columna porque no tiene día de la plantilla.

El total de tallos de P1 suma el **inventario ramos de la fecha consultada** (dato único, sin acumular días anteriores), la flor a granel, la flor de guarde y «Flor que amanece de P2». P2 suma granel y guarde. Los días de flor de granel y guarde se suman dentro de la planilla del mes; FN se agrega como tallos directos. Las cantidades sin factor de conversión quedan fuera del total de tallos y se muestran por separado en el Excel. Los registros antiguos de ramos permanecen disponibles para consulta, pero no aumentan el total actual.
