export interface ToolDefinition {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ProviderRequest {
  modelId: string;
  prompt: string;
  messages?: Array<{ role: string; content?: string; tool_call_id?: string; tool_calls?: ToolCall[] }>;
  tools?: ToolDefinition[];
  toolChoice?: string;
  options?: {
    maxTokens?: number;
    timeoutMs?: number;
    /** Ordered model IDs to try when the primary model fails with a retryable provider error. */
    fallbackModelIds?: string[];
  };
  correlationId: string;
  thinking?: string;
}

export interface ProviderUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ProviderResponse {
  modelId: string;
  text: string;
  toolCalls?: ToolCall[];
  finishReason?: string;
  usage?: ProviderUsage;
}

export interface ProviderAdapter {
  id: string;
  name: string;
  capabilities: string[];
  invoke(request: ProviderRequest, signal?: AbortSignal): Promise<ProviderResponse>;
  stream?(request: ProviderRequest, onChunk: (chunk: string) => void, signal?: AbortSignal): Promise<ProviderResponse>;
}