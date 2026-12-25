import { debugLog } from '../../core/log.ts';
import { finishCall, startCall } from '../../core/call.ts';
import { stringifyPayload } from '../../core/changes/output.ts';
import { loadConfig, type Config } from '../../core/config.ts';
import { buildMonitorView } from '../opencode/view.ts';
import { isReadOnlyTool } from '../shared/hooks.ts';

type Obj = Record<string, unknown>;

export type DshExecution = {
  name?: string;
  tool?: string;
  id?: string;
  callId?: string;
  callID?: string;
  sessionID?: string;
  sessionId?: string;
  session?: { id?: string; cwd?: string };
  arguments?: unknown;
  args?: unknown;
  input?: unknown;
  cwd?: string;
  workspace?: string;
};

export type DshContext = {
  on(event: string, listener: (...args: unknown[]) => unknown): unknown;
  get?: (name: string) => unknown;
  effect?: (fn: () => unknown, label?: string) => unknown;
  webServer?: { register(route: { kind: 'prefix' | 'exact'; path: string; handler: RouteHandler }): unknown };
};

type RouteRequest = {
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
};
type RouteResponse = {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
};
export type RouteHandler = (req: RouteRequest, res: RouteResponse) => void;

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function extractDshCall(execution: DshExecution): {
  sessionId: string;
  toolUseId: string;
  toolName: string;
  cwd: string;
  command?: string;
  readOnly: boolean;
} {
  const session = execution.session ?? {};
  const toolName = asString(execution.name) ?? asString(execution.tool) ?? 'unknown';
  const sessionId = asString(execution.sessionID) ?? asString(execution.sessionId) ?? asString(session.id) ?? 'deepseek-harness';
  const toolUseId =
    asString(execution.id) ?? asString(execution.callId) ?? asString(execution.callID) ?? `${toolName}:${sessionId}`;
  const cwd = asString(execution.cwd) ?? asString(session.cwd) ?? asString(execution.workspace) ?? process.cwd();
  const rawInput = execution.arguments ?? execution.args ?? execution.input;
  let input: Obj = {};
  if (typeof rawInput === 'string') {
    try {
      const parsed = JSON.parse(rawInput) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) input = parsed as Obj;
    } catch (err) {
      debugLog('adapters/deepseek-harness/index', err);
      input = {};
    }
  } else if (rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)) {
    input = rawInput as Obj;
  }
  const command = asString(input.command) ?? asString(input.cmd);
  return { sessionId, toolUseId, toolName, cwd, command, readOnly: isReadOnlyTool(toolName) };
}

export function extractDshOutput(result: unknown, decision: unknown): { text: string; exitCode: number | null } {
  // only unwrap text-bearing fields; a bare decision object like { kind: 'allow' } is not tool output
  const pickText = (value: unknown): string => {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'object') {
      const obj = value as Obj;
      for (const key of ['result', 'output', 'content', 'text']) {
        if (obj[key] != null) {
          const text = pickText(obj[key]);
          if (text) return text;
        }
      }
    }
    return '';
  };
  let text = pickText(decision);
  if (!text) text = pickText(result);
  if (!text && typeof result === 'string') text = result;
  const source = (decision && typeof decision === 'object' ? decision : result) as Obj | null;
  const innerResult =
    source && typeof source === 'object' && source.result && typeof source.result === 'object'
      ? (source.result as Obj)
      : null;
  const meta =
    (source && typeof source === 'object' ? (source.metadata as Obj | undefined) : undefined) ??
    (innerResult ? (innerResult.metadata as Obj | undefined) : undefined);
  const exitSource = meta ?? innerResult ?? source ?? {};
  const exitCode =
    typeof exitSource.exitCode === 'number'
      ? exitSource.exitCode
      : typeof exitSource.exit_code === 'number'
        ? exitSource.exit_code
        : null;
  return { text, exitCode };
}

export function isTrustedRequest(req: RouteRequest): boolean {
  const host = Array.isArray(req.headers?.host) ? req.headers?.host[0] : req.headers?.host;
  if (typeof host !== 'string') return false;
  let hostname: string;
  try {
    hostname = new URL(`http://${host}`).hostname;
  } catch (err) {
    debugLog('adapters/deepseek-harness/index', err);
    return false;
  }
  const loopback = hostname === 'localhost' || hostname === '[::1]' || /^127\.(\d{1,3}\.){2}\d{1,3}$/.test(hostname);
  if (!loopback) return false;
  if (req.headers?.['sec-fetch-site'] === 'cross-site') return false;
  const origin = Array.isArray(req.headers?.origin) ? req.headers?.origin[0] : req.headers?.origin;
  if (origin === undefined) return true;
  try {
    // same origin includes the port, not just the hostname
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch (err) {
    debugLog('adapters/deepseek-harness/index', err);
    return false;
  }
}

export function createViewHandler(getDataDir: () => string): RouteHandler {
  return (req, res) => {
    if (!isTrustedRequest(req)) {
      res.statusCode = 403;
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'forbidden' }));
      return;
    }
    let selected = 1;
    let cwd = '';
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const rawSelected = Number.parseInt(url.searchParams.get('selected') ?? '1', 10);
      if (Number.isFinite(rawSelected) && rawSelected > 0) selected = rawSelected;
      cwd = url.searchParams.get('cwd') ?? '';
    } catch (err) {
      debugLog('adapters/deepseek-harness/index', err);
      // keep defaults
    }
    const view = buildMonitorView(getDataDir(), cwd, selected);
    res.statusCode = 200;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(view));
  };
}

export function createDshPlugin(getConfig: () => Config = () => loadConfig()) {
  return {
    name: 'agent-hw-monitor',
    apply(ctx: DshContext): void {
      ctx.on('tools/pre-execute', async (...args: unknown[]) => {
        const execution = args[0] as DshExecution;
        const next = args[1] as () => unknown;
        try {
          const config = getConfig();
          const call = extractDshCall(execution);
          await startCall({
            platform: 'deepseek-harness',
            sessionId: call.sessionId,
            toolUseId: call.toolUseId,
            toolName: call.toolName,
            cwd: call.cwd,
            command: call.command,
            readOnly: call.readOnly,
            agentPid: process.pid,
            config,
          });
        } catch (err) {
          process.stderr.write(`agent-hw-monitor dsh pre-execute failed: ${String(err)}\n`);
        }
        return next();
      });

      ctx.on('tools/post-execute', async (...args: unknown[]) => {
        const execution = args[0] as DshExecution;
        const result = args[1];
        const next = args[2] as () => unknown;
        let decision: unknown;
        let nextError: unknown;
        try {
          decision = await next();
        } catch (err) {
          nextError = err;
        }
        try {
          const config = getConfig();
          const call = extractDshCall(execution);
          await finishCall({
            platform: 'deepseek-harness',
            sessionId: call.sessionId,
            toolUseId: call.toolUseId,
            output: extractDshOutput(result, decision),
            config,
          });
        } catch (err) {
          process.stderr.write(`agent-hw-monitor dsh post-execute failed: ${String(err)}\n`);
        }
        if (nextError !== undefined) throw nextError;
        return decision;
      });

      const webServer =
        (ctx.get?.('webServer') as DshContext['webServer'] | undefined) ?? ctx.webServer;
      if (webServer && typeof webServer.register === 'function') {
        const handler = createViewHandler(() => getConfig().dataDir);
        const register = (): unknown =>
          webServer.register({ kind: 'prefix', path: '/agent-hw-monitor/api', handler });
        if (typeof ctx.effect === 'function') ctx.effect(register, 'agent-hw-monitor: view api');
        else register();
      }
    },
  };
}

export const name = 'agent-hw-monitor';
export const apply = (ctx: DshContext): void => {
  createDshPlugin().apply(ctx);
};
