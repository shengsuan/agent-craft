import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { type RunnerConfig, resolveInside, runLoomloom } from "./runner.js";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: z.ZodRawShape;
  readOnly: boolean;
  handler: (input: Record<string, unknown>) => Promise<unknown>;
}

export function toolResult(value: unknown): ToolResult {
  return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] };
}

export function errorResult(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

const workbookPath = (config: RunnerConfig, value: string) => resolveInside(config.workDir, value);

export function buildTools(config: RunnerConfig): ToolDefinition[] {
  const run = (args: string[]) => runLoomloom(config, args);

  return [
    {
      name: "loomloom_doctor",
      description: "Check LoomLoom server reachability and whether the saved credential is valid. Run this first.",
      inputSchema: {},
      readOnly: true,
      handler: () => run(["doctor"]),
    },
    {
      name: "loomloom_balance",
      description: "Show the settled CNY balance of the current LoomLoom account.",
      inputSchema: {},
      readOnly: true,
      handler: () => run(["balance"]),
    },
    {
      name: "loomloom_template_list",
      description: "List published official LoomLoom templates (id, name, scenario, input summary).",
      inputSchema: {},
      readOnly: true,
      handler: () => run(["template", "list"]),
    },
    {
      name: "loomloom_template_schema",
      description: "Show the field schema for one official template: required/optional fields, accepted values, enums and instructions.",
      inputSchema: { templateId: z.string().min(1).describe("Template id, e.g. text-image-video-v1") },
      readOnly: true,
      handler: ({ templateId }) => run(["template", "schema", String(templateId)]),
    },
    {
      name: "loomloom_template_download",
      description: "Download the official workbook (.xlsx) for a template into the work directory. Fill it in, then validate and precheck it.",
      inputSchema: {
        templateId: z.string().min(1),
        fileName: z.string().min(1).regex(/^[\w.-]+\.xlsx$/, "file name must be a plain .xlsx name").optional(),
      },
      readOnly: false,
      handler: ({ templateId, fileName }) => {
        const target = workbookPath(config, fileName ? String(fileName) : `${templateId}-${Date.now()}.xlsx`);
        mkdirSync(config.workDir, { recursive: true });
        return run(["template", "download", String(templateId), "-f", target]).then((r) => ({ ...(r as object), path: target }));
      },
    },
    {
      name: "loomloom_template_validate",
      description: "Validate a filled template workbook without submitting. Path is relative to the work directory or an absolute path inside it.",
      inputSchema: {
        templateId: z.string().min(1),
        workbookPath: z.string().min(1),
      },
      readOnly: true,
      handler: ({ templateId, workbookPath: wb }) =>
        run(["template", "validate-file", String(templateId), workbookPath(config, String(wb))]),
    },
    {
      name: "loomloom_template_precheck",
      description: "Estimate the cost of a filled workbook and check the account balance. Does not submit or charge.",
      inputSchema: {
        templateId: z.string().min(1),
        workbookPath: z.string().min(1),
      },
      readOnly: true,
      handler: ({ templateId, workbookPath: wb }) =>
        run(["template", "precheck-file", String(templateId), workbookPath(config, String(wb))]),
    },
    {
      name: "loomloom_template_submit",
      description:
        "Submit a filled workbook as a paid generation run. Charges the account. Requires confirm=true, and the workbook must have passed validate and precheck first.",
      inputSchema: {
        templateId: z.string().min(1),
        workbookPath: z.string().min(1),
        confirm: z.literal(true).describe("Must be true. Confirms the user has approved the cost shown by precheck."),
        clientRequestId: z.string().min(8).max(128).optional(),
      },
      readOnly: false,
      handler: ({ templateId, workbookPath: wb, clientRequestId }) =>
        run([
          "template",
          "submit-file",
          String(templateId),
          workbookPath(config, String(wb)),
          "--client-request-id",
          String(clientRequestId ?? `mcp-${randomUUID()}`),
        ]),
    },
    {
      name: "loomloom_run_get",
      description: "Get the current status and cost of a run. Poll this until status is completed, failed or cancelled.",
      inputSchema: { runId: z.string().min(1) },
      readOnly: true,
      handler: ({ runId }) => run(["run", "get", String(runId)]),
    },
    {
      name: "loomloom_run_result_rows",
      description: "List per-row results for a run, joined with the input snapshot.",
      inputSchema: { runId: z.string().min(1) },
      readOnly: true,
      handler: ({ runId }) => run(["run", "result-rows", String(runId)]),
    },
    {
      name: "loomloom_artifact_list",
      description: "List output artifacts (videos, images, text) for a run, including access URLs that expire.",
      inputSchema: { runId: z.string().min(1) },
      readOnly: true,
      handler: ({ runId }) => run(["artifact", "list", String(runId)]),
    },
    {
      name: "loomloom_artifact_download",
      description: "Download a run's artifacts into a subdirectory of the work directory and return the saved file paths.",
      inputSchema: {
        runId: z.string().min(1),
        subdir: z.string().min(1).regex(/^[\w.-]+$/, "subdir must be a plain name").optional(),
      },
      readOnly: false,
      handler: ({ runId, subdir }) => {
        const dir = resolveInside(config.workDir, join(String(subdir ?? `run-${runId}`)));
        mkdirSync(dir, { recursive: true });
        return run(["artifact", "download", String(runId), "-d", dir]).then((r) => ({
          directory: dir,
          files: r,
        }));
      },
    },
  ];
}
