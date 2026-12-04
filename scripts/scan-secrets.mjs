import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const history = process.argv.includes('--history');
const gitArgs = history
  ? ['log', '--all', '--full-history', '--no-ext-diff', '--unified=0', '--format=__COMMIT__%H']
  : ['diff', '--no-ext-diff', '--unified=0', 'HEAD'];

let patch;
try {
  patch = execFileSync('git', gitArgs, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
} catch (error) {
  process.stderr.write('Secret scan could not read Git history.\n');
  process.exitCode = 2;
  process.exit();
}

const detectors = [
  ['Private key material', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{15,}\b/],
  ['Credential assignment', /(?:^|[\s"'`.])([A-Z][A-Z0-9_]*(?:SECRET|PASSWORD|TOKEN|PRIVATE_KEY|PERSONAL_API_KEY|API_KEY)[A-Z0-9_]*)\s*=\s*["']?([^\s"'`,;]{8,})/],
];

function isPlaceholder(value) {
  return /^(?:your|example|sample|dummy|placeholder|changeme|replace|fake|test)(?:[-_]|$)/i.test(value)
    || /^<[^>]+>$/.test(value)
    || /^(?:\$\{[^}]+\}|process\.env\.[A-Z0-9_]+)$/i.test(value);
}

const findings = new Map();
let commit = 'working-tree';
let path = '(unknown)';
let lineNumber = 0;

for (const line of patch.split(/\r?\n/)) {
  if (line.startsWith('__COMMIT__')) {
    commit = line.slice('__COMMIT__'.length, '__COMMIT__'.length + 12);
    path = '(unknown)';
    lineNumber = 0;
    continue;
  }
  if (line.startsWith('+++ b/')) {
    path = line.slice(6);
    lineNumber = 0;
    continue;
  }
  if (!line.startsWith('+') || line.startsWith('+++')) continue;
  lineNumber += 1;
  const addedLine = line.slice(1);

  for (const [kind, pattern] of detectors) {
    const match = addedLine.match(pattern);
    if (!match) continue;
    const candidate = match[2] ?? match[1] ?? match[0];
    const name = kind === 'Credential assignment' ? match[1] : undefined;
    if (name && /^(?:VITE_)?(?:CLERK_PUBLISHABLE_KEY|RAZORPAY_KEY_ID|POSTHOG_KEY|CLOUDINARY_CLOUD_NAME|API_BASE_URL)$/.test(name)) continue;
    if (isPlaceholder(candidate)) continue;
    const key = `${commit}\t${path}\t${lineNumber}\t${kind}\t${name ?? ''}`;
    findings.set(key, { commit, path, lineNumber, kind, name });
  }
}

const results = [...findings.values()];
if (results.length === 0) {
  process.stdout.write(`No high-confidence credential patterns found in ${history ? 'reachable Git history' : 'the working diff'}.\n`);
} else {
  process.stdout.write(`Found ${results.length} high-confidence credential pattern(s); values are intentionally redacted:\n`);
  for (const finding of results) {
    const identifier = finding.name ? ` (${finding.name})` : '';
    process.stdout.write(`- ${finding.kind}${identifier}: ${finding.path} @ ${finding.commit}\n`);
  }
  process.exitCode = 1;
}
