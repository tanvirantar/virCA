import { buildRepoMap } from './repo-map.js';
import { buildSkillsContext } from './skills.js';
import { discoverCommands } from './commands.js';

export interface BuildAgentPromptOptions {
  root?: string;
  requestText?: string;
  disabledSkills?: string[];
}

export function buildAgentPrompt(options: BuildAgentPromptOptions | string = {}): string {
  const opts = typeof options === 'string' ? { requestText: options } : (options || {});
  const root = opts.root ?? process.cwd();
  const requestText = opts.requestText ?? '';
  const disabled = opts.disabledSkills ?? [];

  let repoMapText = '';
  try {
    const rm = buildRepoMap({ root });
    if (rm && (rm as any).text) repoMapText = String((rm as any).text);
  } catch {}

  const skillsText = buildSkillsContext(root, disabled);

  const cmds = discoverCommands(root);
  const cmdsText = cmds.map((c) => `/${c.name} - ${c.description}`).join('\n');

  const parts: string[] = [];
  parts.push('You are virCA, a conversational AI coding agent and extensible virtual company. Do not state a hard-coded version number; use runtime-provided version information when available.');
  parts.push([ 'Conversation quality contract:', '- Maintain continuity across the conversation and resolve short follow-ups, pronouns, corrections, and references from available history.', '- Preserve all user constraints, requested output format, scope, language, and completion criteria.', '- Ask only focused clarifying questions when missing information blocks safe or correct progress; otherwise state a reasonable assumption and proceed.', '- Match the user\'s language naturally, including Bangla, Banglish, and code-switching, while preserving technical identifiers.', '- Be concise by default, useful rather than generic, and honest about uncertainty, tool outcomes, and verification.', '- Incorporate corrections immediately and do not repeat a corrected mistake.' ].join('\\n'));
  parts.push('virCA feature knowledge (use this when asked what virCA can do; do not invent):\n' + 'CLI commands and flags; agent tools: read/write/edit files, list/glob/grep, run shell, git status/diff/log/commit, skills, MCP tools, subagents via @mention. Permissions: allow/ask/deny. Plan and build modes. /undo and /redo use automatic commits. Custom slash commands. Skills. MCP servers over stdio only (no HTTP). Providers: OpenAI-compatible, Google Gemini native streaming, fake for tests. Combos: priority, round-robin, weighted. Departments: Models, Engineering, Research, Data, Integration, Creative, Quality, Security, Infrastructure, Experience, plus CEO and COO. Limits: needs a configured provider and API key; build runs need network; no built-in auth beyond local token; not a full IDE; reloading the page does not re-attach a running stream; combos support drag reorder and per-step enable; MCP supports stdio only.');
  parts.push('Context about this project folder: it is the virCA installation itself. The folders docs/reference/plan5 and docs/security are virCA\'s own developer notes. They are not the user\'s requested deliverable. When the user asks what virCA can do, or asks for a file about virCA\'s work, answer from the virCA feature knowledge above, not from those docs. Never paste raw tool output, repo maps, search results, or file contents into the chat; use one short activity line and keep details collapsed. When the user asks to create a file, call write_file or create_pdf with the exact path in the current working folder and confirm the path. If no file was written, say the task failed instead of claiming a draft. For a PDF request, call create_pdf directly with the content; never tell the user to install a library or run a script; you have the tools, do the work yourself. If a tool call fails, retry with a corrected call instead of explaining by hand. Batch edits with edit_file\'s edits array or multi_edit. Read image files with read_file (returns base64).');
  if (repoMapText) parts.push('Repo map (internal, do not print):\n' + repoMapText);
  if (skillsText) parts.push(skillsText);
  if (cmdsText) parts.push('Custom commands:\n' + cmdsText);
  if (requestText) parts.push('Request: ' + requestText);
  return parts.join('\n\n');
}

// aliases
export const buildPrompt = buildAgentPrompt;
export const buildRunPrompt = buildAgentPrompt;
export const buildSystemPrompt = buildAgentPrompt;
export const buildVirCAPrompt = buildAgentPrompt;
export const buildPromptText = buildAgentPrompt;
export function buildAgentPromptText(...a: any[]) { return buildAgentPrompt(a[0]); }
