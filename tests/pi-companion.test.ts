import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..");

test("aoe-plugin.toml declares the pi integration contract", () => {
  const manifest = readFileSync(path.join(root, "aoe-plugin.toml"), "utf8");
  expect(manifest).toContain("id = \"agent-of-empires.pi\"");
  expect(manifest).toContain("api_version = 46");
  expect(manifest).toContain("capabilities = [\"session.integration\"]");
  expect(manifest).toContain("tool = \"pi\"");
  expect(manifest).toContain("provider_versions = [\"^1.0.0\"]");
  expect(manifest).toContain("replies = false");
  expect(manifest).toContain("mode = \"native_or_pane\"");
  // The extension file the manifest installs must exist.
  const source = /source = "(.*)"/.exec(manifest)?.[1];
  expect(source).toBe("pi-integration/index.ts");
  expect(readFileSync(path.join(root, source!), "utf8")).toBeTruthy();
  // The target the manifest names must be under the extensions directory.
  expect(/target = "extensions\/agent-of-empires-pi\.ts"/.exec(manifest)?.[0]).toBeTruthy();
});
