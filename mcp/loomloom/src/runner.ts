import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

export interface RunnerConfig {
  bin: string;
  server?: string;
  workDir: string;
  timeoutMs: number;
  env: NodeJS.ProcessEnv;
  credentialsFile: string;
}

export class LoomloomError extends Error {
  constructor(
    message: string,
    readonly exitCode: number | null,
    readonly stderr: string,
  ) {
    super(message);
    this.name = "LoomloomError";
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RunnerConfig {
  return {
    bin: env.LOOMLOOM_BIN || "loomloom",
    server: env.LOOMLOOM_SERVER || undefined,
    workDir: resolve(env.LOOMLOOM_MCP_WORKDIR || join(homedir(), "loomloom-work")),
    timeoutMs: Number(env.LOOMLOOM_MCP_TIMEOUT_MS) || 120_000,
    env,
    credentialsFile: env.LOOMLOOM_MCP_CREDENTIALS_FILE || defaultCredentialsFile(),
  };
}

export function resolveInside(workDir: string, requested: string): string {
  const absolute = isAbsolute(requested) ? resolve(requested) : resolve(workDir, requested);
  const rel = relative(workDir, absolute);
  if (rel === "" || isAbsolute(rel) || rel.split(/[\\/]/)[0] === "..") {
    throw new Error(`path must be inside the work directory (${workDir}): ${requested}`);
  }
  return absolute;
}

export function secretValues(env: NodeJS.ProcessEnv, credentialsFile: string): string[] {
  const values = Object.entries(env)
    .filter(([name, value]) => name.includes("TOKEN") && value && value.length >= 8)
    .map(([, value]) => value as string);
  try {
    const parsed = JSON.parse(readFileSync(credentialsFile, "utf8")) as { servers?: { token?: string }[] };
    for (const server of parsed.servers ?? []) {
      if (server.token && server.token.length >= 8) values.push(server.token);
    }
  } catch {
    // credentials file is optional; env-provided tokens are still redacted
  }
  return values;
}

export function redact(text: string, secrets: readonly string[]): string {
  return secrets.reduce((out, secret) => out.split(secret).join("[REDACTED]"), text);
}

export function defaultCredentialsFile(): string {
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "loomloom", "config.json");
  }
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "loomloom", "config.json");
}

export function buildArgs(config: RunnerConfig, args: readonly string[]): string[] {
  const globals = ["-o", "json"];
  if (config.server) globals.unshift("-s", config.server);
  return [...globals, ...args];
}

export async function runLoomloom(config: RunnerConfig, args: readonly string[]): Promise<unknown> {
  const fullArgs = buildArgs(config, args);
  const { stdout, stderr, exitCode } = await exec(config, fullArgs);
  if (exitCode !== 0) {
    const detail = redact((stderr || stdout).trim(), secretValues(config.env, config.credentialsFile));
    throw new LoomloomError(`loomloom ${args[0]} failed (exit ${exitCode}): ${detail}`, exitCode, detail);
  }
  return parseOutput(stdout);
}

export function parseOutput(stdout: string): unknown {
  const trimmed = stdout.trim();
  if (trimmed === "") return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return { text: trimmed };
  }
}

function exec(
  config: RunnerConfig,
  args: string[],
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      config.bin,
      args,
      { env: config.env, timeout: config.timeoutMs, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (!error) {
          resolvePromise({ stdout, stderr, exitCode: 0 });
          return;
        }
        if (error.killed) {
          reject(new LoomloomError(`loomloom timed out after ${config.timeoutMs} ms`, null, ""));
          return;
        }
        if (typeof error.code !== "number") {
          reject(new LoomloomError(`failed to start loomloom (${config.bin}): ${error.message}`, null, ""));
          return;
        }
        resolvePromise({ stdout, stderr, exitCode: error.code });
      },
    );
  });
}
