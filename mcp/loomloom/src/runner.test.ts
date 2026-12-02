import { strict as assert } from "node:assert";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { LoomloomError, buildArgs, loadConfig, parseOutput, redact, resolveInside, runLoomloom, secretValues } from "./runner.js";

const SECRET = "test-token-0000000000000000";

function fakeLoomloom(script: string): string {
  const dir = mkdtempSync(join(tmpdir(), "loomloom-fake-"));
  const bin = join(dir, "loomloom");
  writeFileSync(bin, `#!/bin/sh\n${script}\n`);
  chmodSync(bin, 0o755);
  return bin;
}

function configFor(bin: string, workDir: string, credentialsFile = join(workDir, "missing.json")) {
  return { bin, server: "https://example.test/loom/v1", workDir, timeoutMs: 5000, env: {}, credentialsFile };
}

test("resolveInside accepts paths nested under the work directory", () => {
  const work = "/tmp/work";
  assert.equal(resolveInside(work, "batch/sheet.xlsx"), "/tmp/work/batch/sheet.xlsx");
  assert.equal(resolveInside(work, "/tmp/work/out/a.mp4"), "/tmp/work/out/a.mp4");
});

test("resolveInside rejects traversal and absolute escapes", () => {
  const work = "/tmp/work";
  assert.throws(() => resolveInside(work, "../secrets.json"), /must be inside the work directory/);
  assert.throws(() => resolveInside(work, "a/../../etc/passwd"), /must be inside the work directory/);
  assert.throws(() => resolveInside(work, "/etc/passwd"), /must be inside the work directory/);
  assert.throws(() => resolveInside(work, "/tmp/work"), /must be inside the work directory/);
});

test("buildArgs prepends server and JSON output flags to the subcommand", () => {
  const config = configFor("loomloom", "/tmp/work");
  assert.deepEqual(buildArgs(config, ["balance"]), ["-s", "https://example.test/loom/v1", "-o", "json", "balance"]);
  assert.deepEqual(buildArgs({ ...config, server: undefined }, ["balance"]), ["-o", "json", "balance"]);
});

test("parseOutput returns parsed JSON and wraps plain text", () => {
  assert.deepEqual(parseOutput('{"availableBalance":{"amount":"1.5"}}'), { availableBalance: { amount: "1.5" } });
  assert.deepEqual(parseOutput("  table line\n"), { text: "table line" });
  assert.equal(parseOutput("   "), null);
});

test("redact removes every known secret from text", () => {
  const out = redact(`bad token ${SECRET} and again ${SECRET}`, [SECRET]);
  assert.equal(out, "bad token [REDACTED] and again [REDACTED]");
  assert.ok(!out.includes(SECRET.slice(0, 12)));
});

test("secretValues collects env and credentials-file tokens, ignoring short values", () => {
  const dir = mkdtempSync(join(tmpdir(), "loomloom-creds-"));
  const file = join(dir, "config.json");
  writeFileSync(file, JSON.stringify({ servers: [{ token: SECRET }, { token: "short" }] }));
  const values = secretValues({ LOOMLOOM_TOKEN: "envtoken-123456", LOOMLOOM_SERVER: "https://x" }, file);
  assert.deepEqual(values.sort(), [SECRET, "envtoken-123456"].sort());
});

test("runLoomloom returns parsed stdout from the CLI", async () => {
  const bin = fakeLoomloom(`printf '{"status":"completed","args":"%s"}' "$*"`);
  const result = await runLoomloom(configFor(bin, "/tmp"), ["run", "get", "r-1"]);
  assert.deepEqual(result, { status: "completed", args: "-s https://example.test/loom/v1 -o json run get r-1" });
});

test("runLoomloom turns a non-zero exit into LoomloomError with the secret redacted", async () => {
  const dir = mkdtempSync(join(tmpdir(), "loomloom-creds-"));
  const credentials = join(dir, "config.json");
  writeFileSync(credentials, JSON.stringify({ servers: [{ token: SECRET }] }));
  const bin = fakeLoomloom(`echo "auth failed for ${SECRET}" >&2; exit 3`);
  await assert.rejects(runLoomloom(configFor(bin, "/tmp", credentials), ["balance"]), (error: unknown) => {
    assert.ok(error instanceof LoomloomError);
    assert.equal(error.exitCode, 3);
    assert.match(error.message, /loomloom balance failed \(exit 3\): auth failed for \[REDACTED\]/);
    assert.ok(!error.message.includes(SECRET));
    return true;
  });
});

test("runLoomloom does not depend on the work directory existing", async () => {
  const bin = fakeLoomloom(`printf '{"ok":true}'`);
  const missing = join(mkdtempSync(join(tmpdir(), "loomloom-gone-")), "not-created-yet");
  assert.deepEqual(await runLoomloom(configFor(bin, missing), ["balance"]), { ok: true });
});

test("runLoomloom reports a missing binary as a start failure", async () => {
  await assert.rejects(
    runLoomloom(configFor("/nonexistent/loomloom-bin", "/tmp"), ["balance"]),
    /failed to start loomloom/,
  );
});

test("loadConfig reads LOOMLOOM_SERVER and resolves the work directory", () => {
  const config = loadConfig({ LOOMLOOM_SERVER: "https://s/loom/v1", LOOMLOOM_MCP_WORKDIR: "/tmp/custom" });
  assert.equal(config.server, "https://s/loom/v1");
  assert.equal(config.workDir, "/tmp/custom");
  assert.equal(config.timeoutMs, 120_000);
});
