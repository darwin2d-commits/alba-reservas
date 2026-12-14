import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { abrirAgenda, fechaLocal } from './agenda.js';
import { crearServidor } from './server.js';

async function instancia(archivo, demo) {
  const db = abrirAgenda(archivo, demo);
  const servidor = crearServidor(db);
  servidor.listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  return {
    url: 'http://127.0.0.1:' + servidor.address().port,
    cerrar: async () => {
      const cierre = once(servidor, 'close');
      servidor.close();
      await cierre;
      db.cerrar();
    }
  };
}

function api(base) {
  return async (ruta, metodo = 'GET', datos) => {
    const res = await fetch(base + '/api/' + ruta, {
      method: metodo,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(datos)
    });
    return { codigo: res.status, datos: await res.json() };
  };
}

async function probar(t, demo = false) {
  const servidor = await instancia(':memory:', demo);
  t.after(servidor.cerrar);
  return api(servidor.url);
}

const cita = { cliente: 'Sol', profesionalId: 1, servicioId: 1, hora: '10:00', fecha: '2032-02-29' };
const dia = 'reservas?fecha=' + cita.fecha;

if (!isMainThread) {
  // Una segunda conexión real y otro bucle de eventos compiten por la misma base.
  const otra = await instancia(workerData);
  parentPort.postMessage(otra.url);
  parentPort.once('message', async () => {
    await otra.cerrar();
    parentPort.close();
  });
} else {
  test('catálogo, ejemplo aislado y agenda vacía', async t => {
    const demo = await probar(t, true);
    const local = await probar(t);
    const catalogo = (await demo('catalogo')).datos;
    assert.equal(catalogo.demo, true);
    assert.equal(catalogo.profesionales.length, 3);
    assert.equal(catalogo.servicios.length, 4);
    const hoy = 'reservas?fecha=' + fechaLocal();
    assert.equal((await demo(hoy)).datos.length, 10);
    assert.equal((await local(hoy)).datos.length, 0);
  });

  test('creación, consulta, duración, orden y conteo mensual', async t => {
    const pedir = await probar(t);
    const { codigo, datos } = await pedir('reservas', 'POST', { ...cita, servicioId: 2 });
    assert.equal(codigo, 201);
    assert.equal(datos.estado, 'pendiente');
    assert.equal(datos.fin - datos.inicio, 90);
    await pedir('reservas', 'POST', { ...cita, hora: '09:00' });
    assert.deepEqual((await pedir(dia)).datos.map(c => c.inicio), [540, 600]);
    assert.deepEqual((await pedir('mes?mes=2032-02')).datos, [{ fecha: cita.fecha, cantidad: 2 }]);
  });

  test('impide cruces parciales y totales, admite turnos contiguos u otro profesional', async t => {
    const pedir = await probar(t);
    const crear = datos => pedir('reservas', 'POST', { ...cita, ...datos });
    assert.equal((await crear({ servicioId: 2 })).codigo, 201);
    for (const hora of ['09:30', '10:00', '10:30', '11:00']) {
      assert.equal((await crear({ hora })).codigo, 409);
    }
    assert.equal((await crear({ hora: '09:30', servicioId: 4 })).codigo, 409);
    assert.equal((await crear({ profesionalId: 2 })).codigo, 201);
    assert.equal((await crear({ fecha: '2032-03-01' })).codigo, 201);
    assert.equal((await crear({ hora: '09:00' })).codigo, 201);
    assert.equal((await crear({ hora: '11:30' })).codigo, 201);
  });

  test('cancelar conserva el historial y libera el intervalo, atender lo mantiene ocupado', async t => {
    const pedir = await probar(t);
    const crear = () => pedir('reservas', 'POST', cita);
    const estado = (id, valor) => pedir('reservas/' + id, 'PATCH', { estado: valor });
    await crear();
    assert.equal((await estado(1, 'atendida')).codigo, 409);
    assert.equal((await estado(1, 'confirmada')).codigo, 200);
    assert.equal((await estado(1, 'cancelada')).codigo, 200);
    assert.equal((await estado(1, 'pendiente')).codigo, 409);
    assert.equal((await estado(9, 'cancelada')).codigo, 404);
    assert.equal((await crear()).codigo, 201);
    assert.equal((await estado(2, 'confirmada')).codigo, 200);
    assert.equal((await estado(2, 'atendida')).codigo, 200);
    assert.equal((await estado(2, 'cancelada')).codigo, 409);
    assert.equal((await crear()).codigo, 409);
    assert.equal((await pedir(dia)).datos.length, 2);
    assert.equal((await pedir('mes?mes=2032-02')).datos[0].cantidad, 1);
  });

  test('rechaza fechas imposibles, horarios inválidos e identificadores desconocidos', async t => {
    const pedir = await probar(t);
    for (const entrada of [
      { fecha: '2031-02-29' }, { fecha: '2032-02-30' }, { fecha: null },
      { cliente: '  ' }, { cliente: 'a'.repeat(71) }, { profesionalId: '1' },
      { servicioId: 0 }, { hora: '08:30' }, { hora: '17:30' }, { hora: '11:10' }
    ]) {
      assert.equal((await pedir('reservas', 'POST', { ...cita, ...entrada })).codigo, 400);
    }
    for (const ruta of ['reservas', 'reservas?fecha=2032-15-01', 'mes?mes=2032-00']) {
      assert.equal((await pedir(ruta)).codigo, 400);
    }
    assert.deepEqual((await pedir(dia)).datos, []);
  });

  test('solo sirve los recursos públicos y restringe las escrituras JSON', async t => {
    const servidor = await instancia();
    t.after(servidor.cerrar);
    const recurso = (ruta, opciones) => fetch(servidor.url + ruta, opciones);
    for (const ruta of ['/', '/estilos.css', '/app.js', '/alba.svg']) {
      assert.equal((await recurso(ruta)).status, 200);
    }
    for (const ruta of ['/server.js', '/agenda.js', '/data/local.sqlite']) {
      assert.equal((await recurso(ruta)).status, 404);
    }
    const ruta = '/api/reservas';
    const enviar = body => recurso(ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    assert.equal((await recurso(ruta, { method: 'POST', body: 'x' })).status, 415);
    assert.equal((await enviar('{')).status, 400);
    assert.equal((await enviar('x'.repeat(4500))).status, 413);
    assert.equal((await recurso('/', { headers: { Origin: 'https://otro.test' } })).status, 403);
  });

  test('dos servidores concurrentes en una misma base conceden un solo turno y el dato persiste', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'alba-test-'));
    const archivo = join(dir, 'prueba.sqlite');
    const principal = await instancia(archivo);
    const replica = new Worker(new URL(import.meta.url), { workerData: archivo });
    let cerrada = false;
    try {
      const [url] = await once(replica, 'message');
      const resultados = await Promise.all([principal.url, url].map(base => api(base)('reservas', 'POST', cita)));
      assert.deepEqual(resultados.map(r => r.codigo).sort(), [201, 409]);
      const salida = once(replica, 'exit');
      replica.postMessage('cerrar');
      await salida;
      await principal.cerrar();
      cerrada = true;
      const reabierta = abrirAgenda(archivo);
      try {
        assert.equal(reabierta.dia(cita.fecha).length, 1);
      } finally {
        reabierta.cerrar();
      }
    } finally {
      await replica.terminate();
      if (!cerrada) await principal.cerrar();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
