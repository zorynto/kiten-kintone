// Builds plugin/js from src and, with --pack, makes the zip kintone installs.
// The private key (kintone.ppk) decides the plugin ID: keep it, back it up, never commit it. If it is missing, a new one is made.
import { build } from "esbuild";
import { existsSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const at = (...p) => resolve(here, ...p);

await build({
  entryPoints: { desktop: at("src/desktop.ts"), config: at("src/config.ts") },
  outdir: at("plugin/js"),
  bundle: true,
  format: "iife",
  target: "es2019",
  legalComments: "none",
  logLevel: "info",
});

if (process.argv.includes("--pack")) {
  const run = (args) => {
    const r = spawnSync("npx", ["cli-kintone", ...args], { cwd: here, stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status ?? 1);
  };
  if (!existsSync(at("kintone.ppk"))) run(["plugin", "keygen", "-o", "kintone.ppk"]);
  mkdirSync(at("dist"), { recursive: true });
  run(["plugin", "pack", "-i", "plugin/manifest.json", "-o", "dist/zorynto-kiten.zip", "--private-key", "kintone.ppk"]);
}
