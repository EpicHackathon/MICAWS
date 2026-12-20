import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trimEnd();
const present = sha => {
  if (!/^[0-9a-f]{40}$/.test(sha) || /^0+$/.test(sha)) return false;
  try {
    git('rev-parse', '--verify', '--quiet', sha + '^{commit}');
    return true;
  } catch { return false; }
};

// Indent all Git text as code, including multiline subjects and unusual paths.
function section(title, text) {
  const lines = text ? text.split(/\r?\n/) : [];
  const preview = lines.slice(0, 500).map(line => '    ' + line.slice(0, 180)).join('\n');
  return '\n\n## ' + title + ' (' + lines.length + ')\n\n' + (preview || 'None') +
    (lines.length > 500 ? '\n\nShowing the first 500 entries.' : '');
}

function summary() {
  const { before, after, ref } = event;
  const header = '# Push summary\n\n    ' + ref + '\n    ' + before + ' → ' + after;
  if (event.deleted) return header + '\n\nRef deleted.';
  if (!present(after)) return header + '\n\nNo commit available for this ref.';
  let base = before;
  let note = '';
  if (!present(base)) {
    const first = event.commits?.[0]?.id;
    const start = event.created && present(first) ? first : after;
    base = git('show', '-s', '--format=%P', start).split(' ')[0];
    note = event.created && present(first)
      ? '\n\nNew ref. Comparing from the first reported commit’s parent.'
      : '\n\nPrevious revision unavailable. Showing the tip commit only.';
  }
  const commits = git('log', '--format=%h %s', base ? base + '..' + after : after);
  const files = base ? git('diff', '--name-status', base, after)
    : git('diff-tree', '--root', '--no-commit-id', '--name-status', '-r', after);
  return header + note + section('Commits', commits) + section('Changed files', files);
}

appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary() + '\n');
