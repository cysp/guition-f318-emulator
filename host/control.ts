import type { Socket } from "node:net";

const max = 4 + 2 * (8 + 360 * 360 * 4);
const deadline = 5000;

export function control(socket: Socket) {
  const storage = Buffer.alloc(max);
  let size = 0;
  let failure: Error | undefined;
  let current: PromiseWithResolvers<string> | undefined;

  function fail(e: Error) {
    failure ??= e;
    socket.destroy();
    current?.reject(failure);
    current = undefined;
  }

  socket.on("error", fail);
  socket.on("close", () => fail(Error("closed")));
  socket.on("data", (b: Buffer) => {
    if (!current) return fail(Error("unsolicited"));
    if (b.length + size > max) return fail(Error("oversize"));
    const lf = b.indexOf(10);
    if (lf !== -1 && lf !== b.length - 1) return fail(Error("extra"));

    b.copy(storage, size);
    size += b.length;
    if (lf === -1) {
      if (size === max) fail(Error("missing newline"));
      return;
    }

    current.resolve(storage.toString("latin1", 0, size - 1));
    current = undefined;
  });

  return async function ask(cmd: string, limit = deadline) {
    if (failure) throw failure;
    if (/[\r\n]/.test(cmd)) throw Error("invalid command");
    if (current) throw Error("overlap");

    size = 0;
    const q = (current = Promise.withResolvers<string>());
    const timer = setTimeout(() => fail(Error("deadline")), limit);
    try {
      socket.write(cmd + "\n");
      return await q.promise;
    } finally {
      clearTimeout(timer);
    }
  };
}
