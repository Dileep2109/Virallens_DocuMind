import type { Server } from "node:http";
import { createApp } from "./app.js";
import { env } from "./config/env.js";

const app = createApp();
const server: Server = app.listen(env.API_PORT, () => {
  console.log(`ViralLens API listening on http://localhost:${env.API_PORT}`);
});

const shutdownTimeoutMs = 10_000;

function shutdown(signal: NodeJS.Signals): void {
  console.log(`Received ${signal}, shutting down`);

  server.close((error) => {
    if (error) {
      console.error("Error while closing the server", error);
      process.exit(1);
    }

    process.exit(0);
  });

  setTimeout(() => {
    console.error("Forced shutdown after timeout");
    process.exit(1);
  }, shutdownTimeoutMs).unref();
}

server.on("error", (error: NodeJS.ErrnoException) => {
  console.error("ViralLens API failed to start.");
  console.error(error.message);
  process.exit(1);
});

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
