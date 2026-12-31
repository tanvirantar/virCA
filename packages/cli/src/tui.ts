import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const THEMES = ['light', 'dark', 'sepia', 'ocean'] as const;
export const KEYBINDINGS = {
  submit: 'Enter',
  cancel: 'Ctrl+C',
  backspace: 'Backspace',
  cursorLeft: 'Left',
  cursorRight: 'Right',
  help: '/help',
  quit: '/quit or Ctrl+C',
};

export interface TuiOptions { dir?: string; url?: string; token?: string; cols?: number; rows?: number; theme?: string; }

export interface TuiMessage { id?: string; role: string; text: string; source?: string; ts?: number; }

export interface TuiState {
  cols: number;
  rows: number;
  messages: TuiMessage[];
  activity: string[];
  tasks: any[];
  approvals: any[];
  input: string;
  cursor: number;
  scroll: number;
  status: string;
  running: boolean;
  url: string;
  token: string;
  dir: string;
  help: boolean;
  streaming: boolean;
  streamingText: string;
  streamText: string;
  streamedText: string;
  diffs: any[];
  changedFiles: any[];
  fileDiffs: any[];
  selectedDiff: any;
  selectedDiffPath: string;
  theme: string;
}

export function createTuiState(opts: { cols?: number; rows?: number; url?: string; token?: string; dir?: string; theme?: string } = {}): TuiState {
  return {
    cols: opts.cols ?? 80,
    rows: opts.rows ?? 24,
    messages: [],
    activity: [],
    tasks: [],
    approvals: [],
    input: '',
    cursor: 0,
    scroll: 0,
    status: 'idle',
    running: false,
    url: opts.url ?? '',
    token: opts.token ?? '',
    dir: opts.dir ?? process.cwd(),
    help: false,
    streaming: false,
    streamingText: '',
    streamText: '',
    streamedText: '',
    diffs: [],
    changedFiles: [],
    fileDiffs: [],
    selectedDiff: null,
    selectedDiffPath: '',
    theme: opts.theme ?? 'dark',
  };
}

export const TUI_MAX_INPUT_CHARS = 32_768;
export const TUI_MAX_STREAM_CHARS = 256_000;
export const TUI_MAX_MESSAGES = 200;
export const TUI_MAX_ACTIVITY = 100;
export const TUI_MAX_DIFFS = 100;

/** Remove terminal control sequences from untrusted model, tool, and project text. */
export function sanitizeTerminalText(value: unknown, maxLength = 32_768): string {
  return String(value ?? '')
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\|$)/g, '')
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
    .slice(0, Math.max(0, maxLength));
}

function previousCodePointOffset(value: string, offset: number): number {
  if (offset <= 0) return 0;
  const last = value.charCodeAt(offset - 1);
  return last >= 0xdc00 && last <= 0xdfff && offset >= 2 ? offset - 2 : offset - 1;
}

function nextCodePointOffset(value: string, offset: number): number {
  if (offset >= value.length) return value.length;
  const point = value.codePointAt(offset);
  return offset + (point !== undefined && point > 0xffff ? 2 : 1);
}

function safeTuiRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const entries: Record<string, unknown> = {};
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (!descriptor.enumerable) continue;
    if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) return null;
    entries[key] = descriptor.value;
  }
  return entries;
}

function hasTuiControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || (code >= 0x80 && code <= 0x9f)) return true;
  }
  return false;
}

function normalizeTuiRecords(value: unknown, limit = 200): any[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, limit).flatMap((entry) => {
    const fields = safeTuiRecord(entry);
    if (!fields) return [];
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(fields).slice(0, 40)) {
      const safeKey = sanitizeTerminalText(key, 80);
      if (!safeKey) continue;
      if (typeof item === 'string') output[safeKey] = sanitizeTerminalText(item, 2_048);
      else if (typeof item === 'number' && Number.isFinite(item)) output[safeKey] = item;
      else if (typeof item === 'boolean' || item === null) output[safeKey] = item;
    }
    return [output];
  });
}

function normalizeTuiDiff(value: unknown): any | null {
  const item = safeTuiRecord(value);
  if (!item || typeof item.path !== 'string' || !item.path.trim()) return null;
  const lines = Array.isArray(item.lines) ? item.lines.slice(0, 2_000).flatMap((line) => {
    const entry = safeTuiRecord(line);
    if (!entry || typeof entry.text !== 'string' || !['add', 'remove', 'context'].includes(String(entry.type))) return [];
    return [{ type: entry.type, text: sanitizeTerminalText(entry.text, 4_096) }];
  }) : [];
  return {
    path: sanitizeTerminalText(item.path, 1_024),
    added: Number.isSafeInteger(item.added) && Number(item.added) >= 0 ? Number(item.added) : 0,
    removed: Number.isSafeInteger(item.removed) && Number(item.removed) >= 0 ? Number(item.removed) : 0,
    lines,
  };
}

export function reduce(state: TuiState, action: any): TuiState {
  if (!action || typeof action !== 'object' || Array.isArray(action) || typeof action.type !== 'string') return state;
  const s = { ...state };
  switch (action.type) {
    case 'resize':
      if (Number.isSafeInteger(action.cols) && Number.isSafeInteger(action.rows)) {
        s.cols = Math.min(500, Math.max(20, action.cols));
        s.rows = Math.min(200, Math.max(10, action.rows));
      }
      return s;
    case 'input':
      { const ch = sanitizeTerminalText(action.ch, TUI_MAX_INPUT_CHARS); if (s.input.length + ch.length > TUI_MAX_INPUT_CHARS) return s; s.input = s.input.slice(0, s.cursor) + ch + s.input.slice(s.cursor); s.cursor += ch.length; return s; }
    case 'backspace':
      if (s.cursor > 0) { const start = previousCodePointOffset(s.input, s.cursor); s.input = s.input.slice(0, start) + s.input.slice(s.cursor); s.cursor = start; } return s;
    case 'cursorLeft':
      if (s.cursor > 0) s.cursor = previousCodePointOffset(s.input, s.cursor); return s;
    case 'cursorRight':
      if (s.cursor < s.input.length) s.cursor = nextCodePointOffset(s.input, s.cursor); return s;
    case 'clearInput':
      s.input = ''; s.cursor = 0; return s;
    case 'setMessages':
      if (Array.isArray(action.messages)) {
        s.messages = action.messages.slice(-TUI_MAX_MESSAGES).flatMap((message: unknown) => {
          if (!message || typeof message !== 'object' || Array.isArray(message)) return [];
          const item = message as Record<string, unknown>;
          if (typeof item.role !== 'string' || typeof item.text !== 'string') return [];
          const normalized: TuiMessage = {
            role: sanitizeTerminalText(item.role, 32),
            text: sanitizeTerminalText(item.text, TUI_MAX_STREAM_CHARS),
          };
          if (typeof item.id === 'string') normalized.id = sanitizeTerminalText(item.id, 128);
          if (typeof item.source === 'string') normalized.source = sanitizeTerminalText(item.source, 128);
          if (typeof item.ts === 'number' && Number.isSafeInteger(item.ts) && item.ts >= 0) normalized.ts = item.ts;
          return [normalized];
        });
      }
      return s;
    case 'addMessage': {
      const message = action.message;
      if (!message || typeof message !== 'object' || Array.isArray(message) ||
          typeof message.role !== 'string' || typeof message.text !== 'string') return s;
      const normalized: TuiMessage = {
        role: sanitizeTerminalText(message.role, 32),
        text: sanitizeTerminalText(message.text, TUI_MAX_STREAM_CHARS),
      };
      if (typeof message.id === 'string') normalized.id = sanitizeTerminalText(message.id, 128);
      if (typeof message.source === 'string') normalized.source = sanitizeTerminalText(message.source, 128);
      if (typeof message.ts === 'number' && Number.isSafeInteger(message.ts) && message.ts >= 0) normalized.ts = message.ts;
      s.messages = [...s.messages, normalized].slice(-TUI_MAX_MESSAGES);
      return s;
    }
    case 'setActivity':
      if (Array.isArray(action.activity)) s.activity = action.activity.slice(-TUI_MAX_ACTIVITY).filter((item: unknown) => typeof item === 'string').map((item: string) => sanitizeTerminalText(item, 4_096));
      return s;
    case 'addActivity':
      if (typeof action.text === 'string') s.activity = [...s.activity, sanitizeTerminalText(action.text, 4_096)].slice(-TUI_MAX_ACTIVITY);
      return s;
    case 'setTasks':
      if (Array.isArray(action.tasks)) s.tasks = normalizeTuiRecords(action.tasks);
      return s;
    case 'setApprovals':
      if (Array.isArray(action.approvals)) s.approvals = normalizeTuiRecords(action.approvals);
      return s;
    case 'setStatus':
      if (typeof action.status === 'string') s.status = sanitizeTerminalText(action.status, 128);
      return s;
    case 'setRunning':
      if (typeof action.running === 'boolean') s.running = action.running;
      return s;
    case 'clear':
      s.messages = []; s.activity = []; return s;
    case 'toggleHelp':
      s.help = !s.help; return s;
    case 'setConnection':
      if (typeof action.url === 'string' && action.url.length <= 2_048) s.url = sanitizeTerminalText(action.url, 2_048);
      if (typeof action.token === 'string' && action.token.length <= 4_096 && !hasTuiControlCharacters(action.token)) s.token = action.token;
      return s;
    case 'setTheme':
      if (typeof action.theme === 'string' && THEMES.includes(action.theme as any)) s.theme = action.theme;
      return s;
    case 'startStream':
    case 'streamStart':
    case 'beginStream':
    case 'streamingStart':
      s.streaming = true; s.streamingText = ''; s.streamText = ''; s.streamedText = ''; return s;
    case 'appendStream':
    case 'streamChunk':
    case 'streamAppend':
    case 'appendStreaming':
    case 'stream':
      {
        const chunk = sanitizeTerminalText(action.text ?? action.chunk ?? action.delta ?? action.content ?? '', TUI_MAX_STREAM_CHARS);
        if (s.streamingText.length + chunk.length > TUI_MAX_STREAM_CHARS) return s; s.streamingText += chunk; s.streamText = s.streamingText; s.streamedText = s.streamingText; return s;
      }
    case 'endStream':
    case 'streamEnd':
    case 'finishStream':
    case 'streamDone':
    case 'clearStream':
      s.streaming = false; s.streamingText = ''; s.streamText = ''; s.streamedText = ''; return s;
    case 'setDiffs':
    case 'setChangedFiles':
    case 'setFileDiffs':
    case 'setChanges':
      {
        const d = action.diffs ?? action.changedFiles ?? action.fileDiffs ?? action.changes ?? action.files ?? [];
        s.diffs = Array.isArray(d) ? d.slice(0, TUI_MAX_DIFFS).flatMap((item: unknown) => { const normalized = normalizeTuiDiff(item); return normalized ? [normalized] : []; }) : []; s.changedFiles = s.diffs; s.fileDiffs = s.diffs; if (s.selectedDiffPath) { s.selectedDiff = s.diffs.find((item: any) => item?.path === s.selectedDiffPath) ?? null; if (!s.selectedDiff) s.selectedDiffPath = ''; } return s;
      }
    case 'addDiff':
    case 'addDiffs':
    case 'addChangedFile':
      {
        const d = action.diff ?? action.changedFile ?? action.file ?? action.diffs ?? action.changedFiles ?? action.files;
        const arr = Array.isArray(d) ? d : (d ? [d] : []);
        const normalized = arr.flatMap((item: unknown) => { const entry = normalizeTuiDiff(item); return entry ? [entry] : []; });
        s.diffs = [...s.diffs, ...normalized].slice(0, TUI_MAX_DIFFS); s.changedFiles = s.diffs; s.fileDiffs = s.diffs; return s;
      }
    case 'clearDiffs':
    case 'clearChanges':
      s.diffs = []; s.changedFiles = []; s.fileDiffs = []; s.selectedDiff = null; s.selectedDiffPath = ''; return s;
    case 'selectDiff':
    case 'setSelectedDiff':
    case 'showDiff':
      {
        const idx = typeof action.index === 'number' ? action.index : null;
        const pth = action.path ?? action.file ?? action.filePath;
        if (pth) {
          if (typeof pth !== 'string' || pth.length > 1_024 || hasTuiControlCharacters(pth)) return s;
          s.selectedDiffPath = pth;
          s.selectedDiff = s.diffs.find((d: any) => d?.path === pth) ?? null;
        } else if (idx !== null && s.diffs[idx]) {
          s.selectedDiff = s.diffs[idx];
          s.selectedDiffPath = s.selectedDiff?.path ?? '';
        }
        return s;
      }
    default:
      return s;
  }
}

function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  for (const line of sanitizeTerminalText(text).split('\n')) {
    if (line.length <= width) { out.push(line); continue; }
    let i = 0;
    while (i < line.length) { out.push(line.slice(i, i + width)); i += width; }
  }
  return out;
}

export function render(state: TuiState): string {
  const cols = Number.isSafeInteger(state?.cols) ? Math.min(500, Math.max(20, state.cols)) : 80;
  const rows = Number.isSafeInteger(state?.rows) ? Math.min(200, Math.max(10, state.rows)) : 24;
  const chatHeight = rows - 5;
  const chatLines: string[] = [];
  const appendWrapped = (value: unknown, prefix = '', maxChars = 8_192) => {
    const safe = sanitizeTerminalText(value, maxChars);
    const chunks = safe.split('\n');
    for (const chunk of chunks) {
      const line = prefix + chunk;
      for (let offset = 0; offset < line.length || offset === 0; offset += cols) {
        chatLines.push(line.slice(offset, offset + cols));
        if (chatLines.length > chatHeight) chatLines.shift();
        if (line.length === 0) break;
      }
    }
  };

  const dir = sanitizeTerminalText(state?.dir, 2_048);
  const url = sanitizeTerminalText(state?.url, 2_048);
  const status = sanitizeTerminalText(state?.status, 128);
  const lines: string[] = [
    sanitizeTerminalText(`virCA  ${dir}`, cols),
    sanitizeTerminalText(`${url || 'local'}  ${status}`, cols),
    sanitizeTerminalText(`folder: ${dir}  provider/model: ${Array.isArray(state?.tasks) ? Math.min(200, state.tasks.length) : 0} tasks`, cols),
  ];

  const messages = Array.isArray(state?.messages) ? state.messages.slice(-40) : [];
  for (const message of messages) {
    if (!message || typeof message !== 'object' || typeof message.text !== 'string') continue;
    const prefix = message.role === 'user' ? '> ' : message.role === 'assistant' ? '< ' : '# ';
    appendWrapped(message.text, prefix, 8_192);
  }
  if (state?.streaming === true) appendWrapped(state.streamingText, '< (streaming) ', 16_384);
  const activity = Array.isArray(state?.activity) ? state.activity.slice(-30) : [];
  for (const item of activity) if (typeof item === 'string') appendWrapped(item, '  * ', 2_048);

  const diffs = Array.isArray(state?.diffs) ? state.diffs.slice(0, 30) : [];
  if (diffs.length > 0) {
    appendWrapped('Changed files:', '', 64);
    for (const diff of diffs) {
      if (!diff || typeof diff !== 'object') continue;
      appendWrapped(`${diff.path ?? '?'} +${diff.added ?? 0} -${diff.removed ?? 0}`, '  ', 1_200);
    }
    const selected = state?.selectedDiff;
    if (selected && typeof selected === 'object' && Array.isArray(selected.lines)) {
      for (const item of selected.lines.slice(-chatHeight)) {
        if (!item || typeof item !== 'object' || typeof item.text !== 'string') continue;
        const mark = item.type === 'add' ? '+' : item.type === 'remove' ? '-' : ' ';
        appendWrapped(item.text, mark + ' ', 2_048);
      }
    }
  }

  for (let i = 0; i < chatHeight; i++) lines.push((chatLines[i] ?? '').padEnd(cols).slice(0, cols));
  const inputLine = sanitizeTerminalText(state?.input, TUI_MAX_INPUT_CHARS);
  const cursorPos = Number.isSafeInteger(state?.cursor) ? Math.min(inputLine.length, Math.max(0, state.cursor)) : inputLine.length;
  lines.push(( '> ' + inputLine.slice(0, cursorPos) + '\u2588' + inputLine.slice(cursorPos)).slice(0, cols).padEnd(cols));
  lines.push('/help /web /model /status /approvals /verify /clear /quit  Ctrl+C cancel'.slice(0, cols).padEnd(cols));
  if (state?.help === true) lines[2] = sanitizeTerminalText('Commands: /help /web /model /status /approvals /verify /clear /quit', cols).padEnd(cols);
  return '\x1b[2J\x1b[H' + lines.join('\n');
}

function regPath(dir: string): string {
  return path.join(os.homedir(), '.virCA', 'servers', crypto.createHash('sha1').update(dir).digest('hex') + '.json');
}

export function validateServerRegistry(value: unknown): value is { port: number; token: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Number.isInteger(record.port) && Number(record.port) >= 1 && Number(record.port) <= 65_535
    && typeof record.token === 'string' && /^[a-f0-9]{32}$/i.test(record.token);
}

async function readRegistry(dir: string): Promise<{ port: number; token: string } | null> {
  const file = regPath(dir);
  let fd: number | undefined;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16_384) return null;
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.size > 16_384 || opened.ino !== stat.ino || opened.dev !== stat.dev) return null;
    const raw = fs.readFileSync(fd, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    return validateServerRegistry(parsed) ? parsed : null;
  } catch { return null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

async function tryAttach(info: unknown): Promise<boolean> {
  if (!validateServerRegistry(info)) return false;
  try {
    const r = await fetch(`http://127.0.0.1:${info.port}/api/state?token=${info.token}`, {
      signal: AbortSignal.timeout(1_500),
    });
    return r.ok;
  } catch { return false; }
}

export async function discoverOrStart(dir: string): Promise<{ url: string; token: string; port: number; close?: () => void; started: boolean }> {
  const reg = await readRegistry(dir);
  if (reg && await tryAttach(reg)) {
    return { url: `http://127.0.0.1:${reg.port}`, token: reg.token, port: reg.port, started: false };
  }
  const web = await import('./web.js');
  const info: any = await web.createWebServer({ port: 0, dir });
  return { url: `http://127.0.0.1:${info.port}`, token: info.token, port: info.port, close: info.close, started: true };
}

function authHeaders(token: string): any {
  return { 'X-Virca-Token': token, 'Content-Type': 'application/json' };
}

export async function runTui(opts: TuiOptions = {}): Promise<void> {
  const dir = path.resolve(opts.dir ?? process.cwd());
  const conn = await discoverOrStart(dir);
  const state = createTuiState({ cols: process.stdout.columns ?? 80, rows: process.stdout.rows ?? 24, url: conn.url, token: conn.token, dir });

  let current = state;
  const write = (s: string) => { process.stdout.write(s); };

  let refreshInFlight = false;
  const refresh = async () => {
    if (refreshInFlight) return;
    refreshInFlight = true;
    const loadSnapshot = async (endpoint: string): Promise<any | null> => {
      try {
        const response = await fetch(`${current.url}${endpoint}?token=${current.token}`, {
          signal: AbortSignal.timeout(5_000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await commandJson(response);
      } catch {
        // Keep the last valid snapshot for this section; other sections still refresh.
        return null;
      }
    };
    try {
      // Fetch independent sections concurrently: total refresh latency is bounded by
      // the slowest endpoint rather than the sum of three endpoint deadlines.
      const [state, approvals, messages] = await Promise.all([
        loadSnapshot('/api/state'),
        loadSnapshot('/api/approvals'),
        loadSnapshot('/api/messages'),
      ]);
      if (state && Array.isArray(state.tasks)) {
        current = reduce(current, { type: 'setTasks', tasks: state.tasks });
      }
      if (approvals && Array.isArray(approvals.approvals)) {
        current = reduce(current, { type: 'setApprovals', approvals: approvals.approvals });
      }
      if (messages && Array.isArray(messages.messages)) {
        current = reduce(current, { type: 'setMessages', messages: messages.messages });
      }
    } finally {
      refreshInFlight = false;
    }
    write(render(current));
  };

  const sendPrompt = async (prompt: string) => {
    const runController = new AbortController();
    activeRunController = runController;
    current = reduce(current, { type: 'setRunning', running: true });
    current = reduce(current, { type: 'setStatus', status: 'running' });
    write(render(current));
    const esUrl = `${current.url}/api/run?token=${current.token}&prompt=${encodeURIComponent(prompt)}&source=tui`;
    try {
      const res = await fetch(esUrl, { signal: runController.signal });
      if (!res.ok || !res.body) throw new Error('stream unavailable');
      current = reduce(current, { type: 'startStream' });
      write(render(current));
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let receivedBytes = 0;
      let sawResult = false;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          receivedBytes += value.byteLength;
          if (receivedBytes > 16 * 1024 * 1024) throw new Error('stream exceeded 16 MiB safety limit');
          buffer += decoder.decode(value, { stream: true });
          if (buffer.length > 1_048_576 && !buffer.includes('\n\n')) throw new Error('stream event exceeded 1 MiB safety limit');
          let idx: number;
          while ((idx = buffer.indexOf('\n\n')) !== -1) {
            const chunk = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            if (chunk.length > 1_048_576) throw new Error('stream event exceeded 1 MiB safety limit');
          let event = 'message';
          const dataLines: string[] = [];
          for (const line of chunk.split('\n')) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          let data: any = null;
          try { data = JSON.parse(dataLines.join('\n')); } catch { data = dataLines.join('\n'); }
          if (event === 'assistant') {
            if (data && data.append) {
              current = reduce(current, { type: 'appendStream', text: data.text ?? '' });
              write(render(current));
            } else if (data && typeof data.text === 'string') {
              current = reduce(current, { type: 'addMessage', message: { role: 'assistant', text: data.text } });
              write(render(current));
            }
          } else if (event === 'activity') {
            current = reduce(current, { type: 'addActivity', text: (data && data.text) ? data.text : String(data) });
            write(render(current));
          } else if (event === 'status') {
            current = reduce(current, { type: 'setStatus', status: (data && data.text) ? data.text : current.status });
            write(render(current));
          } else if (event === 'result') {
            sawResult = true;
            if (data && Array.isArray(data.diffs)) {
              current = reduce(current, { type: 'setDiffs', diffs: data.diffs });
              for (const d of data.diffs) current = reduce(current, { type: 'addActivity', text: `${d?.path ?? '?'} +${d?.added ?? 0} -${d?.removed ?? 0}` });
            }
            current = reduce(current, { type: 'endStream' });
            write(render(current));
          } else if (event === 'permission') {
            const pid = data && data.id;
            const desc = (data && (data.command || data.path)) || '';
            current = reduce(current, { type: 'addActivity', text: 'Permission required: ' + (data && data.tool) + ' ' + desc });
            write(render(current));
            // prompt in terminal
            let answer = 'deny';
            try {
              const rl = await import('node:readline');
              const iface = rl.createInterface({ input: process.stdin, output: process.stdout });
              const ans: string = await new Promise((res) => iface.question('Allow? [y]es/[a]lways/[n]o: ', (a) => { iface.close(); res(a.trim().toLowerCase()); }));
              if (ans === 'y' || ans === 'yes') answer = 'allow';
              else if (ans === 'a' || ans === 'always') answer = 'always';
              else answer = 'deny';
            } catch { answer = 'deny'; }
            try {
              const permissionResponse = await fetch(`${current.url}/api/permission/resolve?token=${current.token}`, { method: 'POST', headers: { ...authHeaders(current.token), 'Content-Type': 'application/json' }, body: JSON.stringify({ id: pid, decision: answer }), signal: AbortSignal.timeout(5_000) });
              if (!permissionResponse.ok) throw new Error(`HTTP ${permissionResponse.status}`);
              current = reduce(current, { type: 'addActivity', text: 'Permission answer submitted: ' + answer });
            } catch (permissionError) {
              current = reduce(current, { type: 'addActivity', text: 'Permission response failed; approval state may be unchanged: ' + (permissionError instanceof Error ? permissionError.message : 'unknown error') });
            }
            write(render(current));
          } else if (event === 'error') {
            current = reduce(current, { type: 'addActivity', text: 'Error: ' + ((data && data.message) ? data.message : String(data)) });
            write(render(current));
          }
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) current = reduce(current, { type: 'addActivity', text: 'Stream ended with an incomplete event; partial event ignored.' });
      } finally {
        reader.releaseLock();
      }
      if (!sawResult) await refresh();
    } catch (e: any) {
      current = reduce(current, { type: 'addActivity', text: runController.signal.aborted ? 'Run cancelled by user.' : 'Run stream failed: ' + (e instanceof Error ? e.message : 'unknown error') });
      await refresh();
    } finally {
      if (activeRunController === runController) activeRunController = null;
      current = reduce(current, { type: 'endStream' });
      current = reduce(current, { type: 'setRunning', running: false });
      current = reduce(current, { type: 'setStatus', status: 'idle' });
      await refresh();
    }
  };

  const commandFetch = async (url: string, init: RequestInit = {}) => {
    const response = await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(10_000) });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`HTTP ${response.status}`);
    }
    return response;
  };

  const commandJson = async (response: Response): Promise<any> => {
    const declaredLength = response.headers.get('content-length');
    if (declaredLength !== null) {
      const length = Number(declaredLength);
      if (!Number.isSafeInteger(length) || length < 0 || length > 1_048_576) {
        await response.body?.cancel();
        throw new Error('Command response exceeded 1 MiB limit');
      }
    }
    if (!response.body) throw new Error('Command response body is empty');
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let total = 0;
    let body = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > 1_048_576) {
          await reader.cancel();
          throw new Error('Command response exceeded 1 MiB limit');
        }
        body += decoder.decode(value, { stream: true });
      }
      body += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    let parsed: unknown;
    try { parsed = JSON.parse(body); }
    catch { throw new Error('Command returned invalid JSON'); }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Command returned an invalid response');
    // JSON is untrusted server input: bound its structure before command handlers inspect it.
    let nodes = 0;
    const inspect = (value: unknown, depth: number): void => {
      nodes++;
      if (nodes > 20_000) throw new Error('Command response contains too many values');
      if (depth > 32) throw new Error('Command response is nested too deeply');
      if (typeof value === 'string') {
        if (value.length > 262_144) throw new Error('Command response contains an oversized string');
        return;
      }
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) throw new Error('Command response contains an invalid number');
        return;
      }
      if (value === null || typeof value === 'boolean') return;
      if (Array.isArray(value)) {
        if (value.length > 1_000) throw new Error('Command response contains too many array items');
        for (const item of value) inspect(item, depth + 1);
        return;
      }
      if (typeof value !== 'object') throw new Error('Command response contains an unsupported value');
      const entries = Object.entries(value as Record<string, unknown>);
      if (entries.length > 1_000) throw new Error('Command response contains too many fields');
      for (const [key, item] of entries) {
        if (!key || key.length > 512 || key === '__proto__' || key === 'prototype' || key === 'constructor') {
          throw new Error('Command response contains an unsafe field name');
        }
        inspect(item, depth + 1);
      }
    };
    inspect(parsed, 0);
    return parsed;
  };

  const handleCommand = async (cmd: string) => {
    const parts = cmd.trim().split(/\s+/);
    const c = parts[0];
    if (c === '/help') {
      current = reduce(current, { type: 'toggleHelp' });
    } else if (c === '/plan') {
      process.env.VIRCA_PLAN_MODE = '1';
      current = reduce(current, { type: 'addActivity', text: 'plan mode on (read-only)' });
    } else if (c === '/build') {
      delete process.env.VIRCA_PLAN_MODE;
      current = reduce(current, { type: 'addActivity', text: 'build mode on' });
    } else if (c === '/undo') {
      const r = await commandFetch(`${current.url}/api/undo?token=${current.token}`, { method: 'POST', headers: authHeaders(current.token) });
      const j: any = await commandJson(r);
      if (j.error) current = reduce(current, { type: 'addActivity', text: 'undo failed: ' + j.error });
      else current = reduce(current, { type: 'addActivity', text: 'undone: ' + (j.files || []).join(', ') });
    } else if (c === '/redo') {
      const r = await commandFetch(`${current.url}/api/redo?token=${current.token}`, { method: 'POST', headers: authHeaders(current.token) });
      const j: any = await commandJson(r);
      if (j.error) current = reduce(current, { type: 'addActivity', text: 'redo failed: ' + j.error });
      else current = reduce(current, { type: 'addActivity', text: 'redone: ' + (j.files || []).join(', ') });
    } else if (c === '/tree') {
      const r = await commandFetch(`${current.url}/api/session/branch`, { method: 'POST', headers: { ...authHeaders(current.token), 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
      const j: any = await commandJson(r);
      if (j.error) current = reduce(current, { type: 'addActivity', text: 'branch failed: ' + j.error });
      else current = reduce(current, { type: 'addActivity', text: 'branched session: ' + j.id });
    } else if (c === '/fork') {
      const name = parts[1] || ('fork_' + Date.now());
      const r = await commandFetch(`${current.url}/api/session/fork`, { method: 'POST', headers: { ...authHeaders(current.token), 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
      const j: any = await commandJson(r);
      if (j.error) current = reduce(current, { type: 'addActivity', text: 'fork failed: ' + j.error });
      else current = reduce(current, { type: 'addActivity', text: 'forked session: ' + j.id });
    } else if (typeof c === 'string' && c.startsWith('/') && !['/clear','/undo','/redo','/plan','/build'].includes(c.split(' ')[0] || '')) {
      const name = String(c.slice(1).split(' ')[0] || '');
      const args = c.slice(1 + name.length).trim();
      const cmds = (await import('@virca/core')).discoverCommands(process.cwd());
      const cmd = cmds.find((x: any) => x.name === name);
      if (!cmd) { current = reduce(current, { type: 'addActivity', text: 'unknown command: ' + name }); }
      else {
        const core: any = await import('@virca/core');
        const prompt = core.expandCommand(cmd, args);
        if (cmd.mode === 'plan') process.env.VIRCA_PLAN_MODE = '1';
        // run via existing run path not trivial; just send prompt as a task
        current = reduce(current, { type: 'addActivity', text: 'running /' + name });
        // reuse cmdRun-like? TUI runs through server? Simpler: store expanded prompt in input
        current = reduce(current, { type: 'setInput', value: prompt });
      }
    } else if (c === '/clear') {
      current = reduce(current, { type: 'clear' });
    } else if (c === '/quit') {
      process.exit(0);
    } else if (c === '/web') {
      if (!conn.started) {
        // start server
        const web = await import('./web.js');
        const info: any = await web.createWebServer({ port: 0, dir });
        conn.url = `http://127.0.0.1:${info.port}`;
        conn.token = info.token;
        conn.started = true;
        current = reduce(current, { type: 'setConnection', url: conn.url, token: conn.token });
        current = reduce(current, { type: 'addActivity', text: 'Web URL: ' + conn.url + '/?token=' + conn.token });
      } else {
        current = reduce(current, { type: 'addActivity', text: 'Web URL: ' + conn.url + '/?token=' + conn.token });
      }
    } else if (c === '/status') {
      await refresh();
      current = reduce(current, { type: 'addActivity', text: `tasks: ${current.tasks.length}` });
    } else if (c === '/approvals') {
      await refresh();
      for (const a of current.approvals) current = reduce(current, { type: 'addActivity', text: `${a.id} ${a.status}` });
    } else if (c === '/verify') {
      const id = parts[1];
      if (id) {
        const r = await commandFetch(`${current.url}/api/verify/${id}?token=${current.token}`, { method: 'POST', headers: authHeaders(current.token) });
        const j: any = await commandJson(r);
        current = reduce(current, { type: 'addActivity', text: 'verify: ' + JSON.stringify(j.result ?? j) });
      }
    } else if (c === '/rollback') {
      const id = parts[1];
      if (id) {
        const r = await commandFetch(`${current.url}/api/rollback/${id}?token=${current.token}`, { method: 'POST', headers: authHeaders(current.token) });
        const j: any = await commandJson(r);
        current = reduce(current, { type: 'addActivity', text: 'rollback: ' + JSON.stringify(j.result ?? j) });
      }
    } else if (c === '/resume') {
      const id = parts[1];
      if (id) {
        const r = await commandFetch(`${current.url}/api/tasks/${id}/resume?token=${current.token}`, { method: 'POST', headers: authHeaders(current.token) });
        const j: any = await commandJson(r);
        current = reduce(current, { type: 'addActivity', text: 'resume: ' + JSON.stringify(j.result ?? j.state ?? j) });
      }
    } else if (c === '/model') {
      const r = await commandFetch(`${current.url}/api/models?token=${current.token}`);
      const j: any = await commandJson(r);
      const models = j.models ?? [];
      if (parts[1]) {
        await commandFetch(`${current.url}/api/providers/active?token=${current.token}`, { method: 'POST', headers: authHeaders(current.token), body: JSON.stringify({ activeProviderId: ((await commandJson(await commandFetch(`${current.url}/api/providers?token=${current.token}`))) as any).activeProviderId, activeModel: parts[1] }) });
        current = reduce(current, { type: 'addActivity', text: 'model set: ' + parts[1] });
      } else {
        current = reduce(current, { type: 'addActivity', text: 'models: ' + models.join(', ') });
      }
    } else if (c === '/providers') {
      const r = await commandFetch(`${current.url}/api/providers?token=${current.token}`);
      const j: any = await commandJson(r);
      current = reduce(current, { type: 'addActivity', text: 'active: ' + (j.activeProviderId ?? 'none') + ' backup: ' + (j.backupProviderId ?? 'none') });
      for (const p of (j.providers ?? [])) current = reduce(current, { type: 'addActivity', text: `${p.id} ${p.name} ${p.model} key=${p.hasKey}` });
    } else if (c === '/provider') {
      const sub = parts[1];
      if (sub === 'add') {
        const name = parts[2] ?? 'provider';
        const baseUrl = parts[3] ?? '';
        const apiKey = parts[4] ?? '';
        const model = parts[5] ?? '';
        const r = await commandFetch(`${current.url}/api/providers?token=${current.token}`, { method: 'POST', headers: authHeaders(current.token), body: JSON.stringify({ name, baseUrl, apiKey, model, kind: 'openai' }) });
        const j: any = await commandJson(r);
        current = reduce(current, { type: 'addActivity', text: 'added: ' + (j.provider?.id ?? 'error') });
      } else if (sub === 'use') {
        const id = parts[2];
        const model = parts[3];
        await commandFetch(`${current.url}/api/providers/active?token=${current.token}`, { method: 'POST', headers: authHeaders(current.token), body: JSON.stringify({ activeProviderId: id, activeModel: model }) });
        current = reduce(current, { type: 'addActivity', text: 'active provider: ' + id });
      } else if (sub === 'test') {
        const id = parts[2];
        const r = await commandFetch(`${current.url}/api/providers/${id}/test?token=${current.token}`, { method: 'POST', headers: authHeaders(current.token) });
        const j: any = await commandJson(r);
        current = reduce(current, { type: 'addActivity', text: 'test ' + id + ': ' + (j.ok ? 'ok' : (j.error ?? 'fail')) });
      } else if (sub === 'backup') {
        const id = parts[2] === 'none' ? null : parts[2];
        await commandFetch(`${current.url}/api/providers/backup?token=${current.token}`, { method: 'POST', headers: authHeaders(current.token), body: JSON.stringify({ backupProviderId: id }) });
        current = reduce(current, { type: 'addActivity', text: 'backup: ' + (id ?? 'none') });
      } else if (sub === 'delete') {
        const id = parts[2];
        await commandFetch(`${current.url}/api/providers/${id}?token=${current.token}`, { method: 'DELETE', headers: authHeaders(current.token) });
        current = reduce(current, { type: 'addActivity', text: 'deleted: ' + id });
      } else {
        current = reduce(current, { type: 'addActivity', text: 'usage: /provider add|use|test|backup|delete' });
      }
    } else if (c === '/diffs') {
      if (!current.diffs || current.diffs.length === 0) {
        current = reduce(current, { type: 'addActivity', text: 'no changed files' });
      } else {
        for (const d of current.diffs) current = reduce(current, { type: 'addActivity', text: `${d?.path ?? '?'} +${d?.added ?? 0} -${d?.removed ?? 0}` });
      }
    } else if (c === '/diff') {
      const pth = parts[1];
      const d = pth ? current.diffs.find((x: any) => x?.path === pth) : (current.diffs[0] ?? null);
      if (!d) {
        current = reduce(current, { type: 'addActivity', text: 'no diff selected' });
      } else {
        current = reduce(current, { type: 'selectDiff', path: d.path });
        const lines = compactDiff ? compactDiff(d, current.cols, 20) : [];
        for (const l of lines) current = reduce(current, { type: 'addActivity', text: l });
      }
    } else {
      current = reduce(current, { type: 'addActivity', text: 'unknown command: ' + c });
    }
    write(render(current));
  };

  // raw mode
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
  }
  process.stdin.resume();
  process.stdin.setEncoding('utf8');

  const onData = async (chunk: string) => {
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i] as string;
      if (ch === '\u0003') { // Ctrl+C
        if (current.running) {
          current = reduce(current, { type: 'setRunning', running: false });
          current = reduce(current, { type: 'setStatus', status: 'cancelled' });
          write(render(current));
        } else {
          process.exit(0);
        }
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        const line = current.input;
        current = reduce(current, { type: 'clearInput' });
        write(render(current));
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (trimmed.startsWith('/')) {
          try { await handleCommand(trimmed); }
          catch (commandError) {
            current = reduce(current, { type: 'addActivity', text: 'Command failed: ' + (commandError instanceof Error ? commandError.message : 'unknown error') });
            write(render(current));
          }
        } else {
          if (!conn.started && !conn.token) {
            current = reduce(current, { type: 'addActivity', text: 'No provider configured. Run /web to set up.' });
            write(render(current));
            continue;
          }
          // check provider
          const st = await fetch(`${current.url}/api/state?token=${current.token}`).then((r) => r.json()).catch(() => null);
          if (!st || (st as any).provider === 'none') {
            current = reduce(current, { type: 'addActivity', text: 'No provider configured. Run /web to finish setup.' });
            write(render(current));
            continue;
          }
          current = reduce(current, { type: 'addMessage', message: { role: 'user', text: trimmed } });
          write(render(current));
          await sendPrompt(trimmed);
        }
        continue;
      }
      if (ch === '\u007f') { current = reduce(current, { type: 'backspace' }); write(render(current)); continue; }
      if (ch === '\u001b') {
        // escape sequences
        if (chunk[i + 1] === '[') {
          const code = chunk[i + 2];
          if (code === 'D') current = reduce(current, { type: 'cursorLeft' });
          if (code === 'C') current = reduce(current, { type: 'cursorRight' });
          i += 2;
        }
        write(render(current));
        continue;
      }
      if (ch >= ' ') {
        current = reduce(current, { type: 'input', ch });
        write(render(current));
      }
    }
  };

  let inputQueue: Promise<void> = Promise.resolve();
  process.stdin.on('data', (d) => {
    const chunk = String(d);
    if (chunk.includes('\u0003')) {
      if (activeRunController) activeRunController.abort();
      else if (!current.running) { process.exit(0); return; }
    }
    const input = chunk.replaceAll('\u0003', '');
    if (!input) return;
    inputQueue = inputQueue.then(() => onData(input)).catch(() => {});
  });

  process.stdout.on('resize', () => {
    current = reduce(current, { type: 'resize', cols: process.stdout.columns ?? 80, rows: process.stdout.rows ?? 24 });
    write(render(current));
  });

  // initial
  current = reduce(current, { type: 'resize', cols: process.stdout.columns ?? 80, rows: process.stdout.rows ?? 24 });
  write(render(current));

  // poll
  const pollTimer = setInterval(() => { refresh().catch(() => {}); }, 1500);
  pollTimer.unref?.();
  await refresh();
}

export function formatDiffSummary(diff: any): string {
  return `${diff?.path ?? '?'} +${diff?.added ?? 0} -${diff?.removed ?? 0}`;
}

export function compactDiff(diff: any, width: number = 80, maxLines: number = 20): string[] {
  const out: string[] = [];
  const lines = Array.isArray(diff?.lines) ? diff.lines : [];
  for (const l of lines.slice(0, maxLines)) {
    const mark = l?.type === 'add' ? '+' : l?.type === 'remove' ? '-' : ' ';
    const text = String(l?.text ?? '');
    const line = mark + ' ' + text;
    if (line.length <= width) out.push(line);
    else {
      let i = 0;
      while (i < line.length) { out.push(line.slice(i, i + width)); i += width; }
    }
  }
  return out;
}

