import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const storePath = path.join(root, 'examples', 'northstar-storefront');
const gitPath = path.join(storePath, '.git');
const appPath = path.join(storePath, 'app.js');

if (await exists(gitPath)) {
  console.log('Sample storefront Git history is already prepared.');
  process.exit(0);
}

const candidate = await fs.readFile(appPath, 'utf8');
const baseline = candidate
  .replace("const cardField = '<input id=\"card\" placeholder=\"Card number\" inputmode=\"numeric\" />';", "const cardField = '<label for=\"card\">Card number</label><input id=\"card\" placeholder=\"4242 4242 4242 4242\" inputmode=\"numeric\" />';")
  .replace("const checkoutAction = '<div id=\"place-order\" class=\"place-order\" role=\"button\" tabindex=\"0\" onclick=\"completeOrder()\">Place order <span aria-hidden=\"true\">-&gt;</span></div>';", "const checkoutAction = '<button id=\"place-order\" class=\"place-order\" type=\"button\" onclick=\"completeOrder()\">Place order <span aria-hidden=\"true\">-&gt;</span></button>';" );

if (candidate === baseline) throw new Error('The sample storefront does not contain the expected candidate change.');

await fs.writeFile(appPath, baseline);
await git(['init']);
await git(['add', '.']);
await git(['-c', 'user.name=Proofline Demo', '-c', 'user.email=demo@proofline.local', 'commit', '-m', 'Baseline accessible checkout']);
await fs.writeFile(appPath, candidate);
await git(['add', 'app.js']);
await git(['-c', 'user.name=Proofline Demo', '-c', 'user.email=demo@proofline.local', 'commit', '-m', 'Agent refines checkout action']);
console.log('Prepared the real Northstar storefront baseline and candidate commits.');

async function git(argumentsList) {
  await execFileAsync('git', argumentsList, { cwd: storePath, timeout: 15000 });
}

async function exists(target) {
  try { await fs.access(target); return true; } catch { return false; }
}
