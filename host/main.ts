import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { Session } from "./session.ts";
import { viewer } from "./viewer.ts";

const { values } = parseArgs({ options: { headless: { type: "boolean" } } });
const root = resolve(import.meta.dirname, "..");
const session = new Session(process.env.FIRMWARE || resolve(root, "../.local/factory.bin"), root);

const finish = Promise.withResolvers<void>();

for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => finish.resolve());

for (const out of [process.stdout, process.stderr]) {
  out.on("error", (e: NodeJS.ErrnoException) => {
    if (e.code !== "EPIPE") process.exitCode = 1;
    finish.resolve();
  });
}

if (values.headless) {
  void finish.promise.then(() => session.stop());

  try {
    const machine = await session.restart(true);
    process.stdin.pipe(machine.child.stdin);
    await machine.closed;
    process.stdin.unpipe();
    process.stdin.pause();

    const { signalCode, exitCode } = machine.child;
    if (!session.closed) throw Error("Unexpected emulator exit " + (signalCode ?? exitCode));
  } catch (error) {
    if (!session.closed) {
      process.exitCode = 1;
      console.error(error);
    }
  } finally {
    await session.stop();

    // Allow a final flush without letting a blocked pipe keep a reaped session alive.
    if (process.stdout.writableLength || process.stderr.writableLength)
      setTimeout(() => process.exit(), 1000).unref();
  }
} else {
  const server = await viewer(session, resolve(root, "web"));
  console.log("GUITION F318 · " + server.origin);
  await finish.promise;
  await server.close();
}
