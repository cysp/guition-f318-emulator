export class Frame {
  pixels = Buffer.alloc(360 * 360 * 4, Buffer.from([0, 0, 0, 255]));

  apply(hex: string) {
    if (!hex) return false;
    const packet = Buffer.from(hex, "hex");
    if (packet.length < 8 || packet.length * 2 !== hex.length) throw Error("invalid display data");

    const y = packet.readUInt16LE(),
      rows = packet.readUInt16LE(2);
    if (
      packet.readUInt16LE(4) !== 360 ||
      packet.readUInt16LE(6) !== 360 ||
      !rows ||
      y + rows > 360 ||
      packet.length !== 8 + 1440 * rows
    )
      throw Error("invalid display rows");

    // Published buffers may still be in flight on another connection.
    const next = Buffer.from(this.pixels);
    packet.copy(next, y * 1440, 8);
    this.pixels = next;
    return true;
  }
}
