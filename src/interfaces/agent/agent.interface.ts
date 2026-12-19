export interface AgentToolCall {
  id: string;
  name: string;
  arguments: Record<string, any>;
}

export interface AgentMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  name?: string;
  toolCalls?: AgentToolCall[];
}

export interface AgentTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  requiresConfirmation?: boolean;
  execute: (args: Record<string, any>) => Promise<unknown>;
}

export interface AgentLlmTurnResult {
  content: string;
  toolCalls: AgentToolCall[];
}

export interface AgentRunResult {
  reply: string;
  steps: number;
  pendingConfirmation?: {
    toolName: string;
    arguments: Record<string, any>;
  };
}

/** Progress notifications emitted while the agent works; `text_reset` voids text already streamed this turn. */
export type AgentEvent =
  | { type: 'llm_start' }
  | { type: 'text_delta'; text: string }
  | { type: 'text_reset' }
  | { type: 'tool_start'; name: string }
  | { type: 'tool_end'; name: string; ok: boolean };

export type AgentEventListener = (event: AgentEvent) => void;

export interface AgentChatOptions {
  /** When present, LLM replies are requested in streaming mode. */
  onEvent?: AgentEventListener;
}
