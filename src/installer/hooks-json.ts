import type { CliCommands } from '../adapters/types.ts';

type HookEntry = { matcher?: string; hooks?: Array<{ type?: string; command?: string }> };

export function isOurEntry(entry: unknown, marker: RegExp): boolean {
  const hooks = (entry as HookEntry | null)?.hooks;
  return (
    Array.isArray(hooks) &&
    hooks.some((h) => typeof h?.command === 'string' && marker.test(h.command))
  );
}

export function mergeHooksList(
  existing: Record<string, unknown>,
  event: string,
  matcher: string,
  command: string,
  marker: RegExp,
): Record<string, unknown> {
  const hooks: Record<string, unknown> = {
    ...((existing.hooks as Record<string, unknown> | undefined) ?? {}),
  };
  const current = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : [];
  const kept = current.filter((entry) => !isOurEntry(entry, marker));
  kept.push({ matcher, hooks: [{ type: 'command', command }] });
  hooks[event] = kept;
  return { ...existing, hooks };
}

export function reportPrompt(cmd: CliCommands, description: string): string {
  return [
    '---',
    `description: ${description}`,
    'allowed-tools: Bash',
    '---',
    'Run this command and show its full output verbatim:',
    '',
    '```',
    cmd.report(),
    '```',
    '',
  ].join('\n');
}

export function tomlReportCommand(cmd: CliCommands, description: string): string {
  return `description = "${description.replace(/"/g, '\\"')}"\nprompt = '''\nRun this command and show its full output verbatim:\n\n${cmd.report()}\n'''\n`;
}

export function tomlBasicString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}
