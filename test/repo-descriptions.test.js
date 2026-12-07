#!/usr/bin/env node
// Tests that a local repo's package.json description reaches the routing prompt (2026-12-07:
// "bulk select button for the task lists below mail input" was routed to EEB EDV because
// `agent-hub` was a bare name). HOME is a temp dir with a fake projects dir; VS Code is stubbed.
//
// Run: node test/repo-descriptions.test.js
const fs = require('fs'), path = require('path'), os = require('os'), Module = require('module');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cch-rd-'));
const projects = path.join(tmp, 'projects');
fs.mkdirSync(path.join(tmp, 'clients'), { recursive: true });
fs.mkdirSync(path.join(tmp, '.cache', 'claude-code-helper'), { recursive: true });
const repo = (name, pkg) => {
  fs.mkdirSync(path.join(projects, name), { recursive: true });
  if (pkg !== undefined) fs.writeFileSync(path.join(projects, name, 'package.json'), pkg);
};
repo('hubby', JSON.stringify({ description: 'Sidebar with the New Task box, mail button and queue lists such as Today' }));
repo('plain');
repo('emptydesc', JSON.stringify({ description: '  ' }));
repo('broken', '{not json');
repo('longdesc', JSON.stringify({ description: 'x'.repeat(300) }));
process.env.HOME = tmp;

const settings = { clientsDir: path.join(tmp, 'clients'), projectsDir: projects, scratchDir: path.join(tmp, 'tasks'), apiKeyFile: path.join(tmp, 'none'), asanaCommand: '', clefShadow: false };
const vscode = {
  QuickPickItemKind: { Separator: -1 },
  ProgressLocation: { Window: 10 },
  workspace: { getConfiguration: () => ({ get: (k, d) => (k in settings ? settings[k] : d) }) },
  window: {},
};
const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'vscode') return vscode;
  if (req === '/home/work/tools/jev/jev.js') return { ask: () => Promise.resolve(null), shadow: () => {} };
  return origLoad.apply(this, arguments);
};
const nt = require('../lib/newtask');

let failed = 0;
function check(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' — ' + JSON.stringify(detail)}`);
  if (!cond) failed++;
}

const targets = nt.listTargets();
const t = (n) => targets.find((x) => x.id === `repo:${n}`);
const prompt = nt.routingPrompt('bulk select button for the task lists', targets, null);
const lines = prompt.split('\n');

check('described repo target carries its description', t('hubby') && t('hubby').desc.startsWith('Sidebar with the New Task box'), t('hubby'));
check('described repo has its own prompt line', lines.includes('repo:hubby — Sidebar with the New Task box, mail button and queue lists such as Today'), lines.filter((l) => /hubby/.test(l)));
const namesLine = lines.find((l) => /(^|, )plain(,|$)/.test(l));
check('repo without description stays on the names line', !!namesLine && !/hubby/.test(namesLine), namesLine);
check('empty description counts as none', /emptydesc/.test(namesLine || '') && t('emptydesc').desc === 'local dev project — session runs in the repo', t('emptydesc'));
check('broken package.json counts as none', /broken/.test(namesLine || ''), namesLine);
check('long description is truncated', t('longdesc').about.length <= 120, t('longdesc').about.length);
check('routing rule for own tools is present', prompt.includes('EEB EDV is never the home for software we build'), null);

console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
