const runButtons = [document.querySelector('#run-audit'), document.querySelector('#run-audit-alt')];
const emptyState = document.querySelector('#empty-state');
const loading = document.querySelector('#loading');
const report = document.querySelector('#report');
const loadingText = document.querySelector('#loading-text');
const dialog = document.querySelector('#project-dialog');
const form = document.querySelector('#project-form');
const recorderDialog = document.querySelector('#recorder-dialog');
const recorderFrame = document.querySelector('#recorder-frame');
const recorderStatus = document.querySelector('#recorder-status');
const recorderSteps = document.querySelector('#recorded-steps');
const historyDialog = document.querySelector('#history-dialog');
const historyList = document.querySelector('#history-list');
let activeProject = readProjectProfile();
let recording = { steps: [], actionSelector: '', actionType: 'key', key: 'Enter', expectedSelector: '', path: '/' };

addGitFields();
runButtons.forEach(button => button.addEventListener('click', () => runAudit(activeProject ? null : 'sample')));
document.querySelector('#configure-project').addEventListener('click', openProjectDialog);
document.querySelector('#record-journey').addEventListener('click', openRecorder);
document.querySelector('#close-dialog').addEventListener('click', () => dialog.close());
document.querySelector('#cancel-dialog').addEventListener('click', () => dialog.close());
document.querySelector('#use-demo-values').addEventListener('click', useDemoValues);
document.querySelector('#discover-project').addEventListener('click', discoverProject);
form.addEventListener('submit', saveProjectAndRun);
document.querySelector('#close-recorder').addEventListener('click', () => recorderDialog.close());
document.querySelector('#start-recorder').addEventListener('click', startRecorder);
document.querySelector('#mark-success').addEventListener('click', markSuccessElement);
document.querySelector('#copy-journey-config').addEventListener('click', copyJourneyConfig);
document.querySelector('#use-recording').addEventListener('click', useRecordedJourney);
document.querySelector('#nav-evidence').addEventListener('click', openEvidenceInbox);
document.querySelector('#nav-repositories').addEventListener('click', openRepositories);
document.querySelector('#nav-history').addEventListener('click', openAuditHistory);
document.querySelector('#close-history').addEventListener('click', () => historyDialog.close());
document.querySelector('#close-history-bottom').addEventListener('click', () => historyDialog.close());
document.querySelector('#clear-history').addEventListener('click', clearAuditHistory);
window.addEventListener('message', receiveRecordingEvent);
renderActiveProject();

function readProjectProfile() {
  try {
    return JSON.parse(localStorage.getItem('proofline-local-project'));
  } catch {
    return null;
  }
}

function readAuditHistory() {
  try {
    const history = JSON.parse(localStorage.getItem('proofline-audit-history'));
    return Array.isArray(history) ? history : [];
  } catch {
    return [];
  }
}

function saveAuditHistory(data) {
  const history = readAuditHistory().filter(item => item.report?.id !== data.id);
  history.unshift({ savedAt: new Date().toISOString(), report: data });
  localStorage.setItem('proofline-audit-history', JSON.stringify(history.slice(0, 10)));
}

function setActiveNav(id) {
  document.querySelectorAll('.sidebar nav a').forEach(link => link.classList.toggle('active', link.id === id));
}

function openEvidenceInbox(event) {
  event.preventDefault();
  setActiveNav('nav-evidence');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function openRepositories(event) {
  event.preventDefault();
  setActiveNav('nav-repositories');
  openProjectDialog();
}

function openAuditHistory(event) {
  event.preventDefault();
  setActiveNav('nav-history');
  renderAuditHistory();
  historyDialog.showModal();
}

function renderAuditHistory() {
  const history = readAuditHistory();
  historyList.replaceChildren();
  if (!history.length) {
    historyList.innerHTML = '<p class="history-empty">No local audits yet. Run an audit to save its evidence here.</p>';
    return;
  }
  history.forEach((entry, index) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = `history-item ${entry.report.status}`;
    item.innerHTML = `<span>${escapeHtml(entry.report.prVerdict?.label || entry.report.status)}</span><div><strong>${escapeHtml(entry.report.projectName)}</strong><small>${escapeHtml(entry.report.journeyName)} · ${entry.report.score}/100 · ${new Date(entry.savedAt).toLocaleString()}</small></div>`;
    item.addEventListener('click', () => {
      const selected = readAuditHistory()[index];
      if (!selected?.report) return;
      historyDialog.close();
      setActiveNav('nav-evidence');
      renderReport(selected.report, { saveHistory: false });
    });
    historyList.append(item);
  });
}

function clearAuditHistory() {
  localStorage.removeItem('proofline-audit-history');
  renderAuditHistory();
}

function addGitFields() {
  form.querySelector('.form-grid').insertAdjacentHTML('beforeend', `
    <label class="wide-field">Repository path <small>optional, enables Git diff</small><input id="repository-path" name="repositoryPath" placeholder="C:\\Projects\\my-app" /></label>
    <label>Baseline Git ref <small>optional</small><input id="baseline-ref" name="baselineRef" value="main" placeholder="main" /></label>
    <label>Candidate Git ref <small>optional</small><input id="candidate-ref" name="candidateRef" value="HEAD" placeholder="HEAD" /></label>
    <div class="wide-field discovery-controls"><button type="button" id="discover-project" class="secondary">Discover project</button><p>Paste a local path, then let Proofline propose the refs, runtime, journey, routes, and selectors.</p></div>
  `);
}

function openProjectDialog() {
  const profile = activeProject || {};
  document.querySelector('#project-input-name').value = profile.name || '';
  document.querySelector('#journey-name').value = profile.journey?.name || '';
  document.querySelector('#candidate-url').value = profile.candidateUrl || '';
  document.querySelector('#baseline-url').value = profile.baselineUrl || '';
  document.querySelector('#journey-path').value = profile.journey?.path || '/';
  document.querySelector('#action-selector').value = profile.journey?.actionSelector || '';
  document.querySelector('#journey-key').value = profile.journey?.key || 'Enter';
  document.querySelector('#expected-selector').value = profile.journey?.expectedSelector || '';
  document.querySelector('#repository-path').value = profile.repositoryPath || '';
  document.querySelector('#baseline-ref').value = profile.baselineRef || 'main';
  document.querySelector('#candidate-ref').value = profile.candidateRef || 'HEAD';
  dialog.showModal();
}

function openRecorder() {
  const url = activeProject?.candidateUrl || `${location.origin}/fixture?version=candidate`;
  document.querySelector('#recorder-url').value = url;
  recorderDialog.showModal();
}

function startRecorder() {
  const url = document.querySelector('#recorder-url').value.trim();
  if (!url) return;
  recording = { steps: [], actionSelector: '', actionType: 'key', key: 'Enter', expectedSelector: '', path: '/' };
  recorderSteps.replaceChildren();
  recorderStatus.textContent = 'Opening the local page. Interact with the flow in the recorder below.';
  document.querySelector('#mark-success').disabled = true;
  document.querySelector('#copy-journey-config').disabled = true;
  document.querySelector('#use-recording').disabled = true;
  recorderFrame.classList.remove('hidden');
  recorderFrame.src = `/api/recorder-frame?url=${encodeURIComponent(url)}`;
}

function markSuccessElement() {
  recorderFrame.contentWindow?.postMessage({ source: 'proofline-recorder-control', mode: 'mark-success' }, location.origin);
  recorderStatus.textContent = 'Click the success message or final state in the recorder to mark it as the expected result.';
}

function receiveRecordingEvent(event) {
  const data = event.data;
  if (data?.source !== 'proofline-recorder') return;
  if (data.kind === 'ready') {
    recording.path = data.path || '/';
    recorderStatus.textContent = 'Recording is ready. Complete the journey, then mark the success element.';
    document.querySelector('#mark-success').disabled = false;
    return;
  }
  if (!['click', 'key', 'input', 'expected'].includes(data.kind) || !data.selector) return;
  if (data.kind === 'expected') {
    recording.expectedSelector = data.selector;
    recorderStatus.textContent = `Success element captured: ${data.selector}`;
    document.querySelector('#use-recording').disabled = !recording.actionSelector;
    document.querySelector('#copy-journey-config').disabled = !recording.actionSelector;
  } else if (data.kind === 'key') {
    recording.actionSelector = data.selector;
    recording.actionType = 'key';
    recording.key = data.key || 'Enter';
  } else if (data.kind === 'click' && !recording.actionSelector) {
    recording.actionSelector = data.selector;
    recording.actionType = 'click';
  }
  recording.steps.push({ kind: data.kind, selector: data.selector, label: data.label || data.selector });
  renderRecordingSteps();
}

async function copyJourneyConfig(event) {
  const payload = {
    journeys: [{
      name: 'Recorded critical journey',
      files: ['src/**'],
      path: recording.path,
      actionSelector: recording.actionSelector,
      actionType: recording.actionType,
      key: recording.key,
      expectedSelector: recording.expectedSelector
    }]
  };
  try {
    await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
    event.currentTarget.textContent = 'Config copied';
    setTimeout(() => { event.currentTarget.textContent = 'Copy proofline.json entry'; }, 1600);
  } catch {
    event.currentTarget.textContent = 'Copy unavailable';
  }
}

function renderRecordingSteps() {
  recorderSteps.innerHTML = recording.steps.slice(-8).map(step => `<div><span>${escapeHtml(step.kind)}</span><strong>${escapeHtml(step.label)}</strong><code>${escapeHtml(step.selector)}</code></div>`).join('');
}

function useRecordedJourney() {
  const candidateUrl = document.querySelector('#recorder-url').value.trim();
  const base = activeProject || { name: 'Recorded local project', candidateUrl, baselineUrl: '', repositoryPath: '', baselineRef: 'main', candidateRef: 'HEAD' };
  activeProject = {
    ...base,
    candidateUrl,
    journey: {
      name: base.journey?.name || 'Recorded critical journey',
      path: recording.path,
      actionSelector: recording.actionSelector,
      actionType: recording.actionType,
      key: recording.key,
      expectedSelector: recording.expectedSelector
    }
  };
  localStorage.setItem('proofline-local-project', JSON.stringify(activeProject));
  recorderDialog.close();
  renderActiveProject();
  openProjectDialog();
}

async function useDemoValues() {
  document.querySelector('#project-input-name').value = 'Northstar local demo';
  document.querySelector('#journey-name').value = 'Checkout completion';
  document.querySelector('#candidate-url').value = `${location.origin}/fixture?version=candidate`;
  document.querySelector('#baseline-url').value = `${location.origin}/fixture?version=baseline`;
  document.querySelector('#journey-path').value = '/';
  document.querySelector('#action-selector').value = '#place-order';
  document.querySelector('#journey-key').value = 'Enter';
  document.querySelector('#expected-selector').value = '#confirmation';
  try {
    const demo = await (await fetch('/api/demo-info')).json();
    document.querySelector('#repository-path').value = demo.repositoryPath;
    document.querySelector('#baseline-ref').value = demo.baselineRef;
    document.querySelector('#candidate-ref').value = demo.candidateRef;
  } catch {
    document.querySelector('#repository-path').value = '';
    document.querySelector('#baseline-ref').value = 'main';
    document.querySelector('#candidate-ref').value = 'HEAD';
  }
}

async function discoverProject() {
  const button = document.querySelector('#discover-project');
  const repositoryPath = document.querySelector('#repository-path').value.trim();
  if (!repositoryPath) {
    showDiscoveryMessage('Enter a local repository path first.', true);
    return;
  }
  button.disabled = true;
  button.textContent = 'Discovering...';
  try {
    const response = await fetch('/api/discover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repositoryPath,
        candidateUrl: document.querySelector('#candidate-url').value.trim(),
        baselineUrl: document.querySelector('#baseline-url').value.trim()
      })
    });
    const discovery = await response.json();
    if (!response.ok) throw new Error(discovery.error || 'Could not discover this project.');
    applyDiscovery(discovery);
  } catch (error) {
    showDiscoveryMessage(escapeHtml(error.message), true);
  } finally {
    button.disabled = false;
    button.textContent = 'Discover project';
  }
}

function applyDiscovery(discovery) {
  const profile = discovery.suggestedProfile;
  document.querySelector('#project-input-name').value = profile.name;
  document.querySelector('#candidate-url').value = profile.candidateUrl;
  document.querySelector('#repository-path').value = profile.repositoryPath;
  document.querySelector('#baseline-ref').value = profile.baselineRef;
  document.querySelector('#candidate-ref').value = profile.candidateRef;
  document.querySelector('#journey-name').value = profile.journey.name;
  document.querySelector('#journey-path').value = profile.journey.path;
  document.querySelector('#action-selector').value = profile.journey.actionSelector;
  document.querySelector('#journey-key').value = profile.journey.key;
  document.querySelector('#expected-selector').value = profile.journey.expectedSelector;
  const routeText = discovery.routes.slice(0, 5).join(', ') || '/';
  const selectorText = discovery.selectors.slice(0, 5).join(', ') || 'No reusable selectors found';
  const gitText = discovery.git.available
    ? `${discovery.git.branch || 'HEAD'}: ${profile.baselineRef} -> ${profile.candidateRef}`
    : 'No Git repository found; the audit will use the configured journey only.';
  showDiscoveryMessage(`<strong>${escapeHtml(discovery.runtime.framework)}</strong> - ${escapeHtml(discovery.runtime.startCommand)}<br><span>Git:</span> ${escapeHtml(gitText)}<br><span>Routes:</span> ${escapeHtml(routeText)}<br><span>Selectors:</span> ${escapeHtml(selectorText)}<br><span>Selection:</span> ${escapeHtml(discovery.impact.reason)}`);
}

function showDiscoveryMessage(message, isError = false) {
  let result = document.querySelector('#discovery-result');
  if (!result) {
    result = document.createElement('div');
    result.id = 'discovery-result';
    result.className = 'discovery-result';
    form.querySelector('.form-grid').append(result);
  }
  result.classList.toggle('error', isError);
  result.innerHTML = message;
}

function saveProjectAndRun(event) {
  event.preventDefault();
  const values = new FormData(form);
  activeProject = {
    name: values.get('name').trim(),
    candidateUrl: values.get('candidateUrl').trim(),
    baselineUrl: values.get('baselineUrl').trim(),
    repositoryPath: values.get('repositoryPath').trim(),
    baselineRef: values.get('baselineRef').trim(),
    candidateRef: values.get('candidateRef').trim(),
    journey: {
      name: values.get('journeyName').trim(),
      path: values.get('path').trim() || '/',
      actionSelector: values.get('actionSelector').trim(),
      key: values.get('key').trim() || 'Enter',
      expectedSelector: values.get('expectedSelector').trim()
    }
  };
  localStorage.setItem('proofline-local-project', JSON.stringify(activeProject));
  dialog.close();
  renderActiveProject();
  runAudit();
}

function renderActiveProject() {
  const projectName = document.querySelector('#project-name');
  const projectDetails = document.querySelector('#project-details');
  const heroTitle = document.querySelector('#hero-title');
  const heroCopy = document.querySelector('#hero-copy');
  if (!activeProject) {
    projectName.textContent = 'Northstar storefront';
    projectDetails.innerHTML = 'Connected demo repository <code>codex/refine-checkout-action</code>';
    heroTitle.textContent = "Did your agent's checkout change actually work?";
    heroCopy.textContent = 'Proofline runs the important journey, compares what changed, and collects evidence your team can trust.';
    return;
  }
  projectName.textContent = activeProject.name;
  projectDetails.innerHTML = `Local profile <code>${escapeHtml(activeProject.journey.name)}</code>`;
  heroTitle.textContent = `Will ${activeProject.journey.name.toLowerCase()} still work?`;
  heroCopy.textContent = 'Proofline will exercise your configured local app, scan it for accessibility issues, and capture fresh evidence.';
}

async function runAudit(mode = null) {
  runButtons.forEach(button => button.disabled = true);
  emptyState.classList.add('hidden');
  report.classList.add('hidden');
  loading.classList.remove('hidden');
  const stages = ['Launching a clean browser session...', 'Running the critical user journey...', 'Capturing browser evidence...', 'Scanning accessibility...', 'Packaging evidence report...'];
  let stage = 0;
  const interval = setInterval(() => { loadingText.textContent = stages[Math.min(++stage, stages.length - 1)]; }, 650);
  try {
    const payload = mode === 'sample'
      ? { mode: 'sample-demo' }
      : activeProject && mode !== 'demo'
        ? { mode: 'custom', project: activeProject }
        : {};
    const response = await fetch('/api/audits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The runner could not complete the audit.');
    renderReport(data);
  } catch (error) {
    loadingText.textContent = error.message;
    setTimeout(() => { emptyState.classList.remove('hidden'); loading.classList.add('hidden'); }, 2200);
  } finally {
    clearInterval(interval);
    runButtons.forEach(button => button.disabled = false);
  }
}

function renderReport(data, options = {}) {
  if (options.saveHistory !== false) saveAuditHistory(data);
  const template = document.querySelector('#report-template');
  report.replaceChildren(template.content.cloneNode(true));
  if (data.isSampleDemo) {
    document.querySelector('#project-name').textContent = 'Northstar storefront';
    document.querySelector('#project-details').innerHTML = `Real Git worktrees <code>${escapeHtml(data.branch)}</code>`;
  } else if (!data.isDemo) {
    document.querySelector('#project-details').innerHTML = `Local profile <code>${escapeHtml(data.journeyName)}</code>`;
  }
  report.querySelector('.report-summary').textContent = data.summary;
  report.querySelector('.score').textContent = data.score;
  report.querySelector('.file-count').textContent = data.changedFiles.length;
  report.querySelector('.check-count').textContent = data.checks.length;
  report.querySelector('.risk-count').textContent = data.checks.filter(check => check.status !== 'passed').length;
  report.querySelector('.journey-title').textContent = data.journeyName;
  report.querySelector('.baseline-image').src = data.artifacts.baseline;
  report.querySelector('.candidate-image').src = data.artifacts.candidate;
  report.querySelector('.baseline-caption').innerHTML = `<span class="success-dot">o</span> ${escapeHtml(data.comparison.baselineLabel)}`;
  report.querySelector('.candidate-caption').innerHTML = `<span class="error-dot">o</span> ${escapeHtml(data.comparison.candidateLabel)}`;
  if (data.visualDiff) {
    const evidence = report.querySelector('.evidence-screens');
    evidence.classList.add('has-diff');
    const figure = document.createElement('figure');
    figure.innerHTML = `<img src="${data.visualDiff.url}" alt="Pixel difference overlay"><figcaption><span class="error-dot">o</span> Visual diff: ${data.visualDiff.changePercent}% changed</figcaption>`;
    evidence.append(figure);
  }
  const blockedPill = report.querySelector('.blocked-pill');
  const journeyStatus = report.querySelector('.fail-dot');
  if (data.status === 'ready') {
    blockedPill.textContent = 'EVIDENCE READY';
    blockedPill.style.background = '#e9faf3';
    blockedPill.style.borderColor = '#c4ebd9';
    blockedPill.style.color = '#18734f';
    journeyStatus.textContent = 'Passed';
    journeyStatus.style.color = '#1e9368';
    report.querySelector('.prompt-panel h3').textContent = 'Repair verified. Evidence is ready to merge.';
  } else if (data.status === 'review') {
    blockedPill.textContent = 'NEEDS REVIEW';
    blockedPill.style.background = '#fff8e7';
    blockedPill.style.borderColor = '#f3dc9c';
    blockedPill.style.color = '#9a6815';
    journeyStatus.textContent = 'Inconsistent';
    journeyStatus.style.color = '#a87019';
    report.querySelector('.prompt-panel h3').textContent = 'A retry was inconsistent. Review the trace before merging.';
  }

  const checks = report.querySelector('.checks');
  data.checks.forEach(check => {
    const row = document.createElement('div');
    row.className = `check ${check.status === 'passed' ? 'pass' : 'fail'}`;
    row.innerHTML = `<span class="check-icon">o</span><div><strong>${escapeHtml(check.name)}</strong><small>${escapeHtml(check.detail)}</small></div>`;
    checks.append(row);
  });
  const files = report.querySelector('.files');
  data.changedFiles.forEach(file => {
    const row = document.createElement('li');
    const meta = file.detail || `+${file.additions} -${file.deletions}`;
    row.innerHTML = `<span>${escapeHtml(file.name)}</span><span>${escapeHtml(meta)}</span>`;
    files.append(row);
  });
  addImpactPanel(data.impact);
  addTeamPanels(data);
  addJourneyMatrix(data);
  const violations = report.querySelector('.violations');
  if (!data.violations.length) violations.innerHTML = '<p class="subtitle">No automated violations found.</p>';
  data.violations.slice(0, 3).forEach(item => {
    const row = document.createElement('div');
    row.className = 'violation';
    row.innerHTML = `<strong>${escapeHtml(item.help)}</strong><p>${escapeHtml(item.impact)} impact - ${item.nodes} affected element${item.nodes === 1 ? '' : 's'}</p>`;
    violations.append(row);
  });
  const prompt = report.querySelector('.codex-prompt');
  prompt.textContent = data.codexPrompt;
  report.querySelector('.copy-button').addEventListener('click', async event => {
    try { await navigator.clipboard.writeText(data.codexPrompt); } catch { return; }
    event.currentTarget.textContent = 'Copied';
    setTimeout(() => { event.currentTarget.textContent = 'Copy repair prompt'; }, 1600);
  });
  addRepairActions(data);
  loading.classList.add('hidden');
  report.classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function addRepairActions(data) {
  const panel = report.querySelector('.prompt-panel');
  const note = document.createElement('p');
  note.className = 'repair-note';
  note.textContent = data.repair.rerunInstruction;
  const actions = document.createElement('div');
  actions.className = 'repair-actions';
  const rerunButton = document.createElement('button');
  rerunButton.className = 'secondary';
  rerunButton.textContent = 'Rerun evidence';
  rerunButton.addEventListener('click', () => runAudit(data.isSampleDemo ? 'sample' : data.isDemo ? 'demo' : null));
  actions.append(rerunButton);

  const markdownButton = document.createElement('button');
  markdownButton.className = 'secondary';
  markdownButton.textContent = 'Export Markdown';
  markdownButton.addEventListener('click', () => { window.location.assign(data.exports.markdown); });
  actions.append(markdownButton);

  const jsonButton = document.createElement('button');
  jsonButton.className = 'secondary';
  jsonButton.textContent = 'Export JSON';
  jsonButton.addEventListener('click', () => { window.location.assign(data.exports.json); });
  actions.append(jsonButton);

  const traceButton = document.createElement('button');
  traceButton.className = 'secondary';
  traceButton.textContent = 'Download trace';
  traceButton.addEventListener('click', () => { window.location.assign(data.artifacts.candidateTrace); });
  actions.append(traceButton);

  const prButton = document.createElement('button');
  prButton.className = 'secondary';
  prButton.textContent = 'Copy PR comment';
  prButton.addEventListener('click', async () => {
    try {
      const response = await fetch(data.exports.prComment);
      await navigator.clipboard.writeText(await response.text());
      prButton.textContent = 'PR comment copied';
      setTimeout(() => { prButton.textContent = 'Copy PR comment'; }, 1600);
    } catch {
      prButton.textContent = 'Copy unavailable';
    }
  });
  actions.append(prButton);

  if (data.baselineApproval.canApprove) {
    const baselineButton = document.createElement('button');
    baselineButton.className = 'secondary';
    baselineButton.textContent = 'Approve visual baseline';
    baselineButton.addEventListener('click', async () => {
      baselineButton.disabled = true;
      baselineButton.textContent = 'Approving...';
      try {
        const response = await fetch(`/api/audits/${data.id}/approve-baseline`, { method: 'POST' });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not approve the baseline.');
        baselineButton.textContent = 'Baseline approved';
        const note = panel.querySelector('.baseline-note');
        if (note) note.textContent = result.baselineApproval.note;
      } catch (error) {
        baselineButton.disabled = false;
        baselineButton.textContent = error.message;
      }
    });
    actions.append(baselineButton);
  }

  if (data.repair.canApplyDemo) {
    const applyButton = document.createElement('button');
    applyButton.className = 'primary';
    applyButton.textContent = 'Apply demo repair';
    applyButton.addEventListener('click', async () => {
      applyButton.disabled = true;
      applyButton.textContent = 'Applying repair...';
      const response = await fetch('/api/demo-repair', { method: 'POST' });
      if (!response.ok) {
        applyButton.textContent = 'Repair failed';
        return;
      }
      runAudit('demo');
    });
    actions.append(applyButton);
  }

  if (data.repair.canApplySample) {
    const applyButton = document.createElement('button');
    applyButton.className = 'primary';
    applyButton.textContent = 'Apply worktree repair';
    applyButton.addEventListener('click', async () => {
      applyButton.disabled = true;
      applyButton.textContent = 'Applying repair...';
      const response = await fetch('/api/sample-repair', { method: 'POST' });
      if (!response.ok) {
        applyButton.textContent = 'Repair failed';
        return;
      }
      runAudit('sample');
    });
    actions.append(applyButton);
  }
  panel.append(note, actions);
}

function addImpactPanel(impact) {
  const panel = document.createElement('article');
  panel.className = 'panel impact-panel';
  const files = impact.matchedFiles.length
    ? impact.matchedFiles.map(file => `<li>${escapeHtml(file)}</li>`).join('')
    : '<li>No matched files</li>';
  const available = impact.availableJourneys.length
    ? impact.availableJourneys.map(name => `<span>${escapeHtml(name)}</span>`).join('')
    : '<span>Configured journey</span>';
  const gaps = impact.coverage?.uncoveredFiles || [];
  const coverage = gaps.length
    ? `<div class="coverage-gap"><strong>${gaps.length} change${gaps.length === 1 ? '' : 's'} without evidence coverage</strong><ul>${gaps.map(file => `<li>${escapeHtml(file)}</li>`).join('')}</ul></div>`
    : '<div class="coverage-good">All changed files map to at least one journey.</div>';
  panel.innerHTML = `<p class="overline">IMPACT-AWARE SELECTION</p><h3>${escapeHtml(impact.selectedJourney)}</h3><p class="impact-reason">${escapeHtml(impact.reason)}</p><div class="journey-tags">${available}</div><ul class="impact-files">${files}</ul>${coverage}`;
  const side = report.querySelector('.report-side');
  side.insertBefore(panel, side.children[1]);
}

function addTeamPanels(data) {
  const side = report.querySelector('.report-side');
  const verdict = document.createElement('article');
  verdict.className = `panel verdict-panel ${data.prVerdict.tone}`;
  verdict.innerHTML = `<p class="overline">PULL REQUEST VERDICT</p><h3>${escapeHtml(data.prVerdict.label)}</h3><p>${escapeHtml(data.prVerdict.recommendation)}</p><small>${escapeHtml(data.prVerdict.detail)}</small>`;
  side.insertBefore(verdict, side.firstChild);

  const strategy = document.createElement('article');
  strategy.className = 'panel strategy-panel';
  strategy.innerHTML = `<p class="overline">RISK-BASED TEST BUDGET</p><h3>${escapeHtml(data.testPlan.label)} <span>${escapeHtml(data.testPlan.level)} risk</span></h3><p>${escapeHtml(data.testPlan.detail)}</p><ul>${data.testPlan.factors.map(factor => `<li>${escapeHtml(factor)}</li>`).join('')}</ul>`;
  side.append(strategy);

  const timeline = document.createElement('article');
  timeline.className = 'panel timeline-panel';
  timeline.innerHTML = `<p class="overline">DEBUGGING TIMELINE</p><h3>From code change to verdict</h3><ol>${data.timeline.map(item => `<li><strong>${escapeHtml(item.label)}</strong><span>${escapeHtml(item.detail)}</span></li>`).join('')}</ol>`;
  side.append(timeline);

  const privacy = document.createElement('article');
  privacy.className = 'panel privacy-panel';
  privacy.innerHTML = `<p class="overline">PRIVACY MODE</p><h3>${escapeHtml(data.privacy.mode)}</h3><p>${escapeHtml(data.privacy.repository)}</p><p>${escapeHtml(data.privacy.ai)}</p><small class="baseline-note">${escapeHtml(data.baselineApproval.note)}</small>`;
  side.append(privacy);
}

function addJourneyMatrix(data) {
  const panel = document.createElement('article');
  panel.className = 'panel matrix-panel';
  const retry = data.flakyResult
    ? `<div class="flaky-note ${escapeHtml(data.flakyResult.classification)}"><strong>${escapeHtml(data.flakyResult.classification === 'reproducible' ? 'Reproducible failure' : 'Possibly flaky')}</strong><span>${escapeHtml(data.flakyResult.retry)}</span></div>`
    : '<div class="matrix-good">No retry was needed; the primary journey was deterministic.</div>';
  panel.innerHTML = `<p class="overline">AFFECTED JOURNEYS</p><h3>${data.journeyMatrix.length} selected by this change</h3><div class="matrix-list">${data.journeyMatrix.map(journey => `<div class="matrix-row ${escapeHtml(journey.status)}"><span>${escapeHtml(journey.status === 'passed' ? '✓' : journey.status === 'review' ? '!' : '×')}</span><div><strong>${escapeHtml(journey.name)}${journey.selected ? ' <em>primary</em>' : ''}</strong><small>${escapeHtml(journey.path)} — ${escapeHtml(journey.detail)}</small></div></div>`).join('')}</div>${retry}`;
  report.querySelector('.report-main').insertBefore(panel, report.querySelector('.prompt-panel'));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character]));
}
