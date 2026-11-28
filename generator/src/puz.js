// Export to .puz, the Across Lite format: the most widely supported
// crossword file. Nearly every crossword app and website can open it.
//
// Binary layout (version 1.3), all numbers little-endian:
//   0x00 file checksum (2)      0x02 "ACROSS&DOWN\0" (12)
//   0x0E header checksum (2)    0x10 masked checksums (8)
//   0x18 version "1.3\0" (4)    0x1C reserved (2)   0x1E scrambled checksum (2)
//   0x20 reserved (12)          0x2C width (1)      0x2D height (1)
//   0x2E clue count (2)         0x30 puzzle type (2) 0x32 scrambled flag (2)
//   then: solution grid, player grid, and null-terminated strings
//   (title, author, copyright, clues in order, notes), Latin-1 encoded.

import { findSlots } from "./grid.js";

function checksum(bytes, start = 0) {
  let c = start;
  for (const b of bytes) {
    c = c & 1 ? (c >>> 1) + 0x8000 : c >>> 1;
    c = (c + b) & 0xffff;
  }
  return c;
}

const latin1 = (s) => {
  // Replace characters Latin-1 can't hold (curly quotes, dashes) with plain ones.
  const clean = String(s)
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[^\x00-\xFF]/g, "?");
  return Buffer.from(clean, "latin1");
};

/**
 * @param {string[][]} grid filled grid ("#" = black)
 * @param {(slot) => string} clueFor returns the clue text for a slot
 * @param {{title?: string, author?: string, copyright?: string, notes?: string}} meta
 * @returns {Buffer}
 */
export function toPuz(grid, clueFor, meta = {}) {
  const height = grid.length;
  const width = grid[0].length;
  const { slots } = findSlots(grid);
  // .puz orders clues by number, across before down at the same number.
  const ordered = [...slots].sort((a, b) => a.number - b.number || (a.dir === "across" ? -1 : 1));

  const solution = Buffer.from(grid.flat().map((ch) => (ch === "#" ? "." : ch)).join(""), "latin1");
  const playerGrid = Buffer.from(grid.flat().map((ch) => (ch === "#" ? "." : "-")).join(""), "latin1");

  const title = latin1(meta.title ?? "");
  const author = latin1(meta.author ?? "");
  const copyright = latin1(meta.copyright ?? "");
  const notes = latin1(meta.notes ?? "");
  const clues = ordered.map((s) => latin1(clueFor(s) ?? ""));

  const header = Buffer.alloc(0x34);
  header.write("ACROSS&DOWN\0", 0x02, "latin1");
  header.write("1.3\0", 0x18, "latin1");
  header.writeUInt8(width, 0x2c);
  header.writeUInt8(height, 0x2d);
  header.writeUInt16LE(clues.length, 0x2e);
  header.writeUInt16LE(0x0001, 0x30); // normal puzzle
  header.writeUInt16LE(0x0000, 0x32); // not scrambled

  const cib = checksum(header.subarray(0x2c, 0x34));
  // Checksum over the text parts, as the format defines it.
  const textChecksum = (c) => {
    if (title.length) c = checksum(Buffer.concat([title, Buffer.from([0])]), c);
    if (author.length) c = checksum(Buffer.concat([author, Buffer.from([0])]), c);
    if (copyright.length) c = checksum(Buffer.concat([copyright, Buffer.from([0])]), c);
    for (const clue of clues) c = checksum(clue, c);
    if (notes.length) c = checksum(Buffer.concat([notes, Buffer.from([0])]), c);
    return c;
  };
  let overall = checksum(solution, cib);
  overall = checksum(playerGrid, overall);
  overall = textChecksum(overall);

  const sol = checksum(solution);
  const grd = checksum(playerGrid);
  const part = textChecksum(0);
  header.writeUInt16LE(overall, 0x00);
  header.writeUInt16LE(cib, 0x0e);
  // The "masked" checksums spell ICHEATED when combined; part of the spec.
  const low = [0x49 ^ (cib & 0xff), 0x43 ^ (sol & 0xff), 0x48 ^ (grd & 0xff), 0x45 ^ (part & 0xff)];
  const high = [0x41 ^ (cib >> 8), 0x54 ^ (sol >> 8), 0x45 ^ (grd >> 8), 0x44 ^ (part >> 8)];
  Buffer.from(low).copy(header, 0x10);
  Buffer.from(high).copy(header, 0x14);

  const z = Buffer.from([0]);
  return Buffer.concat([
    header,
    solution,
    playerGrid,
    title, z,
    author, z,
    copyright, z,
    ...clues.flatMap((c) => [c, z]),
    notes, z,
  ]);
}
