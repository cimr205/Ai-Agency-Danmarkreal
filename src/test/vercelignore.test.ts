import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

// CI checks out every file, but Vercel leaves out what .vercelignore lists. If
// the app imports such a file, CI passes and the Vercel build fails.
// Not covered: import.meta.glob and import paths built at runtime.

const root = process.cwd();

function appFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return file === path.join(root, 'src/test') ? [] : appFiles(file);
    return /\.tsx?$/.test(entry.name) && !/\.(?:test|spec|d)\.tsx?$/.test(entry.name) ? [file] : [];
  });
}

function resolveImport(from: string, specifier: string): string | null {
  const clean = specifier.replace(/\?.*$/, '');
  const base = clean.startsWith('@/') ? path.join(root, 'src', clean.slice(2))
    : clean.startsWith('.') ? path.resolve(path.dirname(from), clean) : null;
  if (!base) return null;
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => base + end)
    .find((file) => existsSync(file) && statSync(file).isFile()) ?? null;
}

/** Every file the app imports, directly, through re-exports or indirectly. */
function importedFiles(): Set<string> {
  const queue = appFiles(path.join(root, 'src'));
  const seen = new Set(queue);
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (!/\.tsx?$/.test(file)) continue;
    for (const { fileName } of ts.preProcessFile(readFileSync(file, 'utf-8'), true, true).importedFiles) {
      const target = resolveImport(file, fileName);
      if (target && !seen.has(target)) { seen.add(target); queue.push(target); }
    }
  }
  return seen;
}

/** .vercelignore uses .gitignore rules, so git decides, in an empty repository. */
function ignoredByVercel(files: string[]): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), 'vercelignore-'));
  try {
    execFileSync('git', ['init', '-q', dir]);
    copyFileSync(path.join(root, '.vercelignore'), path.join(dir, '.gitignore'));
    const result = spawnSync('git', ['-c', 'core.excludesFile=/dev/null', 'check-ignore', '--no-index', '--stdin'], {
      cwd: dir, input: files.join('\n'), encoding: 'utf-8',
    });
    // 0: some files are ignored, 1: none are. Anything else is an error.
    if (result.status !== 0 && result.status !== 1) throw new Error(result.stderr);
    return result.stdout.split('\n').filter(Boolean);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it('does not leave out any file that the app imports', () => {
  const files = [...importedFiles()].map((file) => path.relative(root, file));
  // The check would prove nothing if it did not follow re-exports this far.
  expect(files).toContain('supabase/functions/_shared/emailRecipients.ts');
  expect(files).toContain('supabase/functions/_shared/growth-os/registry/skills.ts');
  expect(ignoredByVercel(['supabase/functions/gmail-send/index.ts'])).toHaveLength(1);
  expect(ignoredByVercel(files)).toEqual([]);
});
