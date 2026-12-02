# loomloom-mcp

MCP server that wraps the [LoomLoom CLI](https://github.com/cogfoundry-labs/loomloom) so an MCP-capable agent can discover official templates, fill and validate workbooks, estimate cost, submit paid runs, and download outputs.

The upstream project ships a Go CLI and no MCP server. This package calls the `loomloom` binary with `-o json` and exposes its commands as MCP tools.

## Requirements

- Node.js 20+
- `loomloom` CLI on PATH (or set `LOOMLOOM_BIN`), logged in with `loomloom login` or a valid API token

## Run

Once published, MCP clients start it with:

```sh
npx -y loomloom-mcp
```

## Build and test

```sh
npm ci
npm test
```

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `LOOMLOOM_BIN` | `loomloom` | Path to the CLI binary |
| `LOOMLOOM_SERVER` | CLI default | LoomLoom server URL, e.g. `https://loomloom.shengsuanyun.com/loom/v1` |
| `LOOMLOOM_MCP_WORKDIR` | `~/loomloom-work` | Only directory workbooks and artifacts are read from or written to |
| `LOOMLOOM_MCP_TIMEOUT_MS` | `120000` | Per-CLI-call timeout |
| `LOOMLOOM_MCP_CREDENTIALS_FILE` | CLI config path | Used to redact the saved token from error messages |

Tokens are never accepted as tool arguments. Authenticate through the CLI.

## Tools

| Tool | Paid | Purpose |
|---|---|---|
| `loomloom_doctor` | no | Check server reachability and credential validity |
| `loomloom_balance` | no | Show settled CNY balance |
| `loomloom_template_list` | no | List official templates |
| `loomloom_template_schema` | no | Show one template's fields and enums |
| `loomloom_template_download` | no | Download a template workbook into the work directory |
| `loomloom_template_validate` | no | Validate a filled workbook |
| `loomloom_template_precheck` | no | Estimate cost without submitting |
| `loomloom_template_submit` | **yes** | Submit a paid run; requires `confirm: true` |
| `loomloom_run_get` | no | Get run status and cost |
| `loomloom_run_result_rows` | no | Per-row results |
| `loomloom_artifact_list` | no | List outputs with expiring access URLs |
| `loomloom_artifact_download` | no | Save outputs into the work directory |

Recommended order: `doctor` → `template_schema` → `template_download` → fill the workbook → `template_validate` → `template_precheck` → confirm the cost with the user → `template_submit` → `run_get` until terminal → `artifact_download`.

## Safety

- Workbook, download and artifact paths must stay inside `LOOMLOOM_MCP_WORKDIR`.
- `loomloom_template_submit` is the only tool that charges the account. It rejects any call without `confirm: true`.
- Error messages have known token values replaced with `[REDACTED]`.
