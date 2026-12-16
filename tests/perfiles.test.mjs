import test from 'node:test';
import assert from 'node:assert/strict';
import {
  edad, validarPerfil, crearPerfil, mismoPerfil, migrarAPerfiles, prepararImportacion, nuevoId, claveNombre,
  NOMBRE_SIN_NOMBRE,
} from '../js/perfiles.js';

const ids = () => { let n = 0; return () => `id${++n}`; };
const AHORA = new Date('2026-12-15T12:00:00Z');

test('edad: cumplida, con cumpleaños aún no llegado, y fechas que no sirven', () => {
  const hoy = new Date(2026, 11, 15); // 15 dic 2026
  assert.equal(edad('1980-12-15', hoy), 46);
  assert.equal(edad('1980-12-16', hoy), 45);
  assert.equal(edad('2026-12-15', hoy), 0);
  assert.equal(edad('2026-12-16', hoy), null); // futura
  assert.equal(edad('1890-01-01', hoy), null); // más de 120 años
  assert.equal(edad('2001-02-31', hoy), null); // no existe
  assert.equal(edad('', hoy), null);
  assert.equal(edad(null, hoy), null);
});

test('validarPerfil: nombre obligatorio, sin repetir (sin importar tildes ni mayúsculas), campos limpios', () => {
  const otros = [{ id: 'a', nombre: 'Andrés' }];
  assert.equal(validarPerfil({ nombre: '   ' }).ok, false);
  const rep = validarPerfil({ nombre: ' andres ' }, otros);
  assert.equal(rep.ok, false);
  assert.match(rep.error, /Ya hay un perfil llamado Andrés/);
  assert.equal(validarPerfil({ id: 'a', nombre: 'Andrés' }, otros).ok, true); // editarse a sí mismo
  assert.equal(validarPerfil({ nombre: 'Ana', nacimiento: '2001-02-31' }).ok, false);
  const r = validarPerfil({ nombre: '  Ana   María ', nacimiento: '1990-05-01', genero: 'raro', notas: ' hola ' });
  assert.deepEqual(r, { ok: true, perfil: { nombre: 'Ana María', nacimiento: '1990-05-01', genero: '', notas: 'hola' } });
  assert.equal(validarPerfil({ nombre: 'x'.repeat(60) }).perfil.nombre.length, 40);
});

test('crearPerfil y nuevoId: identificador único con formato UUID', () => {
  const p = crearPerfil({ nombre: 'Ana' }, { ahora: AHORA, id: 'z' });
  assert.deepEqual(p, { id: 'z', nombre: 'Ana', nacimiento: null, genero: '', notas: '', creado: AHORA.toISOString(), actualizado: AHORA.toISOString() });
  const a = nuevoId();
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(a, nuevoId());
  assert.equal(claveNombre(' José  LUIS '), 'jose luis');
});

test('mismoPerfil: por identificador; sin identificador, por nombre; nunca mezcla uno con y otro sin', () => {
  assert.equal(mismoPerfil({ perfilId: 'a', persona: 'Ana' }, { perfilId: 'a', persona: 'Otra' }), true);
  assert.equal(mismoPerfil({ perfilId: 'a', persona: 'Ana' }, { perfilId: 'b', persona: 'Ana' }), false);
  assert.equal(mismoPerfil({ perfilId: 'a', persona: 'Ana' }, { persona: 'Ana' }), false);
  assert.equal(mismoPerfil({ persona: 'Ana' }, { persona: 'Ana' }), true);
  assert.equal(mismoPerfil({ persona: 'Ana' }, { persona: 'Luis' }), false);
});

test('migrarAPerfiles: un perfil por nombre, cada sesión con su perfil, ritmos copiados, nada borrado', () => {
  const sesiones = [
    { id: 's1', persona: 'Mauro', fecha: 'f1' },
    { id: 's2', persona: 'mauro ', fecha: 'f2' }, // mismo nombre escrito distinto
    { id: 's3', persona: 'Ana', fecha: 'f3' },
    { id: 's4', persona: '', fecha: 'f4' },
    { id: 's5', persona: 'Ana', perfilId: 'ya', fecha: 'f5' }, // ya migrada: no se toca
  ];
  const ajustes = [
    { clave: 'persona', valor: 'Mauro' },
    { clave: 'ritmo:Mauro', historial: [{ ritmo: 5.5, fecha: 'f1' }] },
    { clave: 'ritmo:Luis', historial: [{ ritmo: 6, fecha: 'f0' }] }, // ritmo sin sesiones
    { clave: 'demo', valor: false },
  ];
  const personas = [{ nombre: 'Mauro' }, { nombre: 'Ana' }, { nombre: 'Pedro' }];
  const m = migrarAPerfiles({ sesiones, personas, ajustes }, { ahora: AHORA, crearId: ids() });
  const porNombre = Object.fromEntries(m.perfiles.map((p) => [p.nombre, p.id]));
  assert.deepEqual(Object.keys(porNombre).sort(), ['Ana', 'Luis', 'Mauro', 'Pedro', NOMBRE_SIN_NOMBRE].sort());
  assert.deepEqual(m.sesiones.map((s) => [s.id, s.perfilId, s.persona]), [
    ['s1', porNombre.Mauro, 'Mauro'],
    ['s2', porNombre.Mauro, 'mauro '], // el nombre de la sesión no cambia
    ['s3', porNombre.Ana, 'Ana'],
    ['s4', porNombre[NOMBRE_SIN_NOMBRE], ''],
  ]);
  assert.equal(m.activoId, porNombre.Mauro);
  assert.deepEqual(m.ajustes, [
    { clave: `ritmo:${porNombre.Mauro}`, historial: [{ ritmo: 5.5, fecha: 'f1' }] },
    { clave: `ritmo:${porNombre.Luis}`, historial: [{ ritmo: 6, fecha: 'f0' }] },
    { clave: 'perfil-activo', valor: porNombre.Mauro },
  ]);
  // la entrada no se modificó
  assert.equal(sesiones[0].perfilId, undefined);
});

test('migrarAPerfiles: base vacía → nada; un solo nombre sin activo → ese queda activo', () => {
  const vacio = migrarAPerfiles({}, { crearId: ids() });
  assert.deepEqual(vacio, { perfiles: [], sesiones: [], ajustes: [], activoId: null });
  const uno = migrarAPerfiles({ sesiones: [{ id: 's', persona: 'Ana' }] }, { crearId: ids() });
  assert.equal(uno.activoId, 'id1');
  assert.deepEqual(uno.ajustes, [{ clave: 'perfil-activo', valor: 'id1' }]);
});

test('prepararImportacion v1: nombres al perfil existente o a uno nuevo; no cambia quién usa la app', () => {
  const existentes = [{ id: 'pm', nombre: 'Mauro' }];
  const copia = {
    version: 1,
    personas: [{ nombre: 'Mauro' }],
    sesiones: [{ id: 'a', persona: 'MAURO' }, { id: 'b', persona: 'Lina' }],
    segmentos: [{ sesionId: 'a' }], latidos: [{ sesionId: 'b', rr: 900 }],
    ajustes: [{ clave: 'persona', valor: 'Lina' }, { clave: 'ritmo:Lina', historial: [] }, { clave: 'demo', valor: true }],
  };
  const r = prepararImportacion(copia, existentes, { crearId: ids(), ahora: AHORA });
  assert.deepEqual(r.perfiles.map((p) => [p.id, p.nombre]), [['id1', 'Lina']]);
  assert.deepEqual(r.sesiones.map((s) => s.perfilId), ['pm', 'id1']);
  assert.deepEqual(r.ajustes, [{ clave: 'ritmo:id1', historial: [] }, { clave: 'demo', valor: true }]);
  assert.equal(r.latidos.length, 1);
});

test('prepararImportacion v2: perfiles tal cual; una sesión sin perfil conocido se rechaza', () => {
  const copia = {
    version: 2,
    perfiles: [{ id: 'p1', nombre: 'Ana' }],
    sesiones: [{ id: 'a', perfilId: 'p1' }],
    ajustes: [{ clave: 'perfil-activo', valor: 'p1' }, { clave: 'ritmo:p1', historial: [] }],
  };
  const r = prepararImportacion(copia, []);
  assert.deepEqual(r.perfiles, copia.perfiles);
  assert.deepEqual(r.ajustes, [{ clave: 'ritmo:p1', historial: [] }]);
  assert.throws(() => prepararImportacion({ ...copia, sesiones: [{ id: 'x', perfilId: 'otro' }] }, []), /no tiene un perfil conocido/);
  assert.doesNotThrow(() => prepararImportacion({ ...copia, sesiones: [{ id: 'x', perfilId: 'mio' }] }, [{ id: 'mio', nombre: 'M' }]));
});

test('prepararImportacion: una sesión que ya está en el celular no cambia de dueño; perfiles existentes no se pisan', () => {
  const existentes = [{ id: 'pg', nombre: 'Mauro G.' }, { id: 'pa', nombre: 'Ana' }];
  const duenos = new Map([['s1', 'pg']]);
  const v1 = {
    version: 1,
    sesiones: [{ id: 's1', persona: 'Mauro' }, { id: 's2', persona: 'Ana' }],
    ajustes: [{ clave: 'ritmo:Mauro', historial: [{ ritmo: 5 }] }, { clave: 'ritmo:Ana', historial: [] }],
  };
  const r = prepararImportacion(v1, existentes, { duenos, crearId: ids() });
  assert.deepEqual(r.perfiles, []); // «Mauro» no se crea: su única sesión ya es de Mauro G.
  assert.deepEqual(r.sesiones.map((s) => [s.id, s.perfilId, s.persona]), [['s1', 'pg', 'Mauro G.'], ['s2', 'pa', 'Ana']]);
  assert.deepEqual(r.ajustes, [{ clave: 'ritmo:pa', historial: [] }]); // sin perfil «Mauro», su ritmo no entra

  const v2 = { version: 2, perfiles: [{ id: 'pg', nombre: 'Nombre viejo' }, { id: 'pn', nombre: 'Nuevo' }],
    sesiones: [{ id: 's1', perfilId: 'pn' }, { id: 's3', perfilId: 'pn' }] };
  const r2 = prepararImportacion(v2, existentes, { duenos });
  assert.deepEqual(r2.perfiles.map((p) => p.id), ['pn']);
  assert.deepEqual(r2.sesiones.map((s) => s.perfilId), ['pg', 'pn']);
});
