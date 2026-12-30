export type AgentRunState = 'running' | 'finished' | 'stopped';

/** The same half hour after which `start_agent_run` takes over a silent run. */
const SILENT_AFTER_MS = 30 * 60_000;

export function agentRunState(
  finishedAt: string | null,
  heartbeatAt: string,
  now: number,
): AgentRunState {
  if (finishedAt) return 'finished';
  return now - Date.parse(heartbeatAt) < SILENT_AFTER_MS ? 'running' : 'stopped';
}
