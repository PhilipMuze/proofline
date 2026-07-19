#!/usr/bin/env node
import fs from 'node:fs/promises';

const evidencePath = process.argv[2];
if (!evidencePath) {
  console.error('Usage: node scripts/github-annotations.mjs <proofline-evidence.json>');
  process.exit(1);
}

const report = JSON.parse(await fs.readFile(evidencePath, 'utf8'));
const changedFile = report.changedFiles.find(file => !/^Baseline app|^Candidate app|^Journey$/.test(file.name))?.name;
const annotation = (level, message) => {
  const location = changedFile ? ` file=${changedFile}` : '';
  console.log(`::${level}${location}::Proofline ${report.prVerdict.label}: ${message}`);
};

if (report.status === 'blocked') {
  const failures = report.checks.filter(check => check.status === 'failed').map(check => check.name).join(', ');
  annotation('error', `Evidence blocked the merge (${failures || 'failed browser evidence'}). Review the Proofline artifact and trace.`);
} else if (report.status === 'review') {
  annotation('warning', 'A browser retry was inconsistent. Review the trace and rerun before merging.');
} else if (report.impact.coverage?.uncoveredFiles?.length) {
  annotation('warning', `${report.impact.coverage.uncoveredFiles.length} changed file(s) do not map to a configured journey.`);
} else {
  annotation('notice', `Evidence passed at ${report.score}/100 across ${report.journeyMatrix.length} affected journey(s).`);
}
