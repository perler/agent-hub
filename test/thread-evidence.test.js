#!/usr/bin/env node
// Tests the evidence-before-models steps of "which existing folder does this mail entry continue":
//  - findThreadFolder also reads .run-claude.sh and matches the [Ticket#<digits>] in the subject
//    (a reply in a renamed thread has a new Gmail thread id; folders the box makes hold no TASK.md);
//  - an entry with no content after Re/AW/Fwd, ticket tags and "email" never reaches the model;
//  - when the model does run, it is told the mail's sender and subject.
//
// Run: node test/thread-evidence.test.js
const fs = require('fs'), path = require('path'), os = require('os'), Module = require('module');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cch-evd-'));
const acme = path.join(tmp, 'clients', 'ACME');
for (const d of ['printer-setup', 'vpn-fault', 'old-copy']) fs.mkdirSync(path.join(acme, d), { recursive: true });
const runScript = (id, subject) => `#!/usr/bin/env bash\ncd "/x"\nclaude 'Handle this mail'\nFrom: Jo <jo@example.test>\nSubject: ${subject}\nhttps://mail.google.com/mail/u/0/#inbox/${id}\n`;
fs.writeFileSync(path.join(acme, 'printer-setup', '.run-claude.sh'), runScript('1a2b3c4d5e6f7a8b', 'WG: [Ticket#2030010100000001] new printer'));
fs.writeFileSync(path.join(acme, 'vpn-fault', '.run-claude.sh'), runScript('9999999999999999', 'VPN drops'));
fs.writeFileSync(path.join(acme, 'old-copy', '.run-claude.sh'), runScript('1a2b3c4d5e6f7a8b', 'older copy of the printer mail'));
fs.utimesSync(path.join(acme, 'old-copy'), new Date(2020, 1, 1), new Date(2020, 1, 1));

// A fake claude that records every prompt it is asked and answers "none".
const calls = path.join(tmp, 'calls.log');
const claude = path.join(tmp, 'claude');
fs.writeFileSync(claude, `#!/usr/bin/env bash\nprintf '%s\\n---\\n' "$2" >> '${calls}'\necho none\n`, { mode: 0o755 });
const settings = { claudeCommand: claude, clientsDir: path.join(tmp, 'clients'), scratchDir: path.join(tmp, 'tasks'), projectsDir: path.join(tmp, 'projects'), apiKeyFile: path.join(tmp, 'none') };
const vscode = { workspace: { getConfiguration: () => ({ get: (k, d) => (k in settings ? settings[k] : d) }) }, window: {}, QuickPickItemKind: {}, ProgressLocation: {} };
const orig = Module._load;
Module._load = function (req) { return req === 'vscode' ? vscode : orig.apply(this, arguments); };
const nt = require('../lib/newtask');
let failed = 0;
const check = (n, c, d) => { console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : ' — ' + JSON.stringify(d)}`); if (!c) failed++; };
const target = { id: 'client:ACME', name: 'ACME', dir: acme, create: true };
const targets = [target];

(async () => {
  // 1. ticket number in a .run-claude.sh whose thread id differs
  let r = nt.findThreadFolder({ subject: 'Re: [Ticket#2030010100000001] AW:', thread_link: 'https://mail.google.com/mail/u/0/#inbox/aaaaaaaaaaaaaaaa' }, targets);
  check('ticket number finds the folder of a different thread', r && r.dir === path.join(acme, 'printer-setup'), r);
  check('the folder\'s client is the target', r && r.target.id === 'client:ACME', r);
  // 2. thread id in a .run-claude.sh, newest wins
  r = nt.findThreadFolder({ subject: 'unrelated', thread_link: 'https://mail.google.com/mail/u/0/#all/1a2b3c4d5e6f7a8b' }, targets);
  check('thread id found in .run-claude.sh, newest folder wins', r && r.dir === path.join(acme, 'printer-setup'), r);
  check('another ticket number does not match', nt.findThreadFolder({ subject: '[Ticket#2030010100000002] x' }, targets) === null);
  check('no subject, no link: null', nt.findThreadFolder({}, targets) === null);

  // 3. content-free entry: no model call
  for (const q of ['Re: [Ticket#2030010100000009] AW:', 'email Re: [Ticket#2030010100000009] AW:', 'AW:', 'email Fwd: WG:']) {
    const out = await nt.findExistingFolder(q, { target, slug: 'fresh-slug' });
    check(`content-free "${q}" returns null`, out === null, out);
  }
  check('no model call was made for them', !fs.existsSync(calls));
  const bare = await nt.findExistingFolder('Re: AW:', { target, slug: 'fresh-slug', mail: { from: 'Jo <jo@example.test>', subject: 'Re: [Ticket#2030010100000009] AW:' } });
  check('content-free entry with content-free subject returns null, no call', bare === null && !fs.existsSync(calls), bare);

  // 4. model runs when there is content, and sees the mail's sender and subject
  await nt.findExistingFolder('Re: AW:', { target, slug: 'fresh-slug', mail: { from: 'Jo <jo@example.test>', subject: 'Re: scanner offline' } });
  const log = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '';
  check('model is asked when the mail subject has content', log.includes('---'), log);
  check('prompt carries sender and subject', log.includes('jo@example.test') && log.includes('subject: Re: scanner offline'), log);
  process.exit(failed ? 1 : 0);
})();
