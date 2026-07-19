import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'fixtures', 'git-demo');
const fixtureGitPath = path.join(fixturePath, '.git');
const buttonPath = path.join(fixturePath, 'src', 'components', 'CheckoutButton.js');

if (await exists(fixtureGitPath)) {
  console.log('Git demo is already prepared.');
  process.exit(0);
}

const candidateSource = await fs.readFile(buttonPath, 'utf8');
const baselineSource = candidateSource.replace(
  '<div id="place-order" role="button" tabindex="0" onclick="${completeOrder}">Place order</div>',
  '<button id="place-order" type="button" onclick="${completeOrder}">Place order</button>'
);

if (baselineSource === candidateSource) {
  throw new Error('The Git demo fixture does not contain the expected candidate checkout change.');
}

await fs.writeFile(buttonPath, baselineSource);
await runGit(['init']);
await runGit(['add', '.']);
await runGit(['-c', 'user.name=Proofline Demo', '-c', 'user.email=demo@proofline.local', 'commit', '-m', 'Baseline checkout']);
await fs.writeFile(buttonPath, candidateSource);
await runGit(['add', 'src/components/CheckoutButton.js']);
await runGit(['-c', 'user.name=Proofline Demo', '-c', 'user.email=demo@proofline.local', 'commit', '-m', 'Refine checkout action']);

console.log('Prepared the Git-backed Northstar demo. Use HEAD~1 and HEAD in Proofline.');

async function runGit(argumentsList) {
  await execFileAsync('git', argumentsList, { cwd: fixturePath, timeout: 15000, maxBuffer: 1024 * 1024 });
}

async function exists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}
