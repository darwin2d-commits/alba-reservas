import { DatabaseSync } from 'node:sqlite';

export const profesionales = [
  { id: 1, nombre: 'Lucía Vega' },
  { id: 2, nombre: 'Mateo Ruiz' },
  { id: 3, nombre: 'Sara León' }
];
export const servicios = [
  { id: 1, nombre: 'Masaje relajante', minutos: 60 },
  { id: 2, nombre: 'Facial hidratante', minutos: 90 },
  { id: 3, nombre: 'Masaje deportivo', minutos: 60 },
  { id: 4, nombre: 'Ritual de spa', minutos: 120 }
];
export const horario = { abre: 540, cierra: 1080, paso: 30 };
const transiciones = {
  pendiente: ['confirmada', 'cancelada'],
  confirmada: ['atendida', 'cancelada'],
  atendida: [],
  cancelada: []
};

export class Problema extends Error {
  constructor(codigo, mensaje) {
    super(mensaje);
    this.codigo = codigo;
  }
}

export function fechaLocal(instante = new Date()) {
  const offset = instante.getTimezoneOffset() * 60_000;
  return new Date(instante.getTime() - offset).toISOString().slice(0, 10);
}

export function validarFecha(valor) {
  if (typeof valor !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(valor)
      || !Number.isFinite(Date.parse(valor)) || new Date(valor).toISOString().slice(0, 10) !== valor) {
    throw new Problema(400, 'La fecha debe existir y usar el formato AAAA-MM-DD.');
  }
}

function minutos(hora) {
  if (typeof hora !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) {
    throw new Problema(400, 'La hora debe tener el formato HH:MM.');
  }
  return Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3));
}

function validarReserva({ cliente, fecha, hora, profesionalId, servicioId }) {
  if (typeof cliente !== 'string' || !cliente.trim() || cliente.length > 70 || /\p{Cc}/u.test(cliente)) {
    throw new Problema(400, 'Escribe un nombre de entre 1 y 70 caracteres.');
  }
  validarFecha(fecha);
  const servicio = servicios.find(item => item.id === servicioId);
  if (!servicio || !profesionales.some(item => item.id === profesionalId)) {
    throw new Problema(400, 'Selecciona un servicio y un profesional del catálogo.');
  }
  const inicio = minutos(hora);
  const fin = inicio + servicio.minutos;
  if (inicio < horario.abre || inicio % horario.paso || fin > horario.cierra) {
    throw new Problema(400, 'Reserva entre las 09:00 y las 18:00, en intervalos de 30 minutos.');
  }
  return [cliente.trim(), fecha, inicio, fin, profesionalId, servicioId];
}

// Los intervalos son semiabiertos [inicio, fin). Dos turnos pueden compartir el extremo.
// El disparador y el INSERT se ejecutan en la misma operación de escritura de SQLite.
const esquema = `
  PRAGMA busy_timeout = 5000;
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS reservas (
    id INTEGER PRIMARY KEY,
    cliente TEXT NOT NULL CHECK(length(trim(cliente)) BETWEEN 1 AND 70),
    fecha TEXT NOT NULL,
    inicio INTEGER NOT NULL CHECK(inicio >= 540 AND inicio % 30 = 0),
    fin INTEGER NOT NULL CHECK(fin <= 1080 AND fin > inicio AND fin % 30 = 0),
    profesionalId INTEGER NOT NULL,
    servicioId INTEGER NOT NULL,
    estado TEXT NOT NULL DEFAULT 'pendiente'
      CHECK(estado IN ('pendiente','confirmada','atendida','cancelada'))
  ) STRICT;

  CREATE INDEX IF NOT EXISTS agenda ON reservas(fecha, profesionalId, inicio, fin);

  CREATE TRIGGER IF NOT EXISTS evitar_solape
  BEFORE INSERT ON reservas WHEN NEW.estado <> 'cancelada'
  BEGIN
    SELECT RAISE(ABORT, 'HORARIO_OCUPADO') WHERE EXISTS (
      SELECT 1 FROM reservas
      WHERE profesionalId = NEW.profesionalId AND fecha = NEW.fecha
      AND estado <> 'cancelada' AND inicio < NEW.fin AND fin > NEW.inicio
    );
  END;

  CREATE TRIGGER IF NOT EXISTS solo_cambia_estado
  BEFORE UPDATE ON reservas WHEN
    OLD.id <> NEW.id OR OLD.cliente <> NEW.cliente OR OLD.fecha <> NEW.fecha
    OR OLD.inicio <> NEW.inicio OR OLD.fin <> NEW.fin
    OR OLD.profesionalId <> NEW.profesionalId OR OLD.servicioId <> NEW.servicioId
    OR OLD.estado IN ('cancelada','atendida')
    OR (OLD.estado = 'pendiente' AND NEW.estado NOT IN ('confirmada','cancelada'))
    OR (OLD.estado = 'confirmada' AND NEW.estado NOT IN ('atendida','cancelada'))
  BEGIN
    SELECT RAISE(ABORT, 'CAMBIO_INVALIDO');
  END;
`;

const ejemplos = [
  ['Aurora Díaz', '09:00', 1, 1, 'confirmada'],
  ['Luna Prado', '09:30', 2, 2, 'pendiente'],
  ['Nicolás Sol', '09:00', 3, 3, 'confirmada'],
  ['Inés Costa', '10:30', 1, 2, 'pendiente'],
  ['Bruno Cruz', '11:30', 2, 1, 'confirmada'],
  ['Eva Lara', '11:00', 3, 4, 'confirmada'],
  ['Dalia Mora', '13:30', 1, 3, 'confirmada'],
  ['Noé Vidal', '14:00', 2, 4, 'pendiente'],
  ['Clara Ríos', '15:00', 3, 1, 'confirmada'],
  ['Leo Vera', '16:30', 1, 2, 'pendiente']
];

export function abrirAgenda(archivo = ':memory:', demo = false) {
  const db = new DatabaseSync(archivo);
  db.exec(esquema);
  const insertar = db.prepare(`INSERT INTO reservas
    (cliente, fecha, inicio, fin, profesionalId, servicioId, estado)
    VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`);
  const buscar = db.prepare('SELECT * FROM reservas WHERE id = ?');
  const cambiar = db.prepare('UPDATE reservas SET estado = ? WHERE id = ? AND estado = ? RETURNING *');
  const listar = db.prepare('SELECT * FROM reservas WHERE fecha = ? ORDER BY inicio, profesionalId, id');
  const agrupar = db.prepare(`SELECT fecha, count(*) AS cantidad FROM reservas
    WHERE fecha BETWEEN ? AND ? AND estado <> 'cancelada' GROUP BY fecha ORDER BY fecha`);

  if (demo) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!db.prepare('SELECT id FROM reservas LIMIT 1').get()) {
        const fecha = fechaLocal();
        for (const [cliente, hora, profesionalId, servicioId, estado] of ejemplos) {
          const datos = validarReserva({ cliente, hora, fecha, profesionalId, servicioId });
          insertar.get(...datos, estado);
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      db.close();
      throw error;
    }
  }

  return {
    demo,
    dia(fecha) {
      validarFecha(fecha);
      return listar.all(fecha);
    },
    mes(mes) {
      if (typeof mes !== 'string' || !/^\d{4}-\d{2}$/.test(mes)) {
        throw new Problema(400, 'Usa el formato AAAA-MM.');
      }
      validarFecha(mes + '-01');
      return agrupar.all(mes + '-01', mes + '-31');
    },
    crear(datos) {
      try {
        return insertar.get(...validarReserva(datos), 'pendiente');
      } catch (error) {
        if (error.message === 'HORARIO_OCUPADO') {
          throw new Problema(409, 'El profesional ya tiene una reserva en ese horario.');
        }
        throw error;
      }
    },
    actualizar(id, estado) {
      if (typeof estado !== 'string' || !Object.hasOwn(transiciones, estado)) {
        throw new Problema(400, 'Estado desconocido.');
      }
      const actual = buscar.get(id);
      if (!actual) throw new Problema(404, 'La reserva no existe.');
      if (!transiciones[actual.estado].includes(estado)) {
        throw new Problema(409, 'No se puede aplicar ese cambio al estado actual.');
      }
      // Comparación optimista para no sobrescribir un cambio realizado desde otra sesión.
      const resultado = cambiar.get(estado, id, actual.estado);
      if (!resultado) throw new Problema(409, 'La reserva cambió. Actualiza la agenda.');
      return resultado;
    },
    cerrar() { db.close(); }
  };
}
