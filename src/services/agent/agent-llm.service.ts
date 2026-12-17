import { Injectable, Logger } from '@nestjs/common';
import { LioApplyHomeService } from '../../config/lioapply-home.service';
import { AgentAiProvider } from '../../interfaces/agent-config/agent-config.interface';
import {
  AgentLlmTurnResult,
  AgentMessage,
  AgentTool,
  AgentToolCall,
} from '../../interfaces/agent/agent.interface';
import { firstEnv } from '../../utils/env';
import { BUILTIN_PROVIDER_PRESETS } from '../classifier/providers';

@Injectable()
export class AgentLlmService {
  private readonly logger = new Logger(AgentLlmService.name);

  constructor(private readonly homeService: LioApplyHomeService) {}

  async generateTurn(
    messages: AgentMessage[],
    tools: AgentTool[],
  ): Promise<AgentLlmTurnResult> {
    const cfg = this.homeService.readConfig();
    const chain: AgentAiProvider[] = [
      cfg.ai.provider,
      ...(cfg.ai.fallbackProviders || []),
    ].filter((v, i, arr) => arr.indexOf(v) === i);

    const errors: string[] = [];
    for (const provider of chain) {
      try {
        if (provider === 'gemini') {
          return await this.callGemini(messages, tools, cfg.ai.model);
        }
        return await this.callOpenAiCompatible(
          provider,
          messages,
          tools,
          provider === cfg.ai.provider ? cfg.ai.model : undefined,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${provider}: ${msg}`);
        this.logger.warn(`⚠️ Agent LLM (${provider}) falhou: ${msg}`);
      }
    }

    throw new Error(`Todos os providers do agente falharam: ${errors.join(' | ')}`);
  }

  private async callOpenAiCompatible(
    provider: Exclude<AgentAiProvider, 'gemini'>,
    messages: AgentMessage[],
    tools: AgentTool[],
    modelOverride?: string,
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

    let res = await fetch(preset.baseUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45000),
    });
    if (res.status === 429) {
      const errText = await res.text();
      const match = /try again in (\d+(?:\.\d+)?)\s*(ms|s)/i.exec(errText);
      const waitMs = match
        ? Number(match[1]) * (match[2].toLowerCase() === 's' ? 1000 : 1)
        : 0;
      if (waitMs > 0 && waitMs <= 5000) {
        await new Promise((r) => setTimeout(r, Math.ceil(waitMs) + 150));
        res = await fetch(preset.baseUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(45000),
        });
      } else {
        throw new Error(`HTTP 429: ${errText}`);
      }
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${await res.text()}`);
    }

    const data = (await res.json()) as any;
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
  ): Promise<AgentLlmTurnResult> {
    const geminiPreset = BUILTIN_PROVIDER_PRESETS.find((p) => p.id === 'gemini');
    const apiKey = firstEnv(geminiPreset?.keyEnvs || ['GEMINI_API_KEY']);
    if (!apiKey) throw new Error('GEMINI_API_KEY ausente');

    const model = modelOverride || geminiPreset?.model || 'gemini-2.5-flash-lite';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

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

    const res = await fetch(url, {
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
      signal: AbortSignal.timeout(45000),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${await res.text()}`);
    }

    const data = (await res.json()) as any;
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const textParts = parts
      .filter((p: any) => typeof p.text === 'string')
      .map((p: any) => p.text);
    const toolCalls: AgentToolCall[] = parts
      .filter((p: any) => p.functionCall)
      .map((p: any, idx: number) => ({
        id: `gemini_call_${idx}`,
        name: p.functionCall.name,
        arguments: p.functionCall.args || {},
      }));

    return {
      content: textParts.join('\n'),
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
