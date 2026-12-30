import { describe, expect, it } from 'vitest';
import { agentRunState } from './agent-run-state';

const NOW = Date.parse('2026-12-29T12:00:00Z');

describe('agentRunState', () => {
  it('tells a working run from one that fell silent', () => {
    expect(agentRunState(null, '2026-12-29T11:45:00Z', NOW)).toBe('running');
    expect(agentRunState(null, '2026-12-29T11:20:00Z', NOW)).toBe('stopped');
    expect(agentRunState('2026-12-29T10:00:00Z', '2026-12-29T10:00:00Z', NOW)).toBe('finished');
  });
});
