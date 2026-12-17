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
});
