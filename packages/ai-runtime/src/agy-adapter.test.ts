import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanvasAgentFile,
  classifyAgyStepStatus,
  parseAgyModelsOutput,
  resolveLocalModelSelection,
} from './agy-adapter.js';

describe('Antigravity Local Model Catalog Parser', () => {
  it('parses both tab-separated piped output and space-padded TTY output', () => {
    const sample = [
      'Fetching available models...',
      'gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)',
      'gemini-4-neon-high\tGemini 4 Neon (High)',
      'gemini-4-neon-medium\tGemini 4 Neon (Medium)',
      'gemini-4-neon-low\tGemini 4 Neon (Low)',
      'gemini-4-hydrogen-low          Gemini 4 Hydrogen (Low)',
      'gemini-4-hydrogen-medium       Gemini 4 Hydrogen (Medium)',
      'gemini-4-hydrogen-high         Gemini 4 Hydrogen (High)',
      'gemini-4-hydrogen-xhigh        Gemini 4 Hydrogen (XHigh)',
      'claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)',
      'claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)',
      'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
    ].join('\n');

    const catalog = parseAgyModelsOutput(sample, '/mock/agy');
    assert.equal(catalog.available, true);
    assert.equal(catalog.source, 'agy');
    assert.equal(catalog.families.length, 4);
    assert.equal(catalog.families[0].id, 'gemini-4-hydrogen');
    assert.deepEqual(catalog.families[0].efforts, ['low', 'medium', 'high', 'xhigh']);

    const neonExtra = resolveLocalModelSelection(catalog, 'gemini-4-neon', 'xhigh');
    assert.equal(neonExtra.slug, 'gemini-4-neon-xhigh');
    assert.equal(neonExtra.effort, 'xhigh');

    // Non-xhigh model gracefully steps down to high when xhigh is requested
    const sonnetFallback = resolveLocalModelSelection(catalog, 'claude-sonnet-5-5', 'xhigh');
    assert.equal(sonnetFallback.slug, 'claude-sonnet-5-5-high');
    assert.equal(sonnetFallback.effort, 'high');

    // Orchestrator stays fixed-effort
    const orch = resolveLocalModelSelection(catalog, 'gemini-pro-orchestrator-neon', 'low');
    assert.equal(orch.slug, 'gemini-pro-orchestrator-neon');
  });

  it('grants read_file and search_web tools in the generated canvas agent file', () => {
    const agentMd = buildCanvasAgentFile();
    assert.match(agentMd, /-\s+read_file/);
    assert.match(agentMd, /-\s+search_web/);
  });

  it('classifies search_web and read_file step updates into localized status text', () => {
    assert.equal(
      classifyAgyStepStatus({ step_type: 'tool_call', tool_name: 'search_web' }),
      '正在联网检索最新资料…'
    );
    assert.equal(
      classifyAgyStepStatus({ step_type: 'tool_use', call: { name: 'read_file', path: '/tmp/roi.png' } }),
      '正在查看画板参考图像…'
    );
    assert.equal(
      classifyAgyStepStatus({ step_type: 'search_web', state: 'RUNNING' }),
      '正在联网检索最新资料…'
    );
    assert.equal(
      classifyAgyStepStatus({ step_type: 'agent_response', text_delta: 'search_web read_file' }),
      null
    );
    assert.equal(
      classifyAgyStepStatus({ step_type: 'planner_thought', content: 'planning layout' }),
      null
    );
  });
});
