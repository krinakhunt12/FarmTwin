import fs from 'node:fs';

/** Checks file magic bytes, since the client-declared MIME type cannot be trusted. */
export function hasAllowedSignature(filePath: string): boolean {
  const head = Buffer.alloc(12);
  const fd = fs.openSync(filePath, 'r');
  try {
    fs.readSync(fd, head, 0, 12, 0);
  } finally {
    fs.closeSync(fd);
  }
  return (
    head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ||
    head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
    head.toString('ascii', 0, 4) === '%PDF' ||
    (head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP')
  );
}
