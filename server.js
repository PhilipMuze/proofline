import express from 'express';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = process.env.PORT || 4173;
const execFileAsync = promisify(execFile);
const auditReports = new Map();
const auditArtifactPaths = new Map();
let sampleServers = null;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/artifacts', express.static(path.join(__dirname, 'artifacts')));

const changedFiles = [
  { name: 'src/components/CheckoutButton.tsx', additions: 18, deletions: 7 },
  { name: 'src/pages/Checkout.tsx', additions: 4, deletions: 2 },
  { name: 'src/styles/checkout.css', additions: 12, deletions: 1 }
];

let demoRepairApplied = false;

function fixture(version) {
  const broken = version === 'candidate' && !demoRepairApplied;
  const accessibleText = broken ? '' : '.secure,small{color:#455166!important}';
  const action = broken
    ? '<div id="place-order" class="place-order" role="button" tabindex="0" onclick="completeOrder()">Place order -></div>'
    : '<button id="place-order" class="place-order" type="button" onclick="completeOrder()">Place order -></button>';
  const field = broken
    ? '<input id="card" placeholder="Card number" inputmode="numeric" />'
    : '<label for="card">Card number</label><input id="card" placeholder="4242 4242 4242 4242" inputmode="numeric" />';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Northstar checkout</title><style>${accessibleText}
  *{box-sizing:border-box}body{margin:0;background:#f6f7fb;color:#172033;font-family:Inter,ui-sans-serif,system-ui,sans-serif}.shell{max-width:960px;margin:54px auto;padding:0 24px}.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:30px}.brand{font-weight:800;letter-spacing:-.04em}.badge{font-size:12px;background:#e8ecff;color:#3f51c7;padding:6px 10px;border-radius:99px}.grid{display:grid;grid-template-columns:1.15fr .85fr;gap:22px}.card{background:white;border:1px solid #e6e8f0;border-radius:18px;padding:28px;box-shadow:0 12px 30px #1d2b5a0a}h1{font-size:25px;letter-spacing:-.04em;margin:0 0 6px}p{color:#697386;line-height:1.55}.product{display:flex;gap:14px;align-items:center;border-top:1px solid #edf0f5;padding:21px 0}.product-art{width:54px;height:54px;border-radius:14px;background:linear-gradient(145deg,#c3b4ff,#7665e8)}.price{margin-left:auto;font-weight:700}label{display:block;font-size:13px;font-weight:700;margin:22px 0 8px}input{width:100%;border:1px solid #cbd1df;border-radius:10px;padding:14px;font-size:15px}.place-order{display:block;width:100%;border:0;border-radius:11px;background:#5546d8;color:white;padding:15px 18px;text-align:center;font-weight:750;font-size:15px;margin-top:22px;cursor:pointer}.summary-line{display:flex;justify-content:space-between;padding:12px 0;color:#626d82}.total{border-top:1px solid #e9ebf1;margin-top:10px;padding-top:16px;color:#172033;font-size:18px;font-weight:800}.secure{font-size:12px;text-align:center;margin-top:16px;color:#8b95a8}.success{display:none;margin-top:15px;padding:14px;border-radius:10px;background:#e8fbef;color:#166534;font-weight:700}.success.show{display:block}@media(max-width:720px){.grid{grid-template-columns:1fr}.shell{margin:26px auto}}
  </style></head><body><main class="shell"><div class="top"><div class="brand">northstar<span style="color:#6d5dea">.</span></div><div class="badge">Secure checkout</div></div><div class="grid"><section class="card"><h1>Complete your order</h1><p>One more step and your creator plan is ready.</p><div class="product"><div class="product-art"></div><div><strong>Creator annual plan</strong><br><small style="color:#778196">Billed annually</small></div><div class="price">$96</div></div>${field}${action}<div id="confirmation" class="success" role="status">Order confirmed. Welcome to Northstar!</div><div class="secure">Payment details are encrypted.</div></section><aside class="card"><h1 style="font-size:18px">Order summary</h1><div class="summary-line"><span>Creator annual plan</span><span>$96.00</span></div><div class="summary-line"><span>Tax</span><span>$0.00</span></div><div class="summary-line total"><span>Total</span><span>$96.00</span></div></aside></div></main><script>function completeOrder(){document.querySelector('#confirmation').classList.add('show')}</script></body></html>`;
}

function isLocalUrl(value) {
  try {
    const url = new URL(value);
    return ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  } catch {
    return false;
  }
}

function journeyUrl(baseUrl, pathname) {
  const url = new URL(baseUrl);
  if (pathname && pathname !== '/') url.pathname = pathname.startsWith('/') ? pathname : `/${pathname}`;
  return url.toString();
}

function text(value, fallback, maximum = 160) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, maximum) : fallback;
}

function validGitRef(ref) {
  return /^[A-Za-z0-9._/@~\-]+$/.test(ref);
}

function projectKey(projectName) {
  return createHash('sha256').update(projectName).digest('hex').slice(0, 16);
}

function approvedBaselinePaths(projectName) {
  const directory = path.join(__dirname, 'artifacts', 'approved-baselines');
  const key = projectKey(projectName);
  return { directory, image: path.join(directory, `${key}.png`), metadata: path.join(directory, `${key}.json`) };
}

async function readApprovedBaseline(projectName) {
  const locations = approvedBaselinePaths(projectName);
  try {
    const approval = JSON.parse(await fs.readFile(locations.metadata, 'utf8'));
    const legacyHistory = approval.approvedAt ? [{ approvedAt: approval.approvedAt, sourceAudit: approval.sourceAudit, imageFile: path.basename(locations.image) }] : [];
    const history = Array.isArray(approval.history) ? approval.history : legacyHistory;
    const active = approval.activeImage || history.at(-1)?.imageFile || path.basename(locations.image);
    const imagePath = path.join(locations.directory, active);
    await fs.access(imagePath);
    return { ...approval, history, imagePath, activeImage: active };
  } catch {
    return null;
  }
}

function buildTestPlan(changedFiles, impact) {
  const surface = `${changedFiles.map(file => file.name).join(' ')} ${impact.selectedJourney || ''}`.toLowerCase();
  const highRiskTerms = /checkout|payment|billing|order|cart|auth|login|account|password|session|permission|security|identity/;
  const mediumRiskTerms = /api|server|route|page|component|form|database|profile/;
  const uncovered = impact.coverage?.uncoveredFiles?.length || 0;
  const level = highRiskTerms.test(surface) ? 'high' : mediumRiskTerms.test(surface) || uncovered ? 'medium' : 'low';
  const budget = {
    high: { label: 'Comprehensive', detail: 'This change touches a critical or sensitive flow, so Proofline runs the journey, baseline comparison, visual diff, accessibility scan, console capture, and trace.' },
    medium: { label: 'Focused', detail: 'This change affects product behavior or has incomplete mapping, so Proofline prioritizes the mapped journey with browser, accessibility, console, and visual evidence when a baseline is available.' },
    low: { label: 'Fast confidence', detail: 'This appears to be a lower-risk surface. Proofline runs the mapped journey and browser health checks, while keeping the evidence bundle ready for deeper review.' }
  }[level];
  const factors = [
    ...(highRiskTerms.test(surface) ? ['Critical business or identity surface detected'] : []),
    ...(uncovered ? [`${uncovered} changed file${uncovered === 1 ? '' : 's'} without a journey mapping`] : []),
    ...(!highRiskTerms.test(surface) && !uncovered ? ['Changed-file surface and journey mapping reviewed'] : [])
  ];
  return { level, ...budget, factors, checks: ['Critical journey', 'Browser console', 'Accessibility scan', 'Visual comparison', 'Playwright trace'] };
}

function buildPrivacySummary() {
  return {
    mode: 'Local-first',
    repository: 'Repository contents and Git diff stay on this computer.',
    browser: 'Screenshots, traces, console output, and accessibility findings stay in local artifacts.',
    ai: 'Proofline creates a repair brief locally. You choose whether to share that brief with Codex or another assistant.',
    outbound: 'No repository code, screenshots, or audit evidence is uploaded by Proofline.'
  };
}

function buildVerdict(status, impact, testPlan) {
  if (status === 'blocked') return { label: 'BLOCKED', tone: 'blocked', recommendation: 'Do not merge: a fresh browser audit found evidence failures.', detail: 'Resolve the failed checks, then rerun the same evidence suite.' };
  if (status === 'review') return { label: 'NEEDS REVIEW', tone: 'review', recommendation: 'A retry produced inconsistent evidence, so Proofline will not auto-approve this change.', detail: 'Review the trace and rerun the journey before merging.' };
  if (impact.coverage?.uncoveredFiles?.length) return { label: 'NEEDS REVIEW', tone: 'review', recommendation: 'Evidence passed, but some changed files have no mapped journey.', detail: 'A reviewer should confirm the uncovered change is safe or add a journey mapping.' };
  if (testPlan.level === 'high') return { label: 'READY WITH REVIEW', tone: 'review', recommendation: 'Evidence passed for a high-impact change.', detail: 'The merge can proceed after the usual human review of this critical flow.' };
  return { label: 'READY TO MERGE', tone: 'ready', recommendation: 'Fresh evidence passed with complete mapped coverage.', detail: 'Proofline found no browser, accessibility, or console blockers.' };
}

function prCommentBundle(report) {
  const failed = report.checks.filter(check => check.status === 'failed');
  const changed = report.changedFiles.map(file => `- \`${file.name}\` — ${file.detail || 'Changed'}`).join('\n') || '- No Git diff supplied';
  const failures = failed.length ? failed.map(check => `- ❌ ${check.name}: ${check.detail}`).join('\n') : '- ✅ All executed evidence checks passed.';
  const gaps = report.impact.coverage?.uncoveredFiles || [];
  return `## Proofline verdict: ${report.prVerdict.label}\n\n> ${report.prVerdict.recommendation}\n\n**Confidence:** ${report.score}/100 · **Test depth:** ${report.testPlan.label} · **Journey:** ${report.journeyName}\n\n### Evidence\n${failures}\n\n### Changed files\n${changed}\n\n### Coverage\n${gaps.length ? gaps.map(file => `- ⚠️ Unmapped: \`${file}\``).join('\n') : '- ✅ Every changed file maps to a journey.'}\n\n### Why this test ran\n${report.impact.reason}\n\n_Proofline ran locally. Repository code and screenshots were not uploaded._\n`;
}

async function readGitDiff(repositoryPath, baselineRef, candidateRef) {
  if (!repositoryPath || !baselineRef || !candidateRef) return [];
  if (!validGitRef(baselineRef) || !validGitRef(candidateRef)) {
    throw new Error('Git refs may only contain letters, numbers, dots, slashes, underscores, and hyphens.');
  }
  const { stdout } = await execFileAsync(
    'git',
    ['-C', repositoryPath, 'diff', '--name-status', '--find-renames', baselineRef, candidateRef],
    { timeout: 15000, maxBuffer: 1024 * 1024 }
  );
  return stdout.trim().split(/\r?\n/).filter(Boolean).map(line => {
    const fields = line.split('\t');
    const status = fields[0];
    const name = fields.at(-1);
    const detail = status.startsWith('R') ? `Renamed (${status.slice(1)}% similarity)` : ({ A: 'Added', M: 'Modified', D: 'Deleted' }[status] || status);
    return { name, detail, status };
  });
}

function fileMatchesPattern(fileName, pattern) {
  const expression = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*');
  return new RegExp(`^${expression}$`).test(fileName);
}

async function selectImpactedJourney(repositoryPath, changed, fallbackJourney) {
  const defaultImpact = {
    selectedJourney: fallbackJourney.name,
    matchedFiles: changed.map(file => file.name),
    reason: changed.length
      ? `The configured journey was selected for ${changed.length} changed file${changed.length === 1 ? '' : 's'}. Add proofline.json to map files to multiple journeys.`
      : 'No Git changes were supplied, so Proofline ran the configured critical journey.',
    availableJourneys: [fallbackJourney.name],
    coverage: {
      coveredFiles: [],
      uncoveredFiles: changed.map(file => file.name),
      reason: changed.length ? 'No journey map was found for these changed files.' : 'No Git changes were supplied.'
    }
  };
  if (!repositoryPath) return { journey: fallbackJourney, impact: defaultImpact };

  try {
    const config = JSON.parse(await fs.readFile(path.join(repositoryPath, 'proofline.json'), 'utf8'));
    const journeys = Array.isArray(config.journeys) ? config.journeys : [];
    const ranked = journeys.map(journey => ({
      journey,
      matches: changed.filter(file => Array.isArray(journey.files) && journey.files.some(pattern => fileMatchesPattern(file.name, pattern)))
    })).sort((left, right) => right.matches.length - left.matches.length);
    const selected = ranked[0];
    if (!selected || !selected.matches.length) {
      const coveredFiles = changed.filter(file => journeys.some(journey => Array.isArray(journey.files) && journey.files.some(pattern => fileMatchesPattern(file.name, pattern)))).map(file => file.name);
      return {
        journey: fallbackJourney,
        impact: {
          ...defaultImpact,
          availableJourneys: journeys.map(journey => journey.name).filter(Boolean),
          coverage: {
            coveredFiles,
            uncoveredFiles: changed.map(file => file.name).filter(file => !coveredFiles.includes(file)),
            reason: 'No configured journey matched this change strongly enough to run automatically.'
          }
        }
      };
    }
    const journey = {
      ...fallbackJourney,
      ...Object.fromEntries(['name', 'path', 'actionSelector', 'actionType', 'key', 'expectedSelector'].flatMap(key => selected.journey[key] ? [[key, selected.journey[key]]] : []))
    };
    return {
      journey,
      impact: {
        selectedJourney: journey.name,
        matchedFiles: selected.matches.map(file => file.name),
        reason: `${selected.matches.length} changed file${selected.matches.length === 1 ? '' : 's'} matched the ${journey.name} journey in proofline.json.`,
        availableJourneys: journeys.map(item => item.name).filter(Boolean),
        coverage: {
          coveredFiles: changed.filter(file => journeys.some(item => Array.isArray(item.files) && item.files.some(pattern => fileMatchesPattern(file.name, pattern)))).map(file => file.name),
          uncoveredFiles: changed.filter(file => !journeys.some(item => Array.isArray(item.files) && item.files.some(pattern => fileMatchesPattern(file.name, pattern)))).map(file => file.name),
          reason: 'Coverage is based on file-to-journey mappings in proofline.json.'
        }
      }
    };
  } catch (error) {
    if (error.code === 'ENOENT') return { journey: fallbackJourney, impact: defaultImpact };
    throw new Error(`Could not read proofline.json: ${error.message}`);
  }
}

async function affectedJourneysForChange(repositoryPath, changed, primaryJourney) {
  if (!repositoryPath || !changed.length) return [];
  try {
    const config = JSON.parse(await fs.readFile(path.join(repositoryPath, 'proofline.json'), 'utf8'));
    const journeys = Array.isArray(config.journeys) ? config.journeys : [];
    return journeys
      .filter(journey => journey.name && journey.name !== primaryJourney.name && Array.isArray(journey.files) && changed.some(file => journey.files.some(pattern => fileMatchesPattern(file.name, pattern))))
      .map(journey => ({
        ...primaryJourney,
        ...Object.fromEntries(['name', 'path', 'actionSelector', 'actionType', 'key', 'expectedSelector'].flatMap(key => journey[key] ? [[key, journey[key]]] : []))
      }));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw new Error(`Could not read proofline.json: ${error.message}`);
  }
}

async function createVisualDiff(baselinePath, candidatePath, outputPath) {
  const baseline = PNG.sync.read(await fs.readFile(baselinePath));
  const candidate = PNG.sync.read(await fs.readFile(candidatePath));
  if (baseline.width !== candidate.width || baseline.height !== candidate.height) return null;
  const output = new PNG({ width: baseline.width, height: baseline.height });
  const changedPixels = pixelmatch(baseline.data, candidate.data, output.data, baseline.width, baseline.height, {
    threshold: 0.12,
    includeAA: false,
    diffColor: [227, 61, 96]
  });
  await fs.writeFile(outputPath, PNG.sync.write(output));
  return {
    changedPixels,
    changePercent: Number(((changedPixels / (baseline.width * baseline.height)) * 100).toFixed(2))
  };
}

function markdownBundle(report) {
  const changed = report.changedFiles.map(file => `- ${file.detail || 'Changed'}: ${file.name}`).join('\n') || '- No Git diff supplied';
  const checks = report.checks.map(check => `- ${check.status.toUpperCase()}: ${check.name} - ${check.detail}`).join('\n');
  const violations = report.violations.length
    ? report.violations.map(item => `- ${item.help} (${item.impact}, ${item.nodes} affected elements)`).join('\n')
    : '- No automated accessibility violations found';
  const gaps = report.impact.coverage?.uncoveredFiles || [];
  const timeline = [...report.timeline,
    { label: 'Affected journey matrix', detail: report.journeyMatrix.map(journey => `${journey.status.toUpperCase()} ${journey.name} (${journey.path})`).join('; ') },
    { label: 'Retry confidence', detail: report.flakyResult ? `${report.flakyResult.classification}: ${report.flakyResult.retry}` : 'No journey retry was needed.' }
  ].map(item => `- ${item.label}: ${item.detail}`).join('\n');
  const matrix = report.journeyMatrix.map(journey => `- ${journey.status.toUpperCase()}: ${journey.name} (${journey.path}) — ${journey.detail}`).join('\n');
  const retry = report.flakyResult ? `**${report.flakyResult.classification === 'reproducible' ? 'Reproducible failure' : 'Possibly flaky'}:** ${report.flakyResult.retry}` : 'No journey retry was needed.';
  return `# Proofline evidence report\n\n## ${report.projectName}\n\n**PR verdict:** ${report.prVerdict.label}  \n**Confidence score:** ${report.score}/100  \n**Critical journey:** ${report.journeyName}\n\n${report.prVerdict.recommendation}\n\n${report.summary}\n\n## Risk-based test selection\n\n**${report.testPlan.label} depth (${report.testPlan.level} risk)** — ${report.testPlan.detail}\n\nSignals:\n${report.testPlan.factors.map(factor => `- ${factor}`).join('\n')}\n\n## Impact-aware selection\n\n${report.impact.reason}\n\nMatched files:\n${report.impact.matchedFiles.map(file => `- ${file}`).join('\n') || '- None'}\n\n## Evidence coverage gaps\n\n${gaps.length ? gaps.map(file => `- Unproven: ${file}`).join('\n') : '- All changed files are mapped to at least one journey.'}\n\n## Git change surface\n\n${changed}\n\n## Evidence checks\n\n${checks}\n\n## Accessibility\n\n${violations}\n\n## Debugging timeline\n\n${timeline}\n\n## Artifacts\n\n- Baseline: ${report.artifacts.baseline}\n- Candidate: ${report.artifacts.candidate}\n- Playwright trace: ${report.artifacts.candidateTrace}${report.visualDiff ? `\n- Visual diff: ${report.visualDiff.url} (${report.visualDiff.changePercent}% changed pixels; ${report.visualDiff.baselineLabel})` : ''}\n\n## Privacy\n\n- **${report.privacy.mode}:** ${report.privacy.repository}\n- **Browser evidence:** ${report.privacy.browser}\n- **AI handoff:** ${report.privacy.ai}\n\n## Codex repair brief\n\n\`\`\`text\n${report.codexPrompt}\n\`\`\`\n`;
}

async function pathExists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function collectProjectFiles(directory, files = [], relative = '', limit = 900) {
  if (files.length >= limit) return files;
  const entries = await fs.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (files.length >= limit) break;
    if (entry.isDirectory() && ['.git', 'node_modules', '.dart_tool', 'build', 'dist', '.next', 'coverage'].includes(entry.name)) continue;
    const nextRelative = path.posix.join(relative, entry.name);
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) await collectProjectFiles(target, files, nextRelative, limit);
    else files.push(nextRelative);
  }
  return files;
}

function routesFromFiles(files) {
  const routes = new Set(['/']);
  for (const file of files) {
    const appMatch = file.match(/^app\/(.+)\/page\.(?:js|jsx|ts|tsx)$/);
    const pagesMatch = file.match(/^pages\/(.+)\.(?:js|jsx|ts|tsx)$/);
    if (appMatch) {
      const pieces = appMatch[1].split('/').filter(piece => !piece.startsWith('('));
      routes.add(`/${pieces.join('/')}`.replace(/\/$/, '') || '/');
    }
    if (pagesMatch) {
      const route = pagesMatch[1].replace(/\/index$/, '').replace(/\[([^\]]+)\]/g, ':$1');
      routes.add(`/${route}`.replace(/\/$/, '') || '/');
    }
  }
  return [...routes].slice(0, 12);
}

function selectorsFromSource(contents) {
  const selectors = new Set();
  const patterns = [
    /getByTestId\(\s*['"`]([^'"`]+)['"`]/g,
    /(?:locator|querySelector)\(\s*['"`]([^'"`]+)['"`]/g,
    /data-testid\s*=\s*['"`]([^'"`]+)['"`]/g
  ];
  for (const content of contents) {
    for (const pattern of patterns) {
      for (const match of content.matchAll(pattern)) {
        const selector = match[1].startsWith('#') || match[1].startsWith('.') || match[1].startsWith('[')
          ? match[1]
          : `[data-testid="${match[1]}"]`;
        selectors.add(selector);
      }
    }
  }
  return [...selectors].slice(0, 16);
}

function inferProjectRuntime(packageJson, hasFlutter) {
  if (hasFlutter) return { framework: 'Flutter Web', startCommand: 'flutter run -d chrome', suggestedUrl: 'http://localhost:3000' };
  const dependencies = { ...(packageJson?.dependencies || {}), ...(packageJson?.devDependencies || {}) };
  const scripts = packageJson?.scripts || {};
  const framework = dependencies.next ? 'Next.js' : dependencies['@vitejs/plugin-react'] || dependencies.vite ? 'Vite' : dependencies.react ? 'React' : packageJson ? 'Node.js web app' : 'Unknown web app';
  const startCommand = scripts.dev ? 'npm run dev' : scripts.start ? 'npm start' : 'Start the local web app';
  const configuredPort = Object.values(scripts).join(' ').match(/--port(?:=|\s+)(\d+)/)?.[1];
  const suggestedUrl = `http://localhost:${configuredPort || (framework === 'Vite' ? '5173' : '3000')}`;
  return { framework, startCommand, suggestedUrl };
}

async function gitContext(repositoryPath) {
  try {
    const { stdout: root } = await execFileAsync('git', ['-C', repositoryPath, 'rev-parse', '--show-toplevel'], { timeout: 10000 });
    const { stdout: branch } = await execFileAsync('git', ['-C', repositoryPath, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 10000 });
    const currentBranch = branch.trim() === 'HEAD' ? 'HEAD' : branch.trim();
    const refExists = async ref => {
      try {
        await execFileAsync('git', ['-C', repositoryPath, 'rev-parse', '--verify', ref], { timeout: 10000 });
        return true;
      } catch {
        return false;
      }
    };
    const defaultBranch = await refExists('main') ? 'main' : await refExists('master') ? 'master' : '';
    const baselineRef = defaultBranch && currentBranch !== defaultBranch
      ? defaultBranch
      : await refExists('HEAD~1') ? 'HEAD~1' : defaultBranch || 'HEAD';
    return { available: true, root: root.trim(), branch: currentBranch, baselineRef, candidateRef: 'HEAD' };
  } catch {
    return { available: false, root: repositoryPath, branch: '', baselineRef: '', candidateRef: '' };
  }
}

async function inspectLiveSelectors(candidateUrl) {
  if (!candidateUrl || !isLocalUrl(candidateUrl)) return [];
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto(candidateUrl, { waitUntil: 'domcontentloaded', timeout: 8000 });
    return await page.locator('button, [role="button"], a[href], input, select, textarea').evaluateAll(elements => elements.slice(0, 20).map(element => {
      if (element.id) return `#${element.id}`;
      if (element.getAttribute('data-testid')) return `[data-testid="${element.getAttribute('data-testid')}"]`;
      return element.tagName.toLowerCase();
    }));
  } catch {
    return [];
  } finally {
    if (browser) await browser.close();
  }
}

async function discoverProject(project) {
  const repositoryPath = text(project.repositoryPath, '', 520);
  if (!repositoryPath) throw new Error('Enter a local repository path before discovering the project.');
  const stat = await fs.stat(repositoryPath).catch(() => null);
  if (!stat?.isDirectory()) throw new Error('The repository path does not exist or is not a directory.');
  const files = await collectProjectFiles(repositoryPath);
  const packagePath = path.join(repositoryPath, 'package.json');
  const packageJson = await pathExists(packagePath) ? JSON.parse(await fs.readFile(packagePath, 'utf8')) : null;
  const runtime = inferProjectRuntime(packageJson, await pathExists(path.join(repositoryPath, 'pubspec.yaml')));
  const git = await gitContext(repositoryPath);
  const fallbackJourney = {
    name: 'Critical user journey',
    path: '/',
    actionSelector: '',
    key: 'Enter',
    expectedSelector: ''
  };
  let changedFiles = [];
  let journey = fallbackJourney;
  let impact = { selectedJourney: journey.name, matchedFiles: [], reason: 'No Git history was found, so Proofline prepared a generic critical journey.', availableJourneys: [journey.name], coverage: { coveredFiles: [], uncoveredFiles: [], reason: 'Git coverage is unavailable until a repository comparison is configured.' } };
  if (git.available && git.baselineRef && git.candidateRef) {
    changedFiles = await readGitDiff(repositoryPath, git.baselineRef, git.candidateRef);
    const selected = await selectImpactedJourney(repositoryPath, changedFiles, fallbackJourney);
    journey = selected.journey;
    impact = selected.impact;
  }
  const testFiles = files.filter(file => /(?:\.spec|\.test|e2e|playwright|cypress)/i.test(file)).slice(0, 20);
  const testContents = await Promise.all(testFiles.map(file => fs.readFile(path.join(repositoryPath, file), 'utf8').catch(() => '')));
  const sourceSelectors = selectorsFromSource(testContents);
  const candidateUrl = text(project.candidateUrl, runtime.suggestedUrl);
  const liveSelectors = await inspectLiveSelectors(candidateUrl);
  return {
    projectName: packageJson?.name || path.basename(repositoryPath),
    repositoryPath: git.root,
    git,
    runtime,
    routes: routesFromFiles(files),
    selectors: [...new Set([...sourceSelectors, ...liveSelectors])].slice(0, 18),
    testFiles,
    changedFiles,
    journey,
    impact,
    suggestedProfile: {
      name: packageJson?.name || path.basename(repositoryPath),
      candidateUrl,
      baselineUrl: text(project.baselineUrl, ''),
      repositoryPath: git.root,
      baselineRef: git.baselineRef,
      candidateRef: git.candidateRef,
      journey
    }
  };
}

function availablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port: nextPort } = server.address();
      server.close(error => error ? reject(error) : resolve(nextPort));
    });
  });
}

async function waitForServer(url, child) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (child.exitCode !== null) throw new Error('The sample storefront server exited before it became ready.');
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The local server is still starting.
    }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error('The sample storefront server did not become ready.');
}

function startStorefront(directory, port) {
  return spawn(process.execPath, ['server.mjs'], {
    cwd: directory,
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
    windowsHide: true
  });
}

async function sampleCommitRefs(sourcePath) {
  const { stdout } = await execFileAsync('git', ['-C', sourcePath, 'log', '--format=%H%x09%s'], { timeout: 15000 });
  const commits = stdout.trim().split(/\r?\n/).filter(Boolean).map(line => {
    const [hash, subject] = line.split('\t');
    return { hash, subject };
  });
  const baseline = commits.find(commit => commit.subject === 'Baseline accessible checkout');
  const candidate = commits.find(commit => commit.subject === 'Agent refines checkout action');
  if (!baseline || !candidate) {
    throw new Error('The sample Git history is incomplete. Run npm run demo:setup in a clean sample folder, then retry.');
  }
  return { baselineRef: baseline.hash, candidateRef: candidate.hash };
}

async function ensureSampleServers() {
  if (sampleServers) return sampleServers;
  const sourcePath = path.join(__dirname, 'examples', 'northstar-storefront');
  if (!await pathExists(path.join(sourcePath, '.git'))) {
    throw new Error('The real sample storefront is not prepared. Run npm run demo:setup, then retry.');
  }
  const worktreeRoot = path.join(__dirname, 'artifacts', 'worktrees', `sample-${Date.now()}`);
  const baselinePath = path.join(worktreeRoot, 'baseline');
  const candidatePath = path.join(worktreeRoot, 'candidate');
  const refs = await sampleCommitRefs(sourcePath);
  await fs.mkdir(worktreeRoot, { recursive: true });
  await execFileAsync('git', ['-C', sourcePath, 'worktree', 'add', '--detach', baselinePath, refs.baselineRef], { timeout: 20000 });
  await execFileAsync('git', ['-C', sourcePath, 'worktree', 'add', '--detach', candidatePath, refs.candidateRef], { timeout: 20000 });
  const baselinePort = await availablePort();
  const candidatePort = await availablePort();
  const baselineProcess = startStorefront(baselinePath, baselinePort);
  const candidateProcess = startStorefront(candidatePath, candidatePort);
  try {
    await Promise.all([
      waitForServer(`http://127.0.0.1:${baselinePort}`, baselineProcess),
      waitForServer(`http://127.0.0.1:${candidatePort}`, candidateProcess)
    ]);
  } catch (error) {
    baselineProcess.kill();
    candidateProcess.kill();
    throw error;
  }
  sampleServers = {
    sourcePath,
    ...refs,
    baselinePath,
    candidatePath,
    baselineUrl: `http://127.0.0.1:${baselinePort}`,
    candidateUrl: `http://127.0.0.1:${candidatePort}`,
    baselineProcess,
    candidateProcess,
    repaired: false
  };
  return sampleServers;
}

async function realSampleAuditRequest() {
  const sample = await ensureSampleServers();
  const changedFiles = await readGitDiff(sample.sourcePath, sample.baselineRef, sample.candidateRef);
  const selected = await selectImpactedJourney(sample.sourcePath, changedFiles, {
    name: 'Checkout completion', path: '/', actionSelector: '#place-order', key: 'Enter', expectedSelector: '#confirmation'
  });
  return {
    projectName: 'Northstar storefront (real Git worktrees)',
    isDemo: false,
    isSampleDemo: true,
    repositoryPath: sample.sourcePath,
    baselineRef: sample.baselineRef,
    candidateRef: sample.candidateRef,
    branch: 'Accessible baseline -> AI candidate',
    baselineUrl: sample.baselineUrl,
    candidateUrl: sample.candidateUrl,
    journey: selected.journey,
    changedFiles,
    impact: selected.impact,
    codexPrompt: `Investigate the failed "${selected.journey.name}" evidence audit. The candidate is an actual Git worktree. Reproduce ${selected.journey.path}, restore semantic keyboard behavior, and add a browser regression test that verifies ${selected.journey.expectedSelector}.`
  };
}

process.once('exit', () => {
  sampleServers?.baselineProcess.kill();
  sampleServers?.candidateProcess.kill();
});

async function resolveAuditRequest(body, origin) {
  if (body?.mode === 'sample-demo') return realSampleAuditRequest();
  if (body?.mode !== 'custom') {
    return {
      projectName: 'Northstar storefront',
      isDemo: true,
      repositoryPath: '',
      baselineRef: '',
      candidateRef: '',
      branch: 'codex/refine-checkout-action',
      baselineUrl: `${origin}/fixture?version=baseline`,
      candidateUrl: `${origin}/fixture?version=candidate`,
      journey: { name: 'Checkout completion', path: '/', actionSelector: '#place-order', key: 'Enter', expectedSelector: '#confirmation' },
      changedFiles,
      impact: {
        selectedJourney: 'Checkout completion',
        matchedFiles: changedFiles.map(file => file.name),
        reason: 'Checkout components and page styles changed, so Proofline selected the checkout completion journey.',
        availableJourneys: ['Checkout completion'],
        coverage: { coveredFiles: changedFiles.map(file => file.name), uncoveredFiles: [], reason: 'The built-in checkout journey covers every demo change.' }
      },
      codexPrompt: 'In src/components/CheckoutButton.tsx, replace the clickable div with a semantic button. Preserve the visual design, ensure Enter and Space activate checkout, restore the card-number label, and add a Playwright keyboard regression test.'
    };
  }

  const project = body.project || {};
  const journey = project.journey || {};
  const candidateUrl = text(project.candidateUrl, '');
  const baselineUrl = text(project.baselineUrl, '');
  if (!isLocalUrl(candidateUrl) || (baselineUrl && !isLocalUrl(baselineUrl))) {
    throw new Error('Proofline only audits apps running on localhost or 127.0.0.1.');
  }
  return {
    projectName: text(project.name, 'Local web project'),
    isDemo: false,
    repositoryPath: text(project.repositoryPath, '', 520),
    baselineRef: text(project.baselineRef, '', 160),
    candidateRef: text(project.candidateRef, '', 160),
    branch: 'local evidence profile',
    baselineUrl: baselineUrl || null,
    candidateUrl,
    journey: {
      name: text(journey.name, 'Critical user journey'),
      path: text(journey.path, '/', 220),
      actionSelector: text(journey.actionSelector, ''),
      actionType: journey.actionType === 'click' ? 'click' : 'key',
      key: text(journey.key, 'Enter', 32),
      expectedSelector: text(journey.expectedSelector, '')
    },
    changedFiles: [
      { name: 'Candidate app', detail: candidateUrl },
      ...(baselineUrl ? [{ name: 'Baseline app', detail: baselineUrl }] : []),
      { name: 'Journey', detail: text(journey.name, 'Critical user journey') }
    ],
    impact: {
      selectedJourney: text(journey.name, 'Critical user journey'),
      matchedFiles: [],
      reason: 'No Git comparison configured, so Proofline ran the configured critical journey.',
      availableJourneys: [text(journey.name, 'Critical user journey')],
      coverage: { coveredFiles: [], uncoveredFiles: [], reason: 'Git coverage is unavailable until a repository comparison is configured.' }
    },
    codexPrompt: `Investigate the failed "${text(journey.name, 'Critical user journey')}" evidence audit. Reproduce the journey at ${text(journey.path, '/')}, fix the failure without changing the intended user flow, and add a browser regression test that verifies ${text(journey.expectedSelector, 'the expected result')}.`
  };
}

async function auditPage(browser, target, artifactPath, includeAccessibility = false, tracePath = null) {
  const context = await browser.newContext({ viewport: { width: 1120, height: 760 } });
  try {
    if (tracePath) await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    await page.goto(target.url, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(250);
    await page.screenshot({ path: artifactPath });

    let journeyPassed = true;
    let journeyDetail = 'Page loaded and screenshot captured.';
    if (target.journey.actionSelector) {
      const action = page.locator(target.journey.actionSelector);
      const isClick = target.journey.actionType === 'click';
      if (isClick) await action.click();
      else {
        await action.focus();
        await page.keyboard.press(target.journey.key || 'Enter');
      }
      if (target.journey.expectedSelector) {
        journeyPassed = await page.locator(target.journey.expectedSelector).isVisible();
        journeyDetail = journeyPassed
          ? `${isClick ? 'Click' : target.journey.key || 'Enter'} completed the journey.`
          : `${isClick ? 'Click' : target.journey.key || 'Enter'} did not reveal ${target.journey.expectedSelector}.`;
      }
    } else if (target.journey.expectedSelector) {
      journeyPassed = await page.locator(target.journey.expectedSelector).isVisible();
      journeyDetail = journeyPassed ? 'Expected result is visible.' : `${target.journey.expectedSelector} is not visible.`;
    }

    let violations = [];
    if (includeAccessibility) {
      const results = await new AxeBuilder({ page }).analyze();
      violations = results.violations.map(violation => ({
        id: violation.id,
        impact: violation.impact || 'moderate',
        help: violation.help,
        nodes: violation.nodes.length
      }));
    }
    return { journeyPassed, journeyDetail, consoleErrors, violations };
  } finally {
    if (tracePath) await context.tracing.stop({ path: tracePath }).catch(() => {});
    await context.close();
  }
}

function recorderScript() {
  return `<script>
(() => {
  let mode = 'record';
  const selector = element => {
    if (!element || element === document.body) return 'body';
    if (element.id) return '#' + CSS.escape(element.id);
    const testId = element.getAttribute('data-testid');
    if (testId) return '[data-testid="' + CSS.escape(testId) + '"]';
    const name = element.getAttribute('name');
    if (name) return element.tagName.toLowerCase() + '[name="' + CSS.escape(name) + '"]';
    const role = element.getAttribute('role');
    if (role) return '[role="' + CSS.escape(role) + '"]';
    const tag = element.tagName.toLowerCase();
    const siblings = Array.from(element.parentElement ? element.parentElement.children : []).filter(item => item.tagName === element.tagName);
    return siblings.length === 1 ? tag : tag + ':nth-of-type(' + (siblings.indexOf(element) + 1) + ')';
  };
  const publish = (kind, target, detail = {}) => parent.postMessage({ source: 'proofline-recorder', kind, selector: selector(target), label: (target.innerText || target.getAttribute('aria-label') || target.getAttribute('placeholder') || target.id || target.tagName).trim().slice(0, 80), ...detail }, '*');
  window.addEventListener('message', event => { if (event.data?.source === 'proofline-recorder-control') mode = event.data.mode || 'record'; });
  document.addEventListener('click', event => {
    if (mode === 'mark-success') { event.preventDefault(); event.stopPropagation(); publish('expected', event.target); mode = 'record'; return; }
    publish('click', event.target);
  }, true);
  document.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === 'Space') publish('key', event.target, { key: event.key === 'Space' ? ' ' : event.key }); }, true);
  document.addEventListener('input', event => publish('input', event.target), true);
  parent.postMessage({ source: 'proofline-recorder', kind: 'ready', path: location.pathname }, '*');
})();</script>`;
}

app.get('/api/recorder-frame', async (req, res) => {
  const target = text(req.query.url, '', 1000);
  if (!isLocalUrl(target)) {
    res.status(400).type('html').send('Proofline recorder only opens localhost targets.');
    return;
  }
  try {
    const targetUrl = new URL(target);
    const response = await fetch(targetUrl, { redirect: 'follow' });
    const contentType = response.headers.get('content-type') || '';
    if (!response.ok || !contentType.includes('text/html')) throw new Error('Target did not return an HTML page.');
    const base = `<base href="${targetUrl.toString().replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">`;
    const html = await response.text();
    const instrumented = html.includes('</head>')
      ? html.replace('</head>', `${base}${recorderScript()}</head>`)
      : `${base}${recorderScript()}${html}`;
    res.type('html').send(instrumented);
  } catch (error) {
    res.status(400).type('html').send(`Could not open local recorder target: ${error.message}`);
  }
});

app.get('/fixture', (req, res) => res.type('html').send(fixture(req.query.version === 'baseline' ? 'baseline' : 'candidate')));

app.get('/api/demo-info', (req, res) => {
  res.json({
    repositoryPath: path.join(__dirname, 'fixtures', 'git-demo'),
    baselineRef: 'HEAD~1',
    candidateRef: 'HEAD'
  });
});

app.post('/api/discover', async (req, res) => {
  try {
    res.json(await discoverProject(req.body || {}));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/demo-repair', (req, res) => {
  demoRepairApplied = true;
  res.json({ applied: true, message: 'Prepared demo repair applied. Rerun the evidence audit to verify it.' });
});

app.post('/api/demo-reset', (req, res) => {
  demoRepairApplied = false;
  res.json({ reset: true });
});

app.post('/api/sample-repair', async (req, res) => {
  try {
    const sample = await ensureSampleServers();
    const target = path.join(sample.candidatePath, 'app.js');
    const source = await fs.readFile(target, 'utf8');
    const repaired = source
      .replace("const cardField = '<input id=\"card\" placeholder=\"Card number\" inputmode=\"numeric\" />';", "const cardField = '<label for=\"card\">Card number</label><input id=\"card\" placeholder=\"4242 4242 4242 4242\" inputmode=\"numeric\" />';")
      .replace("const checkoutAction = '<div id=\"place-order\" class=\"place-order\" role=\"button\" tabindex=\"0\" onclick=\"completeOrder()\">Place order <span aria-hidden=\"true\">-&gt;</span></div>';", "const checkoutAction = '<button id=\"place-order\" class=\"place-order\" type=\"button\" onclick=\"completeOrder()\">Place order <span aria-hidden=\"true\">-&gt;</span></button>';" );
    if (repaired === source) throw new Error('The sample repair was already applied or the worktree changed unexpectedly.');
    await fs.writeFile(target, repaired);
    sample.repaired = true;
    res.json({ applied: true, message: 'Applied the repair to the actual candidate worktree.' });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/audits', async (req, res) => {
  const auditId = `audit-${Date.now()}`;
  const artifactDir = path.join(__dirname, 'artifacts', auditId);
  await fs.mkdir(artifactDir, { recursive: true });
  const timeline = [];
  const startedAt = new Date();
  let audit;
  try {
    audit = await resolveAuditRequest(req.body, `${req.protocol}://${req.get('host')}`);
  } catch (error) {
    res.status(400).json({ error: error.message });
    return;
  }

  if (!audit.isDemo && audit.repositoryPath && audit.baselineRef && audit.candidateRef) {
    try {
      audit.changedFiles = await readGitDiff(audit.repositoryPath, audit.baselineRef, audit.candidateRef);
      const impact = await selectImpactedJourney(audit.repositoryPath, audit.changedFiles, audit.journey);
      audit.journey = impact.journey;
      audit.impact = impact.impact;
      audit.additionalJourneys = await affectedJourneysForChange(audit.repositoryPath, audit.changedFiles, audit.journey);
      audit.codexPrompt = `Investigate the failed "${audit.journey.name}" evidence audit. Reproduce the journey at ${audit.journey.path}, fix the failure without changing the intended user flow, and add a browser regression test that verifies ${audit.journey.expectedSelector || 'the expected result'}.`;
      timeline.push({ label: 'Git change surface', detail: `Read ${audit.changedFiles.length} changed file${audit.changedFiles.length === 1 ? '' : 's'} from ${audit.baselineRef} to ${audit.candidateRef}.` });
    } catch (error) {
      res.status(400).json({ error: `Git evidence could not be prepared: ${error.message}` });
      return;
    }
  }

  const testPlan = buildTestPlan(audit.changedFiles, audit.impact);
  const priorBaseline = await readApprovedBaseline(audit.projectName);
  timeline.push({ label: 'Impact selection', detail: audit.impact.reason });
  timeline.push({ label: 'Test budget', detail: `${testPlan.label} (${testPlan.level} risk): ${testPlan.detail}` });
  let browser;
  const checks = [];
  let axeViolations = [];
  let visualDiff = null;
  let journeyMatrix = [];
  let flakyResult = null;
  try {
    browser = await chromium.launch({ headless: true });
    if (audit.baselineUrl) {
      const baseline = await auditPage(browser, { url: journeyUrl(audit.baselineUrl, audit.journey.path), journey: audit.journey }, path.join(artifactDir, 'baseline.png'));
      checks.push({ name: `Baseline: ${audit.journey.name}`, status: baseline.journeyPassed ? 'passed' : 'failed', detail: baseline.journeyDetail });
      timeline.push({ label: 'Baseline journey', detail: baseline.journeyDetail });
    } else {
      await fs.copyFile(path.join(__dirname, 'public', 'placeholder-evidence.svg'), path.join(artifactDir, 'baseline.svg'));
    }

    const candidate = await auditPage(
      browser,
      { url: journeyUrl(audit.candidateUrl, audit.journey.path), journey: audit.journey },
      path.join(artifactDir, 'candidate.png'),
      true,
      path.join(artifactDir, 'candidate-trace.zip')
    );
    timeline.push({ label: 'Candidate journey', detail: candidate.journeyDetail });
    if (audit.baselineUrl) {
      const visualBaselinePath = priorBaseline?.imagePath || path.join(artifactDir, 'baseline.png');
      const diff = await createVisualDiff(
        visualBaselinePath,
        path.join(artifactDir, 'candidate.png'),
        path.join(artifactDir, 'visual-diff.png')
      );
      if (diff) {
        visualDiff = {
          ...diff,
          url: `/artifacts/${auditId}/visual-diff.png`,
          baselineLabel: priorBaseline ? `Approved visual baseline from ${priorBaseline.approvedAt}` : 'Git baseline screenshot'
        };
        timeline.push({ label: 'Visual comparison', detail: `${visualDiff.changePercent}% of pixels changed against the ${priorBaseline ? 'approved visual baseline' : 'Git baseline'}.` });
      }
    }
    let primaryStatus = candidate.journeyPassed ? 'passed' : 'failed';
    let primaryDetail = candidate.journeyDetail;
    if (!candidate.journeyPassed) {
      const retry = await auditPage(browser, { url: journeyUrl(audit.candidateUrl, audit.journey.path), journey: audit.journey }, path.join(artifactDir, 'candidate-retry.png'));
      flakyResult = {
        attempted: true,
        classification: retry.journeyPassed ? 'possibly-flaky' : 'reproducible',
        firstRun: candidate.journeyDetail,
        retry: retry.journeyDetail
      };
      if (retry.journeyPassed) {
        primaryStatus = 'review';
        primaryDetail = `${candidate.journeyDetail} Retry passed, so this is possibly flaky and requires review.`;
      } else {
        primaryDetail = `${candidate.journeyDetail} Retry reproduced the failure.`;
      }
      timeline.push({ label: 'Failure retry', detail: flakyResult.classification === 'reproducible' ? 'Failure reproduced in a fresh browser context.' : 'Retry passed; Proofline marked this result as possibly flaky.' });
    }
    checks.push({ name: `Candidate: ${audit.journey.name}`, status: primaryStatus, detail: primaryDetail });
    journeyMatrix.push({ name: audit.journey.name, path: audit.journey.path, status: primaryStatus, detail: primaryDetail, selected: true });
    for (const journey of audit.additionalJourneys || []) {
      const result = await auditPage(browser, { url: journeyUrl(audit.candidateUrl, journey.path), journey }, path.join(artifactDir, `journey-${journeyMatrix.length}.png`));
      const status = result.journeyPassed ? 'passed' : 'failed';
      checks.push({ name: `Affected journey: ${journey.name}`, status, detail: result.journeyDetail });
      journeyMatrix.push({ name: journey.name, path: journey.path, status, detail: result.journeyDetail, selected: false });
      timeline.push({ label: `Affected journey: ${journey.name}`, detail: result.journeyDetail });
    }
    axeViolations = candidate.violations;
    checks.push({ name: 'Accessibility scan', status: axeViolations.length ? 'failed' : 'passed', detail: axeViolations.length ? `${axeViolations.length} accessibility issue${axeViolations.length === 1 ? '' : 's'} found.` : 'No axe violations found.' });
    checks.push({ name: 'Browser console', status: candidate.consoleErrors.length ? 'failed' : 'passed', detail: candidate.consoleErrors.length ? candidate.consoleErrors.join(' | ') : 'No console errors captured.' });
    timeline.push({ label: 'Accessibility scan', detail: axeViolations.length ? `${axeViolations.length} issue${axeViolations.length === 1 ? '' : 's'} found.` : 'No violations found.' });
    timeline.push({ label: 'Browser console', detail: candidate.consoleErrors.length ? `${candidate.consoleErrors.length} error${candidate.consoleErrors.length === 1 ? '' : 's'} captured.` : 'No errors captured.' });
  } catch (error) {
    checks.push({ name: 'Audit runner', status: 'failed', detail: error.message });
    timeline.push({ label: 'Audit runner', detail: error.message });
  } finally {
    if (browser) await browser.close();
  }

  const failed = checks.filter(check => check.status === 'failed');
  const needsReview = checks.some(check => check.status === 'review');
  const status = failed.length ? 'blocked' : needsReview ? 'review' : 'ready';
  const prVerdict = buildVerdict(status, audit.impact, testPlan);
  timeline.push({ label: 'Decision', detail: `${prVerdict.label}: ${prVerdict.detail}` });
  const report = {
    id: auditId,
    status,
    projectName: audit.projectName,
    isDemo: audit.isDemo,
    isSampleDemo: audit.isSampleDemo || false,
    branch: audit.branch,
    journeyName: audit.journey.name,
    summary: failed.length ? `Merge blocked: ${audit.projectName} has ${failed.length} evidence issue${failed.length === 1 ? '' : 's'} in the ${audit.journey.name} journey.` : needsReview ? `Evidence needs review: ${audit.projectName} produced an inconsistent browser result.` : `Evidence complete: ${audit.projectName} passed the ${audit.journey.name} journey.`,
    score: Math.max(40, 100 - failed.length * 21 - axeViolations.length * 6 - (needsReview ? 12 : 0)),
    checks,
    violations: axeViolations,
    flakyResult,
    journeyMatrix,
    changedFiles: audit.changedFiles,
    impact: audit.impact,
    testPlan,
    prVerdict,
    privacy: buildPrivacySummary(),
    timeline: [{ label: 'Audit started', detail: startedAt.toLocaleTimeString() }, ...timeline],
    baselineApproval: {
      approvedAt: priorBaseline?.approvedAt || null,
      sourceAudit: priorBaseline?.sourceAudit || null,
      historyCount: priorBaseline?.history?.length || 0,
      canApprove: status === 'ready',
      note: priorBaseline ? `${priorBaseline.history?.length || 1} approved local visual baseline${(priorBaseline.history?.length || 1) === 1 ? '' : 's'} retained; the newest is used for the next comparison.` : 'Approve a passing candidate to use its screenshot as the next local visual baseline.'
    },
    artifacts: {
      baseline: audit.baselineUrl ? `/artifacts/${auditId}/baseline.png` : `/artifacts/${auditId}/baseline.svg`,
      candidate: `/artifacts/${auditId}/candidate.png`,
      candidateTrace: `/artifacts/${auditId}/candidate-trace.zip`
    },
    visualDiff,
    comparison: { baselineLabel: audit.baselineUrl ? 'Baseline app' : 'No baseline supplied', candidateLabel: 'Candidate app' },
    codexPrompt: audit.codexPrompt,
    repair: {
      canApplyDemo: audit.isDemo && failed.length > 0 && !demoRepairApplied,
      applied: audit.isDemo && demoRepairApplied,
      canApplySample: audit.isSampleDemo && failed.length > 0 && !sampleServers?.repaired,
      sampleApplied: audit.isSampleDemo && sampleServers?.repaired,
      rerunInstruction: audit.isDemo
        ? 'Apply the prepared demo repair, then rerun the same evidence audit.'
        : audit.isSampleDemo
          ? 'Apply the repair to the actual candidate worktree, then rerun the same evidence audit.'
        : 'Use the repair brief with Codex, save the fix in your local app, then rerun the same evidence audit.'
    },
    exports: {
      markdown: `/api/audits/${auditId}/export?format=markdown`,
      json: `/api/audits/${auditId}/export?format=json`,
      prComment: `/api/audits/${auditId}/export?format=pr-comment`
    }
  };
  auditReports.set(auditId, report);
  auditArtifactPaths.set(auditId, artifactDir);
  res.json(report);
});

app.post('/api/audits/:auditId/approve-baseline', async (req, res) => {
  const report = auditReports.get(req.params.auditId);
  const artifactDir = auditArtifactPaths.get(req.params.auditId);
  if (!report || !artifactDir) {
    res.status(404).json({ error: 'The audit is no longer available. Run it again before approving a baseline.' });
    return;
  }
  if (report.status !== 'ready') {
    res.status(400).json({ error: 'Only a passing evidence run can become an approved visual baseline.' });
    return;
  }
  try {
    const locations = approvedBaselinePaths(report.projectName);
    await fs.mkdir(locations.directory, { recursive: true });
    const existing = await readApprovedBaseline(report.projectName);
    const approvedAt = new Date().toISOString();
    const imageFile = `${projectKey(report.projectName)}-${Date.now()}.png`;
    await fs.copyFile(path.join(artifactDir, 'candidate.png'), path.join(locations.directory, imageFile));
    const history = [...(existing?.history || []), { approvedAt, sourceAudit: report.id, imageFile }].slice(-20);
    const approval = { approvedAt, sourceAudit: report.id, projectName: report.projectName, activeImage: imageFile, history };
    await fs.writeFile(locations.metadata, JSON.stringify(approval, null, 2));
    report.baselineApproval = { ...approval, historyCount: history.length, canApprove: false, note: `Candidate screenshot approved locally. ${history.length} baseline version${history.length === 1 ? '' : 's'} retained; the next audit will compare against the newest.` };
    res.json({ approved: true, baselineApproval: report.baselineApproval });
  } catch (error) {
    res.status(400).json({ error: `Could not approve the visual baseline: ${error.message}` });
  }
});

app.get('/api/audits/:auditId/export', (req, res) => {
  const report = auditReports.get(req.params.auditId);
  if (!report) {
    res.status(404).json({ error: 'The evidence report is no longer available. Run the audit again.' });
    return;
  }
  if (req.query.format === 'json') {
    res.type('application/json').attachment(`${report.id}.json`).send(JSON.stringify(report, null, 2));
    return;
  }
  if (req.query.format === 'pr-comment') {
    res.type('text/markdown').attachment(`${report.id}.pr.md`).send(prCommentBundle(report));
    return;
  }
  res.type('text/markdown').attachment(`${report.id}.md`).send(markdownBundle(report));
});

app.listen(port, '127.0.0.1', () => console.log(`Proofline running at http://localhost:${port}`));
