#!/usr/bin/env node
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = parseArguments(process.argv.slice(2));

if (args.help || args._[0] !== 'audit') {
  console.log('Usage: proofline audit --sample [--apply-repair] [--output evidence]');
  console.log('   or: proofline audit --repo <path> --baseline <ref> --candidate <ref> --baseline-url <url> --candidate-url <url>');
  process.exit(args.help ? 0 : 1);
}

const port = await availablePort();
const server = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: 'ignore', windowsHide: true });
const baseUrl = `http://127.0.0.1:${port}`;

try {
  await waitForServer(baseUrl, server);
  if (args.sample) await execFileAsync(process.execPath, ['scripts/setup-git-demo.mjs'], { cwd: root });
  if (args.sample) await execFileAsync(process.execPath, ['scripts/setup-sample-store.mjs'], { cwd: root });
  let report = await audit(baseUrl, requestBody(args));
  if (args.sample && args['apply-repair']) {
    await fetch(`${baseUrl}/api/sample-repair`, { method: 'POST' });
    report = await audit(baseUrl, { mode: 'sample-demo' });
  }
  await writeEvidence(baseUrl, report, args.output || 'proofline-evidence');
  console.log(`${report.status.toUpperCase()}: ${report.projectName} scored ${report.score}/100.`);
  console.log(`Evidence written to ${args.output || 'proofline-evidence'}.json and .md`);
  process.exitCode = report.status === 'blocked' ? 1 : 0;
} catch (error) {
  console.error(`Proofline failed: ${error.message}`);
  process.exitCode = 2;
} finally {
  server.kill();
}

function parseArguments(tokens) {
  const output = { _: [] };
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token.startsWith('--')) output._.push(token);
    else if (tokens[index + 1] && !tokens[index + 1].startsWith('--')) output[token.slice(2)] = tokens[++index];
    else output[token.slice(2)] = true;
  }
  return output;
}

function requestBody(options) {
  if (options.sample) return { mode: 'sample-demo' };
  const required = ['repo', 'baseline', 'candidate', 'baseline-url', 'candidate-url'];
  const missing = required.filter(name => !options[name]);
  if (missing.length) throw new Error(`Missing required options: ${missing.map(name => `--${name}`).join(', ')}`);
  return {
    mode: 'custom',
    project: {
      name: options.name || path.basename(options.repo),
      repositoryPath: options.repo,
      baselineRef: options.baseline,
      candidateRef: options.candidate,
      baselineUrl: options['baseline-url'],
      candidateUrl: options['candidate-url'],
      journey: {
        name: options.journey || 'Critical user journey',
        path: options.path || '/',
        actionSelector: options.action || '',
        key: options.key || 'Enter',
        expectedSelector: options.expect || ''
      }
    }
  };
}

async function audit(baseUrl, body) {
  const response = await fetch(`${baseUrl}/api/audits`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const report = await response.json();
  if (!response.ok) throw new Error(report.error || 'Audit request failed.');
  return report;
}

async function writeEvidence(baseUrl, report, target) {
  const json = await fetch(`${baseUrl}${report.exports.json}`);
  const markdown = await fetch(`${baseUrl}${report.exports.markdown}`);
  const prComment = await fetch(`${baseUrl}${report.exports.prComment}`);
  await fs.writeFile(`${target}.json`, await json.text());
  await fs.writeFile(`${target}.md`, await markdown.text());
  await fs.writeFile(`${target}.pr.md`, await prComment.text());
}

function availablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function waitForServer(baseUrl, server) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (server.exitCode !== null) throw new Error('Proofline server stopped while starting.');
    try {
      if ((await fetch(baseUrl)).ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error('Proofline server did not become ready.');
}
