// Builds dev/tickets.js: one TicketView per lead, from real and played-through runs, read by the app harness. Run
// `node build.mjs` first, then `node dev/build-harness.mjs`, then `node dev/build-app-harness.mjs`. The app harness is
// both sizes: dev/app-harness.html full screen, and with `?place=sidebar` the sidebar (view it about 360 px wide).
import { execFileSync } from "node:child_process";
import { build } from "esbuild";

const here = new URL(".", import.meta.url).pathname;
await build({ entryPoints: [`${here}make-fixtures.ts`], outfile: `${here}.make-fixtures.mjs`, bundle: true, platform: "node", format: "esm", logLevel: "warning" });
execFileSync(process.execPath, [`${here}.make-fixtures.mjs`], { stdio: "inherit" });
console.log("harness ready: dev/tickets.js");
