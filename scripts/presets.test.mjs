// Every preset's dao.json must pass deploy-dao.mjs --validate-only (no network), so a change to the
// config format can't leave a preset that fails only when someone creates a tribe from it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

test("presets leave the vetoer off, and deploy-dao validates an optional one", () => {
  for (const name of presets) {
    const config = JSON.parse(readFileSync(join(root, "presets", name, "dao.json"), "utf8"));
    assert.equal(config.governance.vetoer ?? null, null, `${name}: no vetoer by default`);
  }
  const base = JSON.parse(readFileSync(join(root, "presets/invite-only/dao.json"), "utf8"));
  const dir = mkdtempSync(join(tmpdir(), "vetoer-"));
  const check = (governance) => {
    const file = join(dir, "dao.json");
    writeFileSync(file, JSON.stringify({ ...base, governance: { ...base.governance, ...governance } }));
    return spawnSync("node", [join(here, "deploy-dao.mjs"), "--validate-only", file], { cwd: root, encoding: "utf8" });
  };
  const future = Math.floor(Date.now() / 1000) + 90 * 86400; // within the 365-day maximum
  assert.equal(check({ vetoer: base.launchAdmin, vetoerUntil: future }).status, 0);
  // The end date is required, and at most a year ahead (governor::MAX_VETOER_TERM).
  assert.match(check({ vetoer: base.launchAdmin }).stderr, /needs governance.vetoerUntil/);
  assert.match(
    check({ vetoer: base.launchAdmin, vetoerUntil: Math.floor(Date.now() / 1000) + 366 * 86400 }).stderr,
    /at most 31536000 seconds/
  );
  assert.match(check({ vetoer: base.launchAdmin, vetoerUntil: 1000 }).stderr, /vetoerUntil must be a unix time/);
  assert.match(check({ vetoerUntil: future }).stderr, /vetoerUntil needs governance.vetoer/);
  assert.match(check({ vetoer: "not-an-address" }).stderr, /governance.vetoer must be a valid Stellar/);
});

test("presets leave the fast track off, and deploy-dao validates an optional one", () => {
  for (const name of presets) {
    const config = JSON.parse(readFileSync(join(root, "presets", name, "dao.json"), "utf8"));
    assert.equal(config.governance.fastTrack ?? null, null, `${name}: fast track off by default`);
  }
  const base = JSON.parse(readFileSync(join(root, "presets/invite-only/dao.json"), "utf8"));
  const dir = mkdtempSync(join(tmpdir(), "fast-track-"));
  const check = (fastTrack) => {
    const file = join(dir, "dao.json");
    writeFileSync(file, JSON.stringify({ ...base, governance: { ...base.governance, fastTrack } }));
    return spawnSync("node", [join(here, "deploy-dao.mjs"), "--validate-only", file], { cwd: root, encoding: "utf8" });
  };
  const ok = { thresholdBps: 7500, votingDelay: 3600, votingPeriod: 21600, queueDelay: 3600, earlyDecision: false };
  assert.equal(check(ok).status, 0);
  // Above half the supply (common::fast_track::FAST_TRACK_MIN_BPS) and at most 100%.
  assert.match(check({ ...ok, thresholdBps: 5000 }).stderr, /fastTrack.thresholdBps/);
  assert.match(check({ ...ok, thresholdBps: 10001 }).stderr, /fastTrack.thresholdBps/);
  // A one-hour floor on the fast queue delay (common::fast_track::FAST_QUEUE_DELAY_MIN).
  assert.match(check({ ...ok, queueDelay: 3599 }).stderr, /fastTrack.queueDelay/);
  assert.match(check({ ...ok, votingDelay: 299 }).stderr, /fastTrack.votingDelay/);
  assert.match(check({ ...ok, earlyDecision: "yes" }).stderr, /earlyDecision must be a boolean/);
});
