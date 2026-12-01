#!/usr/bin/env node
// Tests findMail's failure trail (2026-12-01: a missed lookup left no trace and the entry was
// routed on the subject words alone). Every failed attempt is one line in
// ~/logs/newtask-mail-lookup.jsonl; an error or timeout is retried once, a clean empty
// result is not. HOME is a temp dir; the lookup command is a fake script that counts its calls.
//
// Run: node test/mail-lookup-log.test.js
const fs = require('fs'), path = require('path'), os = require('os'), Module = require('module');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cch-mll-'));
process.env.HOME = tmp;
const fake = path.join(tmp, 'lookup.sh');
const counter = path.join(tmp, 'calls');
const settings = { mailLookupCommand: fake };
const vscode = { workspace: { getConfiguration: () => ({ get: (k, d) => (k in settings ? settings[k] : d) }) } };
const origLoad = Module._load;
Module._load = function (req) { if (req === 'vscode') return vscode; return origLoad.apply(this, arguments); };
const nt = require('../lib/newtask');

let failed = 0;
const check = (n, c, d) => { console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : ' — ' + JSON.stringify(d)}`); if (!c) failed++; };
const calls = () => { try { return fs.readFileSync(counter, 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } };
const readLog = () => { try { return fs.readFileSync(nt.mailLookupLogPath(), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const script = (body) => { fs.rmSync(counter, { force: true }); fs.rmSync(path.dirname(nt.mailLookupLogPath()), { recursive: true, force: true }); fs.writeFileSync(fake, `#!/bin/sh\necho x >> '${counter}'\n${body}\n`, { mode: 0o755 }); };
const fast = { timeoutMs: 300, retryTimeoutMs: 300 };

(async () => {
  // 1. Timeout on the first call, mail on the second: retried, one timeout line, mail returned.
  script(`if [ "$(wc -l < '${counter}')" -le 1 ]; then exec sleep 5; fi\necho '{"subject":"Server: was noch zu tun ist","client":"CSO"}'`);
  let m = await nt.findMail('email Server: was noch zu tun ist', fast);
  let l = readLog();
  check('timeout is retried and the retry result used', calls() === 2 && m && m.client === 'CSO', { calls: calls(), m });
  check('timeout logged once with attempt 1', l.length === 1 && l[0].outcome === 'timeout' && l[0].attempt === 1
    && l[0].subject === 'Server: was noch zu tun ist' && typeof l[0].ms === 'number' && l[0].ts && 'stderr' in l[0], l);

  // 2. Timeout twice: two lines, null, exactly two runs.
  script('exec sleep 5');
  m = await nt.findMail('email Server: was noch zu tun ist', fast);
  l = readLog();
  check('two timeouts: null, two runs, two lines', m === null && calls() === 2 && l.length === 2 && l.every((x) => x.outcome === 'timeout'), { calls: calls(), l });

  // 3. Error exit: retried, stderr head logged.
  script('echo "imap login failed" >&2; exit 3');
  m = await nt.findMail('email Server: was noch zu tun ist', fast);
  l = readLog();
  check('error is retried and logged with stderr', m === null && calls() === 2 && l.length === 2 && l[0].outcome === 'error' && /imap login failed/.test(l[0].stderr), { calls: calls(), l });

  // 4. Clean empty result: logged, not retried.
  script('echo "{}"');
  m = await nt.findMail('email Server: was noch zu tun ist', fast);
  l = readLog();
  check('empty is logged without a retry', m === null && calls() === 1 && l.length === 1 && l[0].outcome === 'empty', { calls: calls(), l });

  // 5. Unparseable output: logged, not retried.
  script('echo "not json"');
  m = await nt.findMail('email Server: was noch zu tun ist', fast);
  l = readLog();
  check('unparseable output is logged without a retry', m === null && calls() === 1 && l.length === 1 && l[0].outcome === 'parse', { calls: calls(), l });

  // 6. Success leaves no line.
  script('echo \'{"subject":"Hello there","client":"CSO"}\'');
  m = await nt.findMail('email Hello there', fast);
  check('a found mail logs nothing', m && m.client === 'CSO' && readLog().length === 0, readLog());

  // 7. A pasted-subject miss is the normal case for a plain question: no retry, empty not logged.
  script('echo "{}"');
  m = await nt.findMail('lets do the weekly billing please', { ...fast, pasted: true });
  check('pasted empty: no retry, no line', m === null && calls() === 1 && readLog().length === 0, { calls: calls(), l: readLog() });

  // 8. An unwritable log never breaks the lookup.
  script('echo "{}"');
  fs.writeFileSync(path.join(tmp, 'logs'), 'a file where the directory should be');
  m = await nt.findMail('email Server: was noch zu tun ist', fast);
  check('unwritable log does not throw', m === null);

  process.exit(failed ? 1 : 0);
})();
