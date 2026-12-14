# Alba · Agenda de reservas

Alba organiza las citas de un estudio de bienestar con tres profesionales. La agenda permite consultar disponibilidades, registrar turnos y seguir cada reserva desde la solicitud hasta la atención o la cancelación. Incluye un calendario mensual, un horario por profesional y una lista adaptada a pantallas pequeñas.

![Vista de la aplicación con datos de ejemplo](vista.png)

**Tecnologías** · Node.js 24, HTTP, SQLite, JavaScript, HTML y CSS. Sin dependencias externas.

## Probar la agenda

Requiere Node.js 24.2 o posterior. Se comprobó con Node.js 24.19. Desde la carpeta del proyecto, ejecuta

```sh
npm start
```

Abre [http://127.0.0.1:3210](http://127.0.0.1:3210). Esta demostración guarda diez citas ficticias con la fecha del primer arranque en `data/demo.sqlite`. Los cambios se conservan al reiniciar. Para volver a la fecha original, busca el día marcado en el calendario.

1. Selecciona una hora libre o pulsa **Nueva reserva**.
2. Elige servicio y profesional. El selector de hora ofrece turnos en los que cabe el servicio completo.
3. Abre la cita y confírmala. Después podrás marcarla como atendida.
4. Si cancelas una reserva, el horario se libera. La cita continúa visible en la lista.

Para abrir una agenda vacía, detén la demostración con `Ctrl+C` y ejecuta `npm run local`. Se mantienen los mismos profesionales y servicios. Las reservas de este modo se guardan en `data/local.sqlite`. Puedes usar `node server.js --demo` o `node server.js` si prefieres ejecutar Node directamente. La variable de entorno `PORT` permite cambiar el puerto.

## Reglas y concurrencia

- La jornada va de 09:00 a 18:00, con inicios cada 30 minutos. Los servicios duran 60, 90 o 120 minutos. Las fechas representan días del estudio y las horas se almacenan en minutos desde medianoche.
- Cada reserva nace **pendiente**. Se puede confirmar o cancelar. Una reserva **confirmada** se puede atender o cancelar. Los estados **atendida** y **cancelada** son definitivos.
- Para un mismo día y profesional, dos citas se cruzan si `inicioA < finB && finA > inicioB`. Un turno que termina a las 10:00 puede preceder a otro que comienza exactamente a las 10:00.
- SQLite valida los cruces en un disparador durante la inserción. Si dos clientes solicitan el mismo intervalo, solo uno recibe el turno. El cambio de estado compara el valor anterior para detectar actualizaciones concurrentes.

## API HTTP

| Método | Ruta | Resultado |
| --- | --- | --- |
| GET | `/api/catalogo` | Profesionales, servicios, jornada, fecha local y modo de uso |
| GET | `/api/mes?mes=2030-05` | Total por día con citas sin cancelar |
| GET | `/api/reservas?fecha=2030-05-18` | Citas del día, incluidas las canceladas |
| POST | `/api/reservas` | Crea una reserva y responde con 201 |
| PATCH | `/api/reservas/1` | Actualiza el estado de la cita indicada |

Las escrituras aceptan `Content-Type: application/json` y un máximo de 4096 bytes. Ejemplo de creación

```json
{
  "cliente": "Eva Prado",
  "fecha": "2030-05-18",
  "hora": "10:30",
  "profesionalId": 1,
  "servicioId": 2
}
```

Para confirmar, envía `{"estado":"confirmada"}` a la ruta de actualización con el identificador devuelto. Los errores llevan un campo `error`. Los códigos más frecuentes son 400 para datos inválidos, 404 para una cita o ruta inexistente y 409 para un cruce de horarios o una transición incompatible.

## Pruebas

```sh
node --test
```

Las pruebas levantan servidores en puertos locales temporales. Cubren los límites horarios, los solapamientos parciales, el ciclo de estados, la persistencia, el acceso a archivos y una carrera entre dos servidores en hilos independientes sobre el mismo archivo SQLite.

## Alcance

El servidor escucha solo en `127.0.0.1`. Es una aplicación de demostración local, sin autenticación, cifrado de la base ni copias automáticas. Usa nombres ficticios. No la expongas a Internet. Se admiten citas históricas y todos los días siguen el mismo horario. El catálogo se define en `agenda.js`. Cada navegador actualiza los datos al cambiar de fecha, guardar o pulsar **Hoy**.
