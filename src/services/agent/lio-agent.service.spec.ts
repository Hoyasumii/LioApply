import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LioApplyHomeService } from '../../config/lioapply-home.service';
import { StagehandBrowserService } from '../browser/stagehand-browser.service';
import { AgentLlmService } from './agent-llm.service';
import { LioAgentService } from './lio-agent.service';

describe('LioAgentService', () => {
  let tmpDir: string;
  let homeService: LioApplyHomeService;
  let mockLlm: { generateTurn: jest.Mock };
  let mockBrowser: Partial<StagehandBrowserService>;
  let agent: LioAgentService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lioapply-agent-test-'));
    homeService = new LioApplyHomeService(tmpDir);
    mockLlm = { generateTurn: jest.fn() };
    mockBrowser = {
      safeLogin: jest.fn().mockResolvedValue({
        sessionId: 's1',
        url: 'https://www.linkedin.com/login',
        message: 'ok',
      }),
      navigate: jest.fn(),
      extract: jest.fn(),
      observe: jest.fn(),
      act: jest.fn(),
      uploadFile: jest.fn(),
      screenshot: jest.fn(),
      closeSession: jest.fn(),
      resumeAfterHandoff: jest.fn(),
    };
    agent = new LioAgentService(
      homeService,
      mockLlm as unknown as AgentLlmService,
      mockBrowser as StagehandBrowserService,
    );
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('executes onboarding config_update + cv_update tool calls and replies', async () => {
    mockLlm.generateTurn
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [
          {
            id: 'c1',
            name: 'config_update',
            arguments: {
              onboarded: true,
              profile: { targetRoles: ['Backend Node.js'], stack: ['NestJS'] },
            },
          },
          {
            id: 'c2',
            name: 'cv_update',
            arguments: { cv: { name: 'Ana Dev', skills: ['NestJS'] } },
          },
        ],
      })
      .mockResolvedValueOnce({
        content: 'Perfil e currículo salvos em ~/.lioapply!',
        toolCalls: [],
      });

    const res = await agent.chat(
      'cli',
      'Quero vagas de Backend Node.js com NestJS. Meu nome é Ana Dev.',
    );
    expect(res.reply).toContain('salvos');
    expect(res.steps).toBe(2);
    expect(homeService.isOnboarded()).toBe(true);
    expect(homeService.readCvYaml()).toEqual({
      name: 'Ana Dev',
      skills: ['NestJS'],
    });
  });

  it('pauses on requiresConfirmation tool and executes after user confirms', async () => {
    const submitExec = jest.fn().mockResolvedValue({ submitted: true });
    agent.registerTool({
      name: 'submit_demo',
      description: 'Demo confirmation tool',
      parameters: { type: 'object', properties: {} },
      requiresConfirmation: true,
      execute: submitExec,
    });

    mockLlm.generateTurn
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [{ id: 'c1', name: 'submit_demo', arguments: { id: 1 } }],
      })
      .mockResolvedValueOnce({
        content: 'Executado após confirmação!',
        toolCalls: [],
      });

    const first = await agent.chat('wa:1', 'Execute submit_demo');
    expect(first.pendingConfirmation?.toolName).toBe('submit_demo');
    expect(submitExec).not.toHaveBeenCalled();

    const second = await agent.chat('wa:1', 'sim');
    expect(submitExec).toHaveBeenCalledWith({ id: 1 });
    expect(second.reply).toBe('Executado após confirmação!');
  });

  it('pauses on CAPTCHA handoffUrl and resumes after user replies pronto', async () => {
    (mockBrowser.navigate as jest.Mock).mockResolvedValueOnce({
      sessionId: 's1',
      url: 'https://www.google.com/sorry/index',
      title: 'Sorry',
      blockedGate: 'captcha: CAPTCHA detectado',
      handoffId: 'h1',
      handoffUrl: 'http://127.0.0.1:45678/handoff/abc',
    });
    (mockBrowser.resumeAfterHandoff as jest.Mock).mockResolvedValueOnce({
      sessionId: 's1',
      url: 'https://www.google.com/search?q=react',
      title: 'Google Search',
      blockedGate: null,
    });

    mockLlm.generateTurn
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [
          {
            id: 'c1',
            name: 'browser_navigate',
            arguments: { url: 'https://www.google.com/search?q=react' },
          },
        ],
      })
      .mockResolvedValueOnce({
        content: 'CAPTCHA resolvido! Encontrei 3 vagas de React.',
        toolCalls: [],
      });

    const paused = await agent.chat('cli', 'Busque vagas de React');
    expect(paused.reply).toContain('http://127.0.0.1:45678/handoff/abc');

    const resumed = await agent.chat('cli', 'pronto');
    expect(mockBrowser.resumeAfterHandoff).toHaveBeenCalledWith('h1', 's1');
    expect(resumed.reply).toContain('Encontrei 3 vagas de React');
  });

  it('reports LLM and tool steps to onEvent', async () => {
    agent.registerTool({
      name: 'broken',
      description: 'fails',
      parameters: {},
      execute: () => Promise.reject(new Error('x')),
    });
    mockLlm.generateTurn
      .mockResolvedValueOnce({
        content: '',
        toolCalls: [
          { id: '1', name: 'config_read', arguments: {} },
          { id: '2', name: 'broken', arguments: {} },
        ],
      })
      .mockResolvedValueOnce({ content: 'ok', toolCalls: [] });
    const events: unknown[] = [];
    await agent.chat('cli', 'oi', { onEvent: (e) => events.push(e) });
    expect(events).toEqual([
      { type: 'llm_start' },
      { type: 'tool_start', name: 'config_read' },
      { type: 'tool_end', name: 'config_read', ok: true },
      { type: 'tool_start', name: 'broken' },
      { type: 'tool_end', name: 'broken', ok: false },
      { type: 'llm_start' },
    ]);
  });
});
