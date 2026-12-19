import { Logger } from '@nestjs/common';
import { LioApplyHomeService } from '../../config/lioapply-home.service';
import { AgentEvent } from '../../interfaces/agent/agent.interface';
import { AgentLlmService } from './agent-llm.service';

const sse = (events: unknown[], done = true) =>
  new Response(
    events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') +
      (done ? 'data: [DONE]\n\n' : ''),
    { headers: { 'content-type': 'text/event-stream' } },
  );
const delta = (d: unknown, finish_reason: string | null = null) => ({
  choices: [{ delta: d, finish_reason }],
});

describe('AgentLlmService streaming', () => {
  const originalEnv = process.env;
  let fetchMock: jest.SpyInstance;
  let events: AgentEvent[];
  const onEvent = (e: AgentEvent) => events.push(e);

  const serviceFor = (provider: string, fallbackProviders: string[] = []) =>
    new AgentLlmService({
      readConfig: () => ({ ai: { provider, fallbackProviders } }),
    } as unknown as LioApplyHomeService);
  const bodyOf = (call: number) =>
    JSON.parse(
      (fetchMock.mock.calls as Array<[string, { body: string }]>)[call][1].body,
    ) as Record<string, unknown>;

  beforeEach(() => {
    process.env = { ...originalEnv, GROQ_API_KEY: 'k', GEMINI_API_KEY: 'k' };
    events = [];
    fetchMock = jest.spyOn(global, 'fetch');
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());
  afterAll(() => {
    process.env = originalEnv;
  });

  it('streams text and assembles tool calls from fragments', async () => {
    fetchMock.mockResolvedValueOnce(
      sse([
        delta({ content: 'Vou ' }),
        delta({ content: 'abrir.' }),
        delta({
          tool_calls: [
            { index: 0, id: 'a', function: { name: 'nav', arguments: '{"u' } },
          ],
        }),
        delta({
          tool_calls: [{ index: 0, function: { arguments: 'rl":"x"}' } }],
        }),
        // Ollama style: another call reusing index 0 with a new id.
        delta({
          tool_calls: [
            { index: 0, id: 'b', function: { name: 'close', arguments: '{}' } },
          ],
        }),
        delta({}, 'tool_calls'),
      ]),
    );
    const turn = await serviceFor('groq').generateTurn([], [], onEvent);
    expect(turn).toEqual({
      content: 'Vou abrir.',
      toolCalls: [
        { id: 'a', name: 'nav', arguments: { url: 'x' } },
        { id: 'b', name: 'close', arguments: {} },
      ],
    });
    expect(events).toEqual([
      { type: 'text_delta', text: 'Vou ' },
      { type: 'text_delta', text: 'abrir.' },
    ]);
    expect(bodyOf(0).stream).toBe(true);
  });

  it('voids partial text and falls back when a stream is cut short', async () => {
    fetchMock
      .mockResolvedValueOnce(sse([delta({ content: 'Meia' })], false))
      .mockResolvedValueOnce(
        sse(
          [
            { candidates: [{ content: { parts: [{ text: 'Inte' }] } }] },
            {
              candidates: [
                { content: { parts: [{ text: 'ira' }] }, finishReason: 'STOP' },
              ],
            },
          ],
          false,
        ),
      );
    const turn = await serviceFor('groq', ['gemini']).generateTurn(
      [],
      [],
      onEvent,
    );
    expect(turn.content).toBe('Inteira');
    expect(events.map((e) => e.type)).toEqual([
      'text_delta',
      'text_reset',
      'text_delta',
      'text_delta',
    ]);
    expect((fetchMock.mock.calls as Array<[string]>)[1][0]).toContain(
      ':streamGenerateContent?alt=sse&key=',
    );
  });

  it('reports errors sent inside the stream', async () => {
    fetchMock.mockResolvedValueOnce(sse([{ error: { message: 'quota' } }]));
    await expect(
      serviceFor('groq').generateTurn([], [], onEvent),
    ).rejects.toThrow('quota');
    expect(events).toEqual([]);
  });

  it('accepts plain JSON from servers that ignore stream, and does not stream without a listener', async () => {
    const json = () =>
      Response.json({ choices: [{ message: { content: 'oi' } }] });
    fetchMock.mockResolvedValueOnce(json()).mockResolvedValueOnce(json());
    const service = serviceFor('groq');
    expect((await service.generateTurn([], [], onEvent)).content).toBe('oi');
    expect(events).toEqual([{ type: 'text_delta', text: 'oi' }]);

    expect((await service.generateTurn([], [])).content).toBe('oi');
    expect(bodyOf(1)).not.toHaveProperty('stream');
  });

  it('retries a short 429 before failing over', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('try again in 1ms', { status: 429 }))
      .mockResolvedValueOnce(sse([delta({ content: 'ok' }, 'stop')]));
    const turn = await serviceFor('groq').generateTurn([], [], onEvent);
    expect(turn.content).toBe('ok');
  });
});
