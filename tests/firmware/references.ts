import { readFileSync } from "node:fs";

import { PNG } from "pngjs";

// Mode selectors and large digits. Exclude the moving arc and small clock.
export function region(data: Buffer, stride: number) {
  const rows = [];
  for (let y = 45; y < 215; y++)
    if (y < 110 || y >= 145)
      rows.push(data.subarray((360 * y + 80) * stride, (360 * y + 280) * stride));
  return Buffer.concat(rows);
}

export function reference(name: string) {
  const { data } = PNG.sync.read(readFileSync("docs/evidence/" + name + ".png"));
  return region(data, 4).map((v, i) => (i % 4 === 3 ? v : 255 - v));
}
