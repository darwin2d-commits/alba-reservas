import { readFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { abrirAgenda, profesionales, servicios, horario, fechaLocal, Problema } from './agenda.js';

const publicos = new Map([
  ['/', ['index.html', 'text/html']],
  ['/estilos.css', ['estilos.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/alba.svg', ['alba.svg', 'image/svg+xml']]
]);

function responder(res, codigo, datos) {
  res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(datos));
}

async function leer(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new Problema(415, 'Envía los datos en JSON.');
  }
  const partes = [];
  let total = 0;
  for await (const parte of req) {
    total += parte.length;
    if (total > 4096) throw new Problema(413, 'La solicitud es demasiado grande.');
    partes.push(parte);
  }
  try {
    const datos = JSON.parse(Buffer.concat(partes).toString('utf8'));
    if (datos && typeof datos === 'object' && !Array.isArray(datos)) return datos;
  } catch { /* El cliente recibe un error uniforme para todos los JSON inválidos. */ }
  throw new Problema(400, 'Se espera un objeto JSON válido.');
}

export function crearServidor(agenda) {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'");
    try {
      const host = req.headers.host;
      const puerto = req.socket.localPort;
      if (![`127.0.0.1:${puerto}`, `localhost:${puerto}`].includes(host)
          || (req.headers.origin && req.headers.origin !== `http://${host}`)) {
        throw new Problema(403, 'Solo se admiten solicitudes locales.');
      }
      const { pathname, searchParams } = new URL(req.url, `http://${host}`);
      if (req.method === 'GET') {
        if (publicos.has(pathname)) {
          const [archivo, tipo] = publicos.get(pathname);
          const recurso = readFileSync(new URL(archivo, import.meta.url));
          res.writeHead(200, { 'Content-Type': tipo + '; charset=utf-8' });
          return res.end(recurso);
        }
        if (pathname === '/api/catalogo') {
          return responder(res, 200, { profesionales, servicios, horario, hoy: fechaLocal(), demo: agenda.demo });
        }
        if (pathname === '/api/reservas') return responder(res, 200, agenda.dia(searchParams.get('fecha')));
        if (pathname === '/api/mes') return responder(res, 200, agenda.mes(searchParams.get('mes')));
      }
      if (req.method === 'POST' && pathname === '/api/reservas') {
        return responder(res, 201, agenda.crear(await leer(req)));
      }
      const ruta = /^\/api\/reservas\/([1-9]\d{0,14})$/.exec(pathname);
      if (req.method === 'PATCH' && ruta) {
        const datos = await leer(req);
        if (Object.keys(datos).length !== 1) throw new Problema(400, 'Solo se puede modificar el estado.');
        return responder(res, 200, agenda.actualizar(Number(ruta[1]), datos.estado));
      }
      throw new Problema(404, 'Ruta no encontrada.');
    } catch (error) {
      if (error instanceof Problema) return responder(res, error.codigo, { error: error.message });
      if (error.errcode === 5) return responder(res, 503, { error: 'Agenda ocupada. Vuelve a intentarlo.' });
      console.error(error);
      responder(res, 500, { error: 'No se pudo procesar la solicitud.' });
    }
  });
}

if (import.meta.main) {
  const puerto = Number(process.env.PORT || 3210);
  if (!Number.isInteger(puerto) || puerto < 1024 || puerto > 65535) {
    throw new Error('Usa un puerto válido entre 1024 y 65535.');
  }
  const demo = process.argv.includes('--demo');
  mkdirSync(new URL('data/', import.meta.url), { recursive: true });
  const archivo = fileURLToPath(new URL(demo ? 'data/demo.sqlite' : 'data/local.sqlite', import.meta.url));
  const agenda = abrirAgenda(archivo, demo);
  const servidor = crearServidor(agenda);
  servidor.on('close', () => agenda.cerrar());
  servidor.listen(puerto, '127.0.0.1', () => {
    console.log(`Alba · ${demo ? 'Demostración' : 'Agenda local'} · http://127.0.0.1:${puerto}`);
  });
  for (const senal of ['SIGINT', 'SIGTERM']) process.once(senal, () => servidor.close());
}
