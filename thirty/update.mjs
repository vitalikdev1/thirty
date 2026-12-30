import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
function git(...args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  return result.stdout.trim();
}

const tag = process.argv[2];
if (!/^v?\d+\.\d+\.\d+$/.test(tag ?? ''))
  throw new Error('Specify a stable upstream release tag');
if (git('status', '--porcelain')) throw new Error('Working tree must be clean');
if (!git('branch', '--show-current').startsWith('update/'))
  throw new Error('Create an update/ branch first');

git('fetch', '--no-tags', 'upstream', 'refs/tags/' + tag);
const commit = git('rev-parse', 'FETCH_HEAD^{commit}');
const merge = spawnSync('git', ['merge', '--no-ff', '--no-commit', commit], {
  cwd: root,
  stdio: 'inherit',
});
if (merge.status !== 0 && merge.status !== 1) process.exit(1);
if (
  !spawnSync('git', ['rev-parse', '--verify', 'MERGE_HEAD'], { cwd: root })
    .status
) {
  git(
    'restore',
    '--source=HEAD',
    '--staged',
    '--worktree',
    '--',
    'README.md',
    'thirty',
    '.github/workflows/thirty.yml',
  );
  console.log(
    'Fork files preserved. Review git status and resolve conflicts before committing.',
  );
  if (git('ls-files', '-u')) process.exitCode = 1;
} else if (merge.status !== 0) process.exitCode = 1;
