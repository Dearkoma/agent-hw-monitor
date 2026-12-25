/**
 * Best-effort paths (metric collectors, cleanup, statusline) degrade instead of failing the agent.
 * Set AGENT_HW_MONITOR_DEBUG=1 to surface why they fell back.
 */
export function debugLog(scope: string, err: unknown): void {
  if (process.env.AGENT_HW_MONITOR_DEBUG === '1') {
    process.stderr.write(`agent-hw-monitor[${scope}]: ${err instanceof Error ? err.message : String(err)}\n`);
  }
}
