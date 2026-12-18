# Urmet

Controle sus interfonos **Urmet CallMe** desde Gladys: sepa cuándo llaman a la placa de calle y abra la puerta o el portón desde Gladys, un panel o una escena.

La integración usa el mismo servicio en línea que la aplicación **CallMe** de Urmet (la nube de Urmet). No está publicada ni respaldada por Urmet.

## Requisitos

- Un interfono Urmet vinculado a la aplicación **CallMe** (Ipercom, o un 2Voice 1760 actualizado), que ya funciona en su teléfono.
- El correo y la contraseña de su cuenta CallMe.
- Para recibir los timbres: el desvío de llamadas activado en su monitor interior (modo «remoto»), como para recibir las llamadas en la aplicación.

## Instalación

1. En Gladys, abra **Integraciones** y luego la tienda de integraciones externas.
2. Busque **Urmet** y haga clic en **Instalar**.
3. Espere a que arranque el contenedor: la integración aparece en la lista.

## Configuración

En la pestaña **Configuración** de la integración:

- **Correo electrónico** y **Contraseña**: los de su cuenta Urmet CallMe;
- **Escuchar el timbre**: informa de los timbres de las placas de calle (activado por defecto). Gladys nunca contesta: sus teléfonos siguen sonando como siempre;
- **Intervalo de actualización**: frecuencia de lectura de la nube de Urmet (nombres de los interfonos, cortes de corriente), 10 minutos por defecto.

Guarde: la integración se conecta y muestra su estado. El botón **Probar la conexión** indica cuántos interfonos y entradas se han encontrado.

## Dispositivos

Cada interfono (cada vivienda de su cuenta) aparece en la pestaña **Descubrimiento** con el nombre «Urmet …». Añádalo para obtener:

- un **timbre**, que pasa a 1 cuando llaman y vuelve a 0 unos segundos después;
- un **pulsador** por cada puerta y portón que su vivienda puede abrir. Una pulsación abre el cerradero (no hay estado abierto/cerrado que leer).

Una insignia «cloud» indica que el enlace con Urmet funciona; pasa a «inaccesible» si el enlace se corta y muestra un punto naranja cuando Urmet informa de un corte de la alimentación principal del interfono.

## Escenas y paneles

**Disparadores de escena**

- **Timbre del interfono**: alguien ha llamado. Filtro posible por interfono. Variables: nombre del interfono, llamante, placa de calle.
- **Cambio de la alimentación del interfono**: Urmet informa de un corte de corriente o de su fin. Filtros: interfono, tipo de cambio.

**Acciones de escena**

- **Abrir una puerta del interfono**: elija el interfono, la puerta o el portón, y la entrada (nombre o número, vacío para la primera). Resultados: `opened` (apertura correcta) y el nombre de la entrada.
- **Actualizar los interfonos Urmet**: lee la nube enseguida. Resultados: conectado, número de interfonos, número de cortes de corriente.

**Widget «Interfonos Urmet»**

Muestra el estado de cada interfono (en línea, corte de corriente, inaccesible), los últimos timbres y hasta cuatro botones de apertura (se pide una confirmación antes de abrir). Un ajuste permite limitarlo a un solo interfono.

## Limitaciones

- Todo pasa por la nube de Urmet: sin Internet, ni timbre ni apertura.
- El vídeo de las cámaras y la conversación no son compatibles.
- Los interfonos 2Voice que no pueden abrir por mensaje (firmware antiguo, modelos 1083) solo tienen el timbre.

## Ayuda

¿Una pregunta o un problema? Pregunte en el [foro de la comunidad Gladys](https://community.gladysassistant.com) o abra una issue en el [repositorio de GitHub](https://github.com/prohand/gladys-urmet/issues).
