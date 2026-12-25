import { createTwoFilesPatch } from 'diff';
import type { ChangeFile } from '../record.ts';

export function isBinaryBuffer(buf: Buffer): boolean {
  const limit = Math.min(buf.length, 8000);
  for (let i = 0; i < limit; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}

export function countDiffLines(diff: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) additions += 1;
    else if (line.startsWith('-')) deletions += 1;
  }
  return { additions, deletions };
}

export function textDiff(
  filePath: string,
  oldText: string,
  newText: string,
  status: ChangeFile['status'],
): ChangeFile {
  const patch = createTwoFilesPatch(`a/${filePath}`, `b/${filePath}`, oldText, newText, '', '', {
    context: 3,
  });
  const { additions, deletions } = countDiffLines(patch);
  return { path: filePath, status, additions, deletions, diff: patch };
}

export function emptyChange(
  filePath: string,
  status: ChangeFile['status'],
  reason: string,
  binary = false,
): ChangeFile {
  return {
    path: filePath,
    status,
    additions: 0,
    deletions: 0,
    diff: null,
    diffUnavailableReason: reason,
    ...(binary ? { binary: true } : {}),
  };
}

export function parseUnifiedGitDiff(text: string): ChangeFile[] {
  const files: ChangeFile[] = [];
  const sections = text.split(/^(?=diff --git )/m).filter((s) => s.startsWith('diff --git '));
  for (const section of sections) {
    const header = section.split('\n')[0];
    const m = header.match(/^diff --git a\/(.+) b\/(.+)$/);
    const plusLine = section.match(/^\+\+\+ b\/(.+)$/m);
    const minusLine = section.match(/^--- a\/(.+)$/m);
    let status: ChangeFile['status'] = 'modified';
    if (/^new file mode /m.test(section) || minusLine?.[1] === '/dev/null') status = 'added';
    else if (/^deleted file mode /m.test(section) || plusLine?.[1] === '/dev/null') status = 'deleted';
    const path = plusLine && plusLine[1] !== '/dev/null' ? plusLine[1] : minusLine?.[1] ?? m?.[2] ?? m?.[1] ?? '';
    if (!path) continue;
    const binary = /^Binary files .* differ$/m.test(section) || /^GIT binary patch$/m.test(section);
    const { additions, deletions } = binary ? { additions: 0, deletions: 0 } : countDiffLines(section);
    files.push({
      path,
      status,
      additions,
      deletions,
      diff: section,
      ...(binary ? { binary: true } : {}),
    });
  }
  return files;
}
