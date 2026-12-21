import { deflateSync, crc32 } from 'node:zlib';

function number(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}
function chunk(type,data) {
  const body = Buffer.concat([Buffer.from(type),data]);
  return Buffer.concat([number(data.length),body,number(crc32(body))]);
}

// Draw the four-point Focus mark with a safe margin for masked home screen icons.
export function iconPng(size) {
  const stride = 1 + size * 3;
  const pixels = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const star = Math.sqrt(Math.abs(u - 0.46)) + Math.sqrt(Math.abs(v - 0.54)) < 0.56;
      const dot = Math.hypot(u - 0.69,v - 0.29) < 0.06;
      pixels.writeUIntBE(star ? 0xf8fff2 : dot ? 0xd6ee95 : 0x296342,y*stride + 1 + 3*x,3);
    }
  }
  const header = Buffer.concat([number(size),number(size),Buffer.from([8,2,0,0,0])]);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
