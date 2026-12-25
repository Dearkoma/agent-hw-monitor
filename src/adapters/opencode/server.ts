import { finishCall, startCall } from '../../core/call.ts';
import { stringifyPayload } from '../../core/changes/output.ts';
import { loadConfig, type Config } from '../../core/config.ts';
import { isReadOnlyTool } from '../shared/hooks.ts';

type ToolBeforeEvent = {
  tool: string;
  sessionID: string;
  id: string;
  input: unknown;
  codemode?: boolean;
};

type ToolResultLike = {
  content?: unknown;
  output?: unknown;
  metadata?: Record<string, unknown>;
};

type ToolAfterEvent = ToolBeforeEvent &
  (
    | { status: 'completed'; result?: ToolResultLike }
    | { status: 'error'; error?: { message?: string; metadata?: Record<string, unknown> } }
  );

type Registration = { dispose(): Promise<void> | void };

export type OpenCodePluginContext = {
  location?: { directory?: string };
  tool: {
    hook(
      name: 'execute.before' | 'execute.after',
      callback: (event: never) => Promise<void> | void,
    ): Promise<Registration>;
  };
};

export function extractOpenCodeOutput(event: ToolAfterEvent): { text: string; exitCode: number | null } {
  if (event.status === 'completed') {
    const result = event.result ?? {};
    let text = '';
    if (typeof result.content === 'string') {
      text = result.content;
    } else if (Array.isArray(result.content)) {
      text = result.content
        .map((item) => {
          if (item && typeof item === 'object' && 'text' in item) return String((item as { text?: unknown }).text ?? '');
          return '';
        })
        .join('');
    } else if (result.output !== undefined) {
      text = stringifyPayload(result.output);
    } else if (result.metadata !== undefined) {
      text = stringifyPayload(result.metadata);
    }
    const meta = result.metadata ?? {};
    const exitCode =
      typeof meta.exitCode === 'number' ? meta.exitCode : typeof meta.exit_code === 'number' ? meta.exit_code : null;
    return { text, exitCode };
  }
  const err = event.error ?? {};
  const meta = err.metadata ?? {};
  const exitCode = typeof meta.exitCode === 'number' ? meta.exitCode : 1;
  return { text: typeof err.message === 'string' ? err.message : 'tool error', exitCode };
}

function commandFromInput(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const obj = input as Record<string, unknown>;
  if (typeof obj.command === 'string') return obj.command;
  if (typeof obj.cmd === 'string') return obj.cmd;
  return undefined;
}

export function createOpenCodeServerPlugin(getConfig: () => Config = () => loadConfig()) {
  return {
    id: 'agent-hw-monitor',
    async setup(ctx: OpenCodePluginContext): Promise<() => Promise<void>> {
      const before = await ctx.tool.hook('execute.before', async (rawEvent) => {
        const event = rawEvent as unknown as ToolBeforeEvent;
        try {
          const config = getConfig();
          const tool = String(event.tool ?? 'unknown');
          await startCall({
            platform: 'opencode',
            sessionId: String(event.sessionID ?? 'opencode'),
            toolUseId: String(event.id),
            toolName: tool,
            cwd: ctx.location?.directory ?? process.cwd(),
            command: commandFromInput(event.input),
            readOnly: isReadOnlyTool(tool),
            agentPid: process.pid,
            config,
          });
        } catch (err) {
          process.stderr.write(`agent-hw-monitor opencode before failed: ${String(err)}\n`);
        }
      });

      const after = await ctx.tool.hook('execute.after', async (rawEvent) => {
        const event = rawEvent as unknown as ToolAfterEvent;
        try {
          const config = getConfig();
          await finishCall({
            platform: 'opencode',
            sessionId: String(event.sessionID ?? 'opencode'),
            toolUseId: String(event.id),
            output: extractOpenCodeOutput(event),
            config,
          });
        } catch (err) {
          process.stderr.write(`agent-hw-monitor opencode after failed: ${String(err)}\n`);
        }
      });

      return async () => {
        await before.dispose();
        await after.dispose();
      };
    },
  };
}

export default createOpenCodeServerPlugin();
