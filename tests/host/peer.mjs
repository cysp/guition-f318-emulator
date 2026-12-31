#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { createInterface } from "node:readline";

// Simulate a peer stuck halfway through a reply. No timing dependency on socket buffers.
const server = createServer((socket) => {
  createInterface({ input: socket }).on("line", (line) => {
    if (line === "part clock") {
      socket.write("ok 0\n");
      if (process.env.F318_FLOOD) {
        process.stdout.write(Buffer.alloc(4 * 1024 * 1024, 65));
        setTimeout(() => {
          console.error("flooded");
          if (process.env.F318_FLOOD === "exit") process.exit(42);
        }, 300);
      }
      return;
    }

    if (line === "part dial state") {
      socket.write("ok " + readFileSync("flash.bin", "utf8") + "\n");
      return;
    }

    socket.write("ok 00");
    console.log("pending " + line);
  });
});

server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Expected TCP port");
  console.error("control channel listening on 127.0.0.1:" + address.port);
});
