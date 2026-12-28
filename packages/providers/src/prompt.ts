import { scrubText } from '@virca/contracts';

export interface BuildMessagesInput {
  readonly system: string;
  readonly task: string;
  readonly context?: string | readonly string[];
  readonly constraints?: string | readonly string[];
}

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

function toArray(value: string | readonly string[] | undefined): string[] {
  if (value === undefined) return [];
  if (Array.isArray(value)) return [...value];
  return [value as string];
}

export function buildMessages(input: BuildMessagesInput): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: 'system', content: scrubText(input.system) }];

  const contextParts = toArray(input.context).map((s) => scrubText(s));
  const constraintParts = toArray(input.constraints).map((s) => scrubText(s));

  if (contextParts.length > 0 || constraintParts.length > 0) {
    const lines: string[] = [];
    if (contextParts.length > 0) {
      lines.push('Context:');
      for (const part of contextParts) lines.push(part);
    }
    if (constraintParts.length > 0) {
      lines.push('Constraints:');
      for (const part of constraintParts) lines.push(part);
    }
    messages.push({ role: 'user', content: lines.join('\n') });
  }

  messages.push({ role: 'user', content: scrubText(input.task) });
  return messages;
}