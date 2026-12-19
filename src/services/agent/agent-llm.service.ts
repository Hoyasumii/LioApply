import { Injectable, Logger } from '@nestjs/common';
import { LioApplyHomeService } from '../../config/lioapply-home.service';
import { AgentAiProvider } from '../../interfaces/agent-config/agent-config.interface';
import {
  AgentEventListener,
  AgentLlmTurnResult,
  AgentMessage,
  AgentTool,
  AgentToolCall,
} from '../../interfaces/agent/agent.interface';
import { firstEnv } from '../../utils/env';
import { readSseData } from '../../utils/sse';
import { BUILTIN_PROVIDER_PRESETS } from '../classifier/providers';

const LLM_TIMEOUT_MS = 45000;

@Injectable()
export class AgentLlmService {
  private readonly logger = new Logger(AgentLlmService.name);

  constructor(private readonly homeService: LioApplyHomeService) {}

  async generateTurn(
    messages: AgentMessage[],
    tools: AgentTool[],
    onEvent?: AgentEventListener,
  ): Promise<AgentLlmTurnResult> {
    const cfg = this.homeService.readConfig();
    const chain: AgentAiProvider[] = [
      cfg.ai.provider,
      ...(cfg.ai.fallbackProviders || []),
    ].filter((v, i, arr) => arr.indexOf(v) === i);

    const errors: string[] = [];
    for (const provider of chain) {
      let streamed = false;
      const onText = onEvent
        ? (text: string) => {
            if (!text) return;
            streamed = true;
            onEvent({ type: 'text_delta', text });
          }
        : undefined;
      try {
        if (provider === 'gemini') {
          return await this.callGemini(messages, tools, cfg.ai.model, onText);
        }
        return await this.callOpenAiCompatible(
          provider,
          messages,
          tools,
          provider === cfg.ai.provider ? cfg.ai.model : undefined,
          onText,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${provider}: ${msg}`);
        if (streamed) onEvent?.({ type: 'text_reset' });
        this.logger.warn(`⚠️ Agent LLM (${provider}) falhou: ${msg}`);
      }
    }

    throw new Error(
      `Todos os providers do agente falharam: ${errors.join(' | ')}`,
    );
  }

  private async callOpenAiCompatible(
    provider: Exclude<AgentAiProvider, 'gemini'>,
    messages: AgentMessage[],
    tools: AgentTool[],
    modelOverride?: string,
    onText?: (text: string) => void,
  ): Promise<AgentLlmTurnResult> {
    const preset = BUILTIN_PROVIDER_PRESETS.find((p) => p.id === provider);
    if (!preset) {
      throw new Error(`Provider desconhecido: ${provider}`);
    }
    const keyEnvs = preset.keyEnvs || [];
    const apiKey = keyEnvs.length ? firstEnv(keyEnvs) : undefined;
    if (preset.requiresKey && !apiKey) {
      throw new Error(`API key ausente (${keyEnvs.join(' / ')})`);
    }

    const model = modelOverride || preset.model;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    };

    const body = {
      model,
      temperature: 0.2,
      ...(onText ? { stream: true } : {}),
      messages: messages.map((m) => ({
        role: m.role,
        content: m.content,
        ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
        ...(m.toolCalls?.length
          ? {
              tool_calls: m.toolCalls.map((tc) => ({
                id: tc.id,
                type: 'function',
                function: {
                  name: tc.name,
                  arguments: JSON.stringify(tc.arguments),
                },
              })),
            }
          : {}),
      })),
      ...(tools.length
        ? {
            tools: tools.map((t) => ({
              type: 'function',
              function: {
                name: t.name,
                description: t.description,
                parameters: t.parameters,
              },
            })),
          }
        : {}),
    };

    const request = () =>
      this.fetchWithTimeout(preset.baseUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });

    let { res, keepAlive, done } = await request();
    try {
      if (res.status === 429) {
        const errText = await res.text();
        const match = /try again in (\d+(?:\.\d+)?)\s*(ms|s)/i.exec(errText);
        const waitMs = match
          ? Number(match[1]) * (match[2].toLowerCase() === 's' ? 1000 : 1)
          : 0;
        if (waitMs <= 0 || waitMs > 5000) {
          throw new Error(`HTTP 429: ${errText}`);
        }
        done();
        await new Promise((r) => setTimeout(r, Math.ceil(waitMs) + 150));
        ({ res, keepAlive, done } = await request());
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${await res.text()}`);
      }
      if (onText && this.isEventStream(res)) {
        return await this.readOpenAiStream(res, onText, keepAlive);
      }
      const result = this.parseOpenAiMessage(await res.json());
      onText?.(result.content);
      return result;
    } finally {
      done();
    }
  }

  /** Aborts after a period of inactivity: `keepAlive` restarts the clock, `done` stops it. */
  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
  ): Promise<{ res: Response; keepAlive: () => void; done: () => void }> {
    const controller = new AbortController();
    const timer = setTimeout(
      () =>
        controller.abort(
          new Error(`Sem resposta do provedor por ${LLM_TIMEOUT_MS / 1000}s`),
        ),
      LLM_TIMEOUT_MS,
    );
    const done = () => clearTimeout(timer);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      return { res, keepAlive: () => void timer.refresh(), done };
    } catch (err) {
      done();
      throw err;
    }
  }

  /** Some OpenAI-compatible servers ignore `stream: true` and answer with plain JSON. */
  private isEventStream(res: Response): boolean {
    return Boolean(
      res.body && res.headers.get('content-type')?.includes('event-stream'),
    );
  }

  private async readOpenAiStream(
    res: Response,
    onText: (text: string) => void,
    keepAlive: () => void,
  ): Promise<AgentLlmTurnResult> {
    let content = '';
    let finished = false;
    const calls: Array<{
      index?: number;
      id?: string;
      name: string;
      args: string;
    }> = [];

    for await (const data of readSseData(res.body!, keepAlive)) {
      if (data === '[DONE]') {
        finished = true;
        break;
      }
      const chunk = JSON.parse(data);
      if (chunk.error) {
        throw new Error(chunk.error.message || JSON.stringify(chunk.error));
      }
      const choice = chunk.choices?.[0];
      if (choice?.finish_reason) finished = true;
      if (typeof choice?.delta?.content === 'string') {
        content += choice.delta.content;
        onText(choice.delta.content);
      }
      for (const tc of choice?.delta?.tool_calls || []) {
        // A new id always starts a call: Ollama sends several calls under index 0.
        let call = tc.id
          ? calls.find((c) => c.id === tc.id)
          : calls.findLast((c) => c.index === tc.index);
        if (!call) {
          call = { index: tc.index, id: tc.id, name: '', args: '' };
          calls.push(call);
        }
        if (tc.function?.name) call.name = tc.function.name;
        const args = tc.function?.arguments;
        if (args) {
          call.args += typeof args === 'string' ? args : JSON.stringify(args);
        }
      }
    }

    if (!finished) throw new Error('Resposta interrompida pelo provedor');
    return {
      content,
      toolCalls: calls.map((c, idx) => ({
        id: c.id || `call_${idx}`,
        name: c.name,
        arguments: this.safeParseArgs(c.args),
      })),
    };
  }

  private parseOpenAiMessage(data: any): AgentLlmTurnResult {
    const msg = data?.choices?.[0]?.message || {};
    const toolCalls: AgentToolCall[] = (msg.tool_calls || []).map(
      (tc: any, idx: number) => ({
        id: tc.id || `call_${idx}`,
        name: tc.function?.name || '',
        arguments: this.safeParseArgs(tc.function?.arguments),
      }),
    );

    return {
      content: typeof msg.content === 'string' ? msg.content : '',
      toolCalls,
    };
  }

  private async callGemini(
    messages: AgentMessage[],
    tools: AgentTool[],
    modelOverride?: string,
    onText?: (text: string) => void,
  ): Promise<AgentLlmTurnResult> {
    const geminiPreset = BUILTIN_PROVIDER_PRESETS.find(
      (p) => p.id === 'gemini',
    );
    const apiKey = firstEnv(geminiPreset?.keyEnvs || ['GEMINI_API_KEY']);
    if (!apiKey) throw new Error('GEMINI_API_KEY ausente');

    const model =
      modelOverride || geminiPreset?.model || 'gemini-2.5-flash-lite';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:${onText ? 'streamGenerateContent?alt=sse&' : 'generateContent?'}key=${apiKey}`;

    const systemMsg = messages.find((m) => m.role === 'system')?.content;
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => {
        if (m.role === 'tool') {
          return {
            role: 'user',
            parts: [
              {
                functionResponse: {
                  name: m.name || 'tool',
                  response: { result: m.content },
                },
              },
            ],
          };
        }
        if (m.role === 'assistant' && m.toolCalls?.length) {
          return {
            role: 'model',
            parts: m.toolCalls.map((tc) => ({
              functionCall: { name: tc.name, args: tc.arguments },
            })),
          };
        }
        return {
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        };
      });

    const { res, keepAlive, done } = await this.fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(systemMsg
          ? { systemInstruction: { parts: [{ text: systemMsg }] } }
          : {}),
        contents,
        ...(tools.length
          ? {
              tools: [
                {
                  functionDeclarations: tools.map((t) => ({
                    name: t.name,
                    description: t.description,
                    parameters: t.parameters,
                  })),
                },
              ],
            }
          : {}),
      }),
    });

    try {
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${await res.text()}`);
      }
      if (!onText) {
        const data = (await res.json()) as any;
        return this.parseGeminiParts(
          data?.candidates?.[0]?.content?.parts || [],
          '\n',
        );
      }

      const parts: any[] = [];
      let finished = false;
      for await (const data of readSseData(res.body!, keepAlive)) {
        const chunk = JSON.parse(data);
        if (chunk.error) {
          throw new Error(chunk.error.message || JSON.stringify(chunk.error));
        }
        const candidate = chunk.candidates?.[0];
        if (candidate?.finishReason || chunk.promptFeedback?.blockReason) {
          finished = true;
        }
        for (const part of candidate?.content?.parts || []) {
          parts.push(part);
          if (typeof part.text === 'string') onText(part.text);
        }
      }
      if (!finished) throw new Error('Resposta interrompida pelo provedor');
      return this.parseGeminiParts(parts, '');
    } finally {
      done();
    }
  }

  private parseGeminiParts(
    parts: any[],
    textSeparator: string,
  ): AgentLlmTurnResult {
    const toolCalls: AgentToolCall[] = parts
      .filter((p) => p.functionCall)
      .map((p, idx) => ({
        id: `gemini_call_${idx}`,
        name: p.functionCall.name,
        arguments: p.functionCall.args || {},
      }));
    return {
      content: parts
        .filter((p) => typeof p.text === 'string')
        .map((p) => p.text)
        .join(textSeparator),
      toolCalls,
    };
  }

  private safeParseArgs(raw: unknown): Record<string, any> {
    if (raw && typeof raw === 'object') return raw as Record<string, any>;
    if (typeof raw !== 'string' || !raw.trim()) return {};
    try {
      return JSON.parse(raw) as Record<string, any>;
    } catch {
      return {};
    }
  }
}
