export interface DiffLine {
  type: 'add' | 'remove' | 'context';
  text: string;
}

export interface FileDiff {
  path: string;
  added: number;
  removed: number;
  lines: DiffLine[];
}

function splitLines(text: string | null | undefined): string[] {
  if (text === null || text === undefined) return [];
  return String(text).split(/\r?\n/);
}

export function computeFileDiff(filePath: string, before: string | null | undefined, after: string | null | undefined): FileDiff {
  const a = splitLines(before);
  const b = splitLines(after);
  // LCS-based diff
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i]![j] = 1 + (dp[i + 1]?.[j + 1] ?? 0);
      else dp[i]![j] = Math.max(dp[i + 1]?.[j] ?? 0, dp[i]?.[j + 1] ?? 0);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push({ type: 'context', text: a[i]! });
      i++;
      j++;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      lines.push({ type: 'remove', text: a[i]! });
      i++;
    } else {
      lines.push({ type: 'add', text: b[j]! });
      j++;
    }
  }
  while (i < m) {
    lines.push({ type: 'remove', text: a[i]! });
    i++;
  }
  while (j < n) {
    lines.push({ type: 'add', text: b[j]! });
    j++;
  }
  const added = lines.filter((l) => l.type === 'add').length;
  const removed = lines.filter((l) => l.type === 'remove').length;
  return { path: filePath, added, removed, lines };
}