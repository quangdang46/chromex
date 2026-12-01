/**
 * DevinAgentProvider — first-class "devin" provider.
 *
 * Devin CLI (`devin acp`) speaks Agent Client Protocol over stdio, so the
 * provider is a thin typed wrapper over AcpAgentProvider with Devin
 * defaults: `devin acp` spawn spec, a real catalog parsed from
 * `devin models list --format json`, and the session modes Devin
 * advertises (Code/Smart/Ask/Plan/Bypass Permissions).
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

import {
  NO_CAPABILITIES,
  type AgentCapabilityFlags,
  type AgentProvider,
  type AgentSession,
  type AgentSessionConfig,
  type FetchCatalogOptions,
  type LaunchContext,
  type ProviderCatalog,
} from "@codex-sidepanel/shared";

import { AcpAgentProvider } from "../acp/provider.js";

const execFileAsync = promisify(execFile);

/** Static capability advertisement for hello/catalog surfaces. The
 *  AcpAgentProvider base is conservative (modeSelection/imageInput
 *  forced false); Devin's ACP server provably supports both, so the
 *  provider refines them — mirrored here for pre-registration use. */
export const DEVIN_CAPABILITIES: AgentCapabilityFlags = {
  ...NO_CAPABILITIES,
  streaming: true,
  reasoningSummary: true,
  toolEvents: true,
  interrupt: true,
  resume: true, // loadSession: true (verified against devin acp)
  modelSelection: true,
  modeSelection: true,
  permissionPrompts: true,
  mcpTools: true, // mcpServers param on session/new|load
  imageInput: true, // promptCapabilities.image: true
  slashCommands: true,
  usage: true,
  steer: false,
  thinkingOption: false,
  goalMode: false,
  streamHistory: false,
};

/** Devin ACP session modes (session/new → modes.availableModes). */
export const DEVIN_MODES = [
  { id: "accept-edits", label: "Code" },
  { id: "smart", label: "Smart" },
  { id: "ask", label: "Ask" },
  { id: "plan", label: "Plan" },
  { id: "bypass", label: "Bypass Permissions" },
] as const;

export interface DevinProviderOptions {
  /** binary on PATH; default "devin" */
  command?: string | null;
  /** extra args after "acp"; default none */
  args?: string[];
  env?: Record<string, string>;
}

interface DevinModelsJson {
  families?: Array<{
    variants?: Array<{
      model_uid?: string;
      label?: string;
      description?: string;
      cost_summary?: string;
    }>;
  }>;
}

export class DevinAgentProvider implements AgentProvider {
  readonly id = "devin";
  readonly displayName = "Devin";
  readonly capabilities: AgentCapabilityFlags;

  private readonly inner: AcpAgentProvider;
  private readonly command: string;

  constructor(opts: DevinProviderOptions = {}) {
    this.command = opts.command ?? "devin";
    this.inner = new AcpAgentProvider({
      id: "devin",
      displayName: "Devin",
      command: this.command,
      args: ["acp", ...(opts.args ?? [])],
      ...(opts.env ? { env: opts.env } : {}),
      // session-level refinement: devin's initialize reports
      // loadSession + promptCapabilities.image and session/new returns
      // a mode configOption — the forced-false provider defaults stay
      // conservative for catalog/hello, sessions tell the truth.
      sessionCapabilities: {
        modeSelection: true,
        modelSelection: true,
        imageInput: true,
      },
      // devin's ACP `model` configOption only accepts the two built-in
      // swe-* ids; the real account catalog (devin models list) is
      // selected via `devin acp --model <uid>` at spawn instead.
      sessionArgs: (config) => (config.model ? ["--model", config.model] : []),
    });
    this.capabilities = { ...DEVIN_CAPABILITIES };
  }

  isAvailable(signal?: AbortSignal) {
    return this.inner.isAvailable(signal);
  }

  async fetchCatalog(_opts: FetchCatalogOptions): Promise<ProviderCatalog> {
    return {
      providerId: this.id,
      displayName: this.displayName,
      models: await this.#fetchModels(),
      modes: DEVIN_MODES.map((m) => ({ ...m })),
      fetchedAt: Date.now(),
      capabilities: { ...this.capabilities },
    };
  }

  /** `devin models list --format json` → flat variant list. Any failure
   *  degrades to an empty model list — the per-session configOptions
   *  still expose whatever the account can actually use. */
  async #fetchModels() {
    try {
      const { stdout } = await execFileAsync(
        this.command,
        ["models", "list", "--format", "json"],
        { timeout: 15_000, maxBuffer: 8 * 1024 * 1024 },
      );
      const parsed = JSON.parse(stdout) as DevinModelsJson;
      const models: ProviderCatalog["models"] = [];
      const seen = new Set<string>();
      for (const family of parsed.families ?? []) {
        for (const v of family.variants ?? []) {
          const id = v.model_uid;
          if (!id || seen.has(id)) continue;
          seen.add(id);
          models.push({
            id,
            label: v.label ?? id,
            ...(v.description || v.cost_summary
              ? { description: [v.description, v.cost_summary].filter(Boolean).join(" — ") }
              : {}),
          });
        }
      }
      return models;
    } catch {
      return [];
    }
  }

  createSession(config: AgentSessionConfig, ctx: LaunchContext): Promise<AgentSession> {
    return this.inner.createSession(config, ctx);
  }

  resumeSession(
    handle: Parameters<AgentProvider["resumeSession"]>[0],
    config: Parameters<AgentProvider["resumeSession"]>[1],
    ctx: LaunchContext,
  ): Promise<AgentSession> {
    return this.inner.resumeSession(handle, config, ctx);
  }

  shutdown(): Promise<void> {
    return this.inner.shutdown();
  }
}
