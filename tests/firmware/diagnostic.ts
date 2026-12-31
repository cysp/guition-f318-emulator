export const diagnostic = "firmware/diagnostic/build/merged-binary.bin";

export const want = [
  "@F1 0 ready 181 1 0",
  "@F1 1 sync 81 0 0",
  "@F1 2 dial 2 1 1",
  "@F1 3 dial 2 0 1",
  "@F1 4 dial 3 1 0",
  "@F1 5 dial 3 0 0",
  "@F1 6 touch 1 261 151",
  "@F1 7 touch 1 152 267",
  "@F1 8 touch 0 0 0",
  "@F1 9 sync 90 0 0",
] as const;

export const frameNames = ["zero", "one", "again", "down", "moved", "up"] as const;

export function image(name: (typeof frameNames)[number]) {
  const w = 360;
  const b = Buffer.alloc(w * w * 4, Buffer.from([0, 0, 0, 255]));
  const set = (x: number, y: number, c: number) => b.writeUInt32BE(c, 4 * (y * w + x));

  set(179, 180, 0xff0000ff);
  set(180, 180, name === "one" ? 0xffff : 0x00ff00ff);
  if (name === "down") set(261, 151, 0xffffffff);
  if (name === "moved") set(152, 267, 0xffffffff);
  return b;
}
