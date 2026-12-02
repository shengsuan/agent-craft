#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildTools, errorResult, toolResult } from "./tools.js";
import { loadConfig } from "./runner.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const server = new McpServer({ name: "loomloom", version: "0.1.0" });

  for (const tool of buildTools(config)) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: { readOnlyHint: tool.readOnly, destructiveHint: !tool.readOnly, openWorldHint: true },
      },
      async (input) => {
        try {
          return toolResult(await tool.handler(input as Record<string, unknown>));
        } catch (error) {
          return errorResult(error instanceof Error ? error.message : String(error));
        }
      },
    );
  }

  await server.connect(new StdioServerTransport());
}

main().catch((error) => {
  process.stderr.write(`loomloom-mcp: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
