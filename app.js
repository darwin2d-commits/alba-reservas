const $ = id => document.getElementById(id);
const form = $('formulario');
const campos = form.elements;
const visibles = new Set();
const estados = ['pendiente', 'confirmada', 'atendida'];
let catalogo, fecha, mes, reservas = [], marcas = new Map();
let lista = matchMedia('(max-width: 720px)').matches;
let carga = 0, turno = 0, aviso;
const nombreEstado = valor => valor[0].toUpperCase() + valor.slice(1);
const dos = valor => String(valor).padStart(2, '0');
const hora = valor => dos(Math.floor(valor / 60)) + ':' + dos(valor % 60);
const rango = cita => hora(cita.inicio) + ' – ' + hora(cita.fin);
const servicio = id => catalogo.servicios.find(item => item.id === id);
const profesional = id => catalogo.profesionales.find(item => item.id === id);
const comoFecha = dia => new Date(dia + 'T12:00:00Z');
const textoFecha = (dia, opciones) => nombreEstado(comoFecha(dia).toLocaleDateString('es', {
  timeZone: 'UTC', ...opciones
}));

function crear(tipo, clase = '', texto = '') {
  const el = document.createElement(tipo);
  el.className = clase;
  el.textContent = texto;
  return el;
}

function boton(texto, clase, accion) {
  const el = crear('button', clase, texto);
  el.type = 'button';
  el.addEventListener('click', accion);
  return el;
}

function informar(texto) {
  clearTimeout(aviso);
  $('aviso').textContent = texto;
  aviso = setTimeout(() => { $('aviso').textContent = ''; }, 3600);
}

function error(el, mensaje = '') {
  el.textContent = mensaje;
  el.hidden = !mensaje;
}

async function api(ruta, metodo = 'GET', datos) {
  const respuesta = await fetch('/api/' + ruta, {
    method: metodo,
    headers: datos ? { 'Content-Type': 'application/json' } : {},
    body: datos ? JSON.stringify(datos) : undefined
  });
  const contenido = await respuesta.json();
  if (!respuesta.ok) throw new Error(contenido.error || 'No se pudo completar la acción.');
  return contenido;
}

function avatar(persona) {
  const iniciales = persona.nombre.split(' ').map(p => p[0]).join('');
  const el = crear('span', 'iniciales', iniciales);
  el.setAttribute('aria-hidden', 'true');
  return el;
}

function equipo() {
  for (const persona of catalogo.profesionales) {
    visibles.add(persona.id);
    const etiqueta = crear('label', 'filtro');
    etiqueta.dataset.id = persona.id;
    etiqueta.title = persona.nombre;
    const check = crear('input');
    check.type = 'checkbox';
    check.checked = true;
    check.setAttribute('aria-label', 'Mostrar a ' + persona.nombre);
    check.addEventListener('change', () => {
      if (!check.checked && visibles.size === 1) {
        check.checked = true;
        informar('Debe quedar al menos un profesional visible.');
        return;
      }
      if (check.checked) visibles.add(persona.id);
      else visibles.delete(persona.id);
      dibujar();
    });
    etiqueta.append(avatar(persona), crear('span', 'nombre', persona.nombre), check);
    $('equipo').append(etiqueta);
    campos.profesionalId.add(new Option(persona.nombre, persona.id));
  }
  for (const item of catalogo.servicios) {
    campos.servicioId.add(new Option(`${item.nombre} · ${item.minutos} min`, item.id));
  }
}

function calendario() {
  const primero = comoFecha(mes + '-01');
  $('mes').textContent = textoFecha(mes + '-01', { month: 'long', year: 'numeric' });
  const total = new Date(Date.UTC(primero.getUTCFullYear(), primero.getUTCMonth() + 1, 0)).getUTCDate();
  $('dias').replaceChildren();
  for (let i = 1; i <= total; i++) {
    const valor = mes + '-' + dos(i);
    const el = boton(i, '', () => cargar(valor));
    if (i === 1) el.style.gridColumnStart = (primero.getUTCDay() + 6) % 7 + 1;
    if (marcas.has(valor)) el.classList.add('ocupado');
    if (valor === catalogo.hoy) el.classList.add('hoy');
    if (valor === fecha) el.classList.add('elegido');
    el.setAttribute('aria-pressed', valor === fecha);
    el.setAttribute('aria-label', `${textoFecha(valor, { dateStyle: 'long' })}, ${marcas.get(valor) || 0} reservas`);
    $('dias').append(el);
  }
}

function mover(dias = 0, meses = 0) {
  if (!fecha) return;
  const nueva = comoFecha(fecha);
  if (meses) nueva.setUTCMonth(nueva.getUTCMonth() + meses, 1);
  else nueva.setUTCDate(nueva.getUTCDate() + dias);
  if (nueva.getUTCFullYear() < 1000 || nueva.getUTCFullYear() > 9999) return;
  cargar(nueva.toISOString().slice(0, 10));
}

async function cargar(dia) {
  const id = ++carga;
  const periodo = dia.slice(0, 7);
  try {
    const [turnos, cantidades] = await Promise.all([
      api('reservas?fecha=' + dia), api('mes?mes=' + periodo)
    ]);
    if (carga !== id) return;
    error($('error'));
    fecha = dia;
    mes = periodo;
    reservas = turnos;
    marcas = new Map(cantidades.map(item => [item.fecha, item.cantidad]));
    calendario();
    dibujar();
    $('nueva').disabled = false;
  } catch (e) {
    if (carga === id) error($('error'), 'No se pudo actualizar la agenda. Reintenta con el botón Hoy.');
  }
}

function datosPersona(persona) {
  const el = crear('span', 'persona');
  el.dataset.id = persona.id;
  el.append(avatar(persona), crear('span', '', persona.nombre));
  return el;
}

function datosCita(cita) {
  const estado = crear('span', 'estado ' + cita.estado, nombreEstado(cita.estado));
  const cliente = crear('b', '', cita.cliente);
  const trabajo = crear('span', 'servicio', servicio(cita.servicioId).nombre);
  return { estado, cliente, trabajo };
}

function horario(activas) {
  const { abre, cierra, paso } = catalogo.horario;
  const personas = catalogo.profesionales.filter(item => visibles.has(item.id));
  const rejilla = crear('div', 'rejilla');
  rejilla.style.setProperty('--columnas', personas.length);
  rejilla.style.setProperty('--tramos', (cierra - abre) / paso);
  const esquina = crear('div', 'esquina');
  esquina.innerHTML = '<svg aria-hidden="true"><use href="#reloj"/></svg>';
  rejilla.append(esquina);
  for (const persona of personas) rejilla.append(datosPersona(persona));
  for (let minuto = abre; minuto < cierra; minuto += paso) {
    const linea = 2 + (minuto - abre) / paso;
    const reloj = crear('span', 'hora', minuto % 60 ? '' : hora(minuto));
    reloj.style.gridArea = `${linea} / 1`;
    rejilla.append(reloj);
    personas.forEach((persona, i) => {
      const cita = activas.find(c => c.profesionalId === persona.id && c.inicio <= minuto && c.fin > minuto);
      if (cita && cita.inicio < minuto) return;
      let el;
      if (cita) {
        el = boton('', 'cita', () => detalle(cita));
        el.dataset.id = persona.id;
        const franja = crear('span', 'franja', rango(cita));
        const { cliente, trabajo, estado } = datosCita(cita);
        franja.append(estado);
        el.append(franja, cliente, trabajo);
        el.style.gridArea = `${linea} / ${i + 2} / span ${(cita.fin - cita.inicio) / paso}`;
      } else {
        const cabe = catalogo.servicios.some(item => minuto + item.minutos <= cierra &&
          !activas.some(c => c.profesionalId === persona.id && c.inicio < minuto + item.minutos && c.fin > minuto));
        el = boton('', 'hueco ' + (minuto % 60 ? 'media' : 'entera'), () => nueva(persona.id, minuto));
        el.style.gridArea = `${linea} / ${i + 2}`;
        el.disabled = !cabe;
        el.dataset.texto = cabe ? '+ ' + hora(minuto) : '';
        el.setAttribute('aria-label', `${cabe ? 'Reservar' : 'Sin espacio'} con ${persona.nombre} a las ${hora(minuto)}`);
      }
      rejilla.append(el);
    });
  }
  $('contenido').replaceChildren(rejilla);
}

function listado(citas) {
  $('contenido').replaceChildren();
  if (!citas.length) $('contenido').append(crear('p', 'vacio', 'No hay reservas para esta selección.'));
  for (const cita of citas) {
    const fila = boton('', 'filaLista', () => detalle(cita));
    const { cliente, trabajo, estado } = datosCita(cita);
    const identidad = crear('span', 'identidad');
    identidad.append(cliente, trabajo);
    fila.append(crear('span', '', rango(cita)), identidad, datosPersona(profesional(cita.profesionalId)), estado);
    $('contenido').append(fila);
  }
}

function dibujar() {
  if (!fecha) return;
  const citas = reservas.filter(c => visibles.has(c.profesionalId));
  const activas = citas.filter(c => c.estado !== 'cancelada');
  $('grilla').setAttribute('aria-pressed', !lista);
  $('listado').setAttribute('aria-pressed', lista);
  $('titulo').textContent = textoFecha(fecha, { weekday: 'long', day: 'numeric', month: 'long' });
  const n = activas.length;
  $('resumen').replaceChildren(crear('strong', '', n + (n === 1 ? ' reserva' : ' reservas')));
  for (const estado of estados) {
    const cantidad = activas.filter(c => c.estado === estado).length;
    if (cantidad || estado !== 'atendida') {
      $('resumen').append(crear('span', estado, cantidad + ' ' + estado + (cantidad === 1 ? '' : 's')));
    }
  }
  if (lista) listado(citas);
  else horario(activas);
  $('nota').textContent = lista
    ? 'Las reservas canceladas se conservan en la lista y se excluyen de los totales.'
    : 'Horario de 09:00 a 18:00. Las cancelaciones están disponibles en la vista de lista.';
}

function abrir(titulo, nuevo) {
  error($('problema'));
  $('editorTitulo').textContent = titulo;
  form.hidden = !nuevo;
  $('detalle').hidden = nuevo;
  $('editor').showModal();
}

async function disponibilidad(preferida = campos.hora.value) {
  const id = ++turno;
  const dia = campos.fecha.value;
  const persona = Number(campos.profesionalId.value);
  const { minutos } = servicio(Number(campos.servicioId.value));
  const { abre, cierra, paso } = catalogo.horario;
  campos.hora.replaceChildren();
  $('guardar').disabled = true;
  $('ayuda').textContent = 'Consultando horarios…';
  if (!dia || !campos.fecha.validity.valid) {
    $('ayuda').textContent = 'Selecciona una fecha válida.';
    return;
  }
  try {
    const citas = await api('reservas?fecha=' + dia);
    if (id !== turno) return;
    for (let inicio = abre; inicio + minutos <= cierra; inicio += paso) {
      const ocupada = citas.some(c => c.estado !== 'cancelada' && c.profesionalId === persona
        && c.inicio < inicio + minutos && c.fin > inicio);
      if (!ocupada) {
        const valor = hora(inicio);
        campos.hora.add(new Option(valor, valor, false, valor === preferida));
      }
    }
    const libre = campos.hora.options.length > 0;
    $('guardar').disabled = !libre;
    $('ayuda').textContent = libre ? 'Hora local del estudio. Duración de ' + minutos + ' minutos.'
      : 'No hay espacio para este servicio. Prueba otra fecha o profesional.';
  } catch {
    if (id === turno) $('ayuda').textContent = 'No se pudo comprobar el horario. Vuelve a intentarlo.';
  }
}

function nueva(persona = visibles.values().next().value, minuto = null) {
  form.reset();
  campos.fecha.value = fecha;
  campos.profesionalId.value = persona;
  abrir('Nueva reserva', true);
  campos.cliente.focus();
  disponibilidad(minuto === null ? '' : hora(minuto));
}

form.addEventListener('submit', async evento => {
  evento.preventDefault();
  const datos = Object.fromEntries(new FormData(form));
  datos.profesionalId = Number(datos.profesionalId);
  datos.servicioId = Number(datos.servicioId);
  $('guardar').disabled = true;
  const id = ++turno;
  try {
    await api('reservas', 'POST', datos);
    if (id === turno) $('editor').close();
    visibles.add(datos.profesionalId);
    document.querySelector(`.filtro[data-id="${datos.profesionalId}"] input`).checked = true;
    await cargar(datos.fecha);
    informar('Reserva creada');
  } catch (e) {
    if (id !== turno) return;
    error($('problema'), e.message);
    disponibilidad();
  }
});

function detalle(cita) {
  $('detalle').replaceChildren();
  const datos = [
    ['Estado', nombreEstado(cita.estado)],
    ['Fecha', textoFecha(cita.fecha, { dateStyle: 'long' })],
    ['Hora', rango(cita)],
    ['Servicio', servicio(cita.servicioId).nombre],
    ['Profesional', profesional(cita.profesionalId).nombre]
  ];
  for (const [etiqueta, valor] of datos) {
    const fila = crear('div', 'dato');
    fila.append(crear('span', '', etiqueta), crear('b', '', valor));
    $('detalle').append(fila);
  }
  if (['pendiente', 'confirmada'].includes(cita.estado)) {
    const acciones = crear('div', 'acciones');
    const confirmar = cita.estado === 'pendiente';
    const cambiar = async estado => {
      if (estado === 'cancelada' && !confirm('¿Cancelar la reserva y liberar este horario?')) return;
      for (const b of acciones.children) b.disabled = true;
      try {
        await api('reservas/' + cita.id, 'PATCH', { estado });
        if (acciones.isConnected && form.hidden) $('editor').close();
        informar('Reserva ' + estado);
      } catch (e) {
        if (acciones.isConnected && form.hidden) error($('problema'), e.message);
      }
      await cargar(fecha);
    };
    acciones.append(
      boton(confirmar ? 'Confirmar reserva' : 'Marcar como atendida', 'primario',
        () => cambiar(confirmar ? 'confirmada' : 'atendida')),
      boton('Cancelar reserva', 'peligro', () => cambiar('cancelada'))
    );
    $('detalle').append(acciones);
  }
  abrir(cita.cliente, false);
}

$('salir').onclick = () => $('editor').close();
$('editor').onclose = () => { turno++; };
$('mesPrev').onclick = () => mover(0, -1);
$('mesSig').onclick = () => mover(0, 1);
$('prev').onclick = () => mover(-1);
$('sig').onclick = () => mover(1);
$('nueva').onclick = () => nueva();
$('grilla').onclick = () => { lista = false; dibujar(); };
$('listado').onclick = () => { lista = true; dibujar(); };
for (const campo of [campos.fecha, campos.servicioId, campos.profesionalId]) {
  campo.addEventListener('change', () => disponibilidad());
}

async function iniciar() {
  try {
    catalogo = await api('catalogo');
    $('entorno').textContent = catalogo.demo ? 'Demo' : 'Local';
    $('entorno').title = catalogo.demo ? 'Agenda de demostración con datos ficticios' : 'Agenda local';
    if (!visibles.size) equipo();
    await cargar(catalogo.hoy);
  } catch {
    error($('error'), 'No hay conexión con el servidor. Reintenta con el botón Hoy.');
  }
}
$('hoy').onclick = iniciar;
iniciar();
