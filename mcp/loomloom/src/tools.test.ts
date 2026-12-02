import { strict as assert } from "node:assert";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { buildTools } from "./tools.js";
import type { RunnerConfig } from "./runner.js";

function echoBin(): string {
  const dir = mkdtempSync(join(tmpdir(), "loomloom-echo-"));
  const bin = join(dir, "loomloom");
  writeFileSync(bin, `#!/bin/sh\nprintf '%s' "$*" | python3 -c 'import json,sys;print(json.dumps({"argv":sys.stdin.read()}))'\n`);
  chmodSync(bin, 0o755);
  return bin;
}

function setup(): { tools: ReturnType<typeof buildTools>; workDir: string } {
  const workDir = mkdtempSync(join(tmpdir(), "loomloom-work-"));
  const config: RunnerConfig = {
    bin: echoBin(),
    server: "https://example.test/loom/v1",
    workDir,
    timeoutMs: 5000,
    env: {},
    credentialsFile: join(workDir, "none.json"),
  };
  return { tools: buildTools(config), workDir };
}

const find = (tools: ReturnType<typeof buildTools>, name: string) => {
  const tool = tools.find((t) => t.name === name);
  assert.ok(tool, `missing tool ${name}`);
  return tool;
};

test("submit schema refuses to run without confirm=true", () => {
  const { tools } = setup();
  const schema = z.object(find(tools, "loomloom_template_submit").inputSchema);
  const base = { templateId: "text-image-video-v1", workbookPath: "a.xlsx" };
  assert.equal(schema.safeParse(base).success, false);
  assert.equal(schema.safeParse({ ...base, confirm: false }).success, false);
  assert.equal(schema.safeParse({ ...base, confirm: "true" }).success, false);
  assert.equal(schema.safeParse({ ...base, confirm: true }).success, true);
});

test("submit passes a stable client request id and the workbook path to the CLI", async () => {
  const { tools, workDir } = setup();
  const result = (await find(tools, "loomloom_template_submit").handler({
    templateId: "text-image-video-v1",
    workbookPath: "batch/sheet.xlsx",
    confirm: true,
    clientRequestId: "req-abcdef12",
  })) as { argv: string };
  assert.equal(
    result.argv,
    `-s https://example.test/loom/v1 -o json template submit-file text-image-video-v1 ${join(workDir, "batch/sheet.xlsx")} --client-request-id req-abcdef12`,
  );
});

test("submit generates a client request id when none is given", async () => {
  const { tools } = setup();
  const result = (await find(tools, "loomloom_template_submit").handler({
    templateId: "text-image-video-v1",
    workbookPath: "sheet.xlsx",
    confirm: true,
  })) as { argv: string };
  assert.match(result.argv, /--client-request-id mcp-[0-9a-f-]{36}$/);
});

test("workbook path outside the work directory is rejected before any CLI call", () => {
  const { tools } = setup();
  assert.throws(
    () => find(tools, "loomloom_template_precheck").handler({ templateId: "t", workbookPath: "../../etc/x.xlsx" }),
    /must be inside the work directory/,
  );
});

test("download rejects a file name that is not a plain .xlsx name", () => {
  const { tools } = setup();
  const schema = z.object(find(tools, "loomloom_template_download").inputSchema);
  assert.equal(schema.safeParse({ templateId: "t", fileName: "../evil.xlsx" }).success, false);
  assert.equal(schema.safeParse({ templateId: "t", fileName: "ok-name.xlsx" }).success, true);
});

test("download writes to the work directory and reports the saved path", async () => {
  const { tools, workDir } = setup();
  const result = (await find(tools, "loomloom_template_download").handler({
    templateId: "text-image-video-v1",
    fileName: "ugc.xlsx",
  })) as { path: string };
  assert.equal(result.path, join(workDir, "ugc.xlsx"));
});

test("artifact download refuses a subdir that escapes the work directory", () => {
  const { tools } = setup();
  const schema = z.object(find(tools, "loomloom_artifact_download").inputSchema);
  assert.equal(schema.safeParse({ runId: "r", subdir: "../up" }).success, false);
  assert.equal(schema.safeParse({ runId: "r", subdir: "run-r" }).success, true);
});

test("read-only tools are marked read-only and paid/write tools are not", () => {
  const { tools } = setup();
  const readOnly = tools.filter((t) => t.readOnly).map((t) => t.name);
  const writes = tools.filter((t) => !t.readOnly).map((t) => t.name).sort();
  assert.ok(readOnly.includes("loomloom_run_get"));
  assert.ok(!readOnly.includes("loomloom_template_submit"));
  assert.deepEqual(writes, ["loomloom_artifact_download", "loomloom_template_download", "loomloom_template_submit"]);
});
