/**
 * DroidAgentProvider — first-class "droid" provider.
 *
 * Factory's Droid CLI (`droid exec -o acp`) speaks Agent Client Protocol
 * over stdio, so the provider is a thin typed wrapper over
 * AcpAgentProvider with Droid defaults. Verified against droid 1.24.0:
 * initialize → loadSession + promptCapabilities.image; session/new →
 * models.availableModels + modes (normal/spec/auto-low/auto-medium/
 * auto-high) + configOptions (model select, autonomy_level mode).
 */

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

/** Static capability advertisement for hello/catalog surfaces. */
export const DROID_CAPABILITIES: AgentCapabilityFlags = {
  ...NO_CAPABILITIES,
  streaming: true,
  reasoningSummary: true,
  toolEvents: true,
  interrupt: true,
  resume: true, // loadSession: true (verified against droid exec -o acp)
  modelSelection: true,
  modeSelection: true,
  permissionPrompts: true,
  mcpTools: true, // mcpServers param on session/new|load
  imageInput: true, // promptCapabilities.image: true
  slashCommands: true,
  usage: true,
  steer: false,
  thinkingOption: false, // reasoning effort is per-model _meta; not mapped yet
  goalMode: false,
  streamHistory: false,
};

/** Droid ACP session modes (session/new → modes.availableModes). */
export const DROID_MODES = [
  { id: "normal", label: "Auto (Off)" },
  { id: "spec", label: "Spec" },
  { id: "auto-low", label: "Auto (Low)" },
  { id: "auto-medium", label: "Auto (Medium)" },
  { id: "auto-high", label: "Auto (High)" },
] as const;

export interface DroidProviderOptions {
  /** binary on PATH; default "droid" */
  command?: string | null;
  /** extra args after "exec -o acp"; default none */
  args?: string[];
  env?: Record<string, string>;
}

export class DroidAgentProvider implements AgentProvider {
  readonly id = "droid";
  readonly displayName = "Droid";
  readonly capabilities: AgentCapabilityFlags;

  private readonly inner: AcpAgentProvider;

  constructor(opts: DroidProviderOptions = {}) {
    const command = opts.command ?? "droid";
    this.inner = new AcpAgentProvider({
      id: "droid",
      displayName: "Droid",
      command,
      args: ["exec", "-o", "acp", ...(opts.args ?? [])],
      ...(opts.env ? { env: opts.env } : {}),
      // session-level refinement: droid's initialize reports
      // loadSession + promptCapabilities.image and session/new returns
      // a model configOption + autonomy modes — the forced-false
      // provider defaults stay conservative, sessions tell the truth.
      sessionCapabilities: {
        modeSelection: true,
        modelSelection: true,
        imageInput: true,
      },
    });
    this.capabilities = { ...DROID_CAPABILITIES };
  }

  isAvailable(signal?: AbortSignal) {
    return this.inner.isAvailable(signal);
  }

  async fetchCatalog(_opts: FetchCatalogOptions): Promise<ProviderCatalog> {
    // Droid has no non-interactive model-list command; the per-session
    // configOptions carry the account's real model/mode lists, so the
    // honest catalog is modes-only with an empty model list (same
    // contract as the generic ACP providers).
    return {
      providerId: this.id,
      displayName: this.displayName,
      models: [],
      modes: DROID_MODES.map((m) => ({ ...m })),
      fetchedAt: Date.now(),
      capabilities: { ...this.capabilities },
    };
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
