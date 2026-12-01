// Genera iconos/icono-192.png e icono-512.png: un círculo turquesa sobre fondo oscuro.
// Sin dependencias: PNG escrito a mano con zlib de Node. Uso: node tools/iconos.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const FONDO = [0x0e, 0x1a, 0x1f];
const TURQUESA = [0x00, 0xd9, 0xc0];

const TABLA = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = TABLA[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function bloque(tipo, datos) {
  const largo = Buffer.alloc(4);
  largo.writeUInt32BE(datos.length);
  const td = Buffer.concat([Buffer.from(tipo, 'ascii'), datos]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([largo, td, crc]);
}

function png(tam) {
  const c = tam / 2;
  const rDisco = tam * 0.27;     // dentro de la zona segura de los íconos "maskable"
  const rHalo = tam * 0.36;
  const filas = Buffer.alloc(tam * (1 + tam * 3));
  for (let y = 0; y < tam; y++) {
    const o = y * (1 + tam * 3);
    filas[o] = 0; // sin filtro
    for (let x = 0; x < tam; x++) {
      const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
      const disco = Math.max(0, Math.min(1, rDisco - d + 0.5));                 // borde suavizado
      const halo = d < rHalo ? 0.35 * (1 - (d - rDisco) / (rHalo - rDisco)) ** 2 : 0;
      const a = Math.max(disco, d > rDisco ? halo : 0);
      for (let i = 0; i < 3; i++) filas[o + 1 + x * 3 + i] = Math.round(FONDO[i] + (TURQUESA[i] - FONDO[i]) * a);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(tam, 0);
  ihdr.writeUInt32BE(tam, 4);
  ihdr[8] = 8;  // bits
  ihdr[9] = 2;  // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloque('IHDR', ihdr),
    bloque('IDAT', deflateSync(filas, { level: 9 })),
    bloque('IEND', Buffer.alloc(0)),
  ]);
}

const carpeta = join(dirname(fileURLToPath(import.meta.url)), '..', 'iconos');
mkdirSync(carpeta, { recursive: true });
for (const tam of [192, 512]) {
  writeFileSync(join(carpeta, `icono-${tam}.png`), png(tam));
  console.log(`iconos/icono-${tam}.png`);
}
