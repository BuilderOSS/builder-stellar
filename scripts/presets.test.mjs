// Every preset's dao.json must pass deploy-dao.mjs --validate-only (no network), so a change to the
// config format can't leave a preset that fails only when someone creates a tribe from it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const presets = readdirSync(join(root, "presets"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

for (const name of presets) {
  test(`presets/${name}/dao.json passes deploy-dao.mjs --validate-only`, () => {
    const file = join(root, "presets", name, "dao.json");
    const result = spawnSync(
      "node",
      [join(here, "deploy-dao.mjs"), "--validate-only", file],
      { cwd: root, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /DAO config is valid/);
  });
}

test("the nqg preset votes with NQG scores on a locked token", () => {
  const config = JSON.parse(
    readFileSync(join(root, "presets/nqg/dao.json"), "utf8"),
  );
  assert.match(config.governance.nqg.source, /^C[A-Z2-7]{55}$/);
  assert.equal(config.tokenSettings.transfersLocked, true);
  // The threshold is in adapter units: a score of 1.0 at the preset's decimals.
  assert.equal(
    config.governance.proposalThreshold,
    10 ** config.governance.nqg.decimals,
  );
});
