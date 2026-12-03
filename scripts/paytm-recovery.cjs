'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cp = require('node:child_process');

function createScanScheduler() {
  const day = 86400000;
  const jobs = new Map();
  let liveNext = true;
  let turn = 0;
  function next(now = Date.now()) {
    const today = Math.floor((now + 19800000) / day) * day - 19800000;
    for (const start of jobs.keys()) if (start < today - 7 * day) jobs.delete(start);
    for (let i = 0; i <= 7; i++) {
      const key = today - i * day;
      if (!jobs.has(key)) jobs.set(key, { start: new Date(key), end: new Date(key + day - 1000), page: 1, seenPages: new Set(), due: 0, turn: 0 });
    }
    const live = () => ({start: new Date(today), end: new Date(today + day - 1000), page: 1, seenPages: new Set(), live: true});
    if (liveNext) { liveNext = false; return live(); }
    liveNext = true;
    const ready = [...jobs.values()].filter(job => job.due <= now).sort((a,b) => a.turn - b.turn || b.start - a.start);
    if (!ready.length) return live();
    ready[0].turn = ++turn;
    return ready[0];
  }
  function finish(scan, orders, now = Date.now()) {
    if (scan.live) return;
    if (orders.length === 20) {
      scan.seenPages.add(paytmPageKey(orders));
      scan.page++;
      return;
    }
    scan.page = 1;
    scan.seenPages.clear();
    scan.due = now + (scan.end.getTime() > now ? 60000 : 3600000);
  }
  function defer(scan, now = Date.now()) {
    if (!scan.live) scan.due = now + 60000;
  }
  return {next, finish, defer};
}

function patch(original) {
  let s = original.replace(/\r\n/g, '\n');
  function replaceOnce(from, to) {
    if (s.split(from).length !== 2) throw Error('Unexpected listener version. Installation stopped before editing.');
    s = s.replace(from, () => to);
  }
  const start = s.indexOf('function getPaytmScan() {');
  const end = s.indexOf('function paytmPageKey(', start);
  if (start < 0 || end < 0) throw Error('Unsupported listener version.');
  replaceOnce(s.slice(start,end), createScanScheduler.toString() + '\nconst scanScheduler = createScanScheduler();\n\n');
  replaceOnce('let paytmScan = null;\nlet paytmLivePageNext = false;', '');
  replaceOnce('const scan = getPaytmScan();','const scan = scanScheduler.next();');
  replaceOnce("error: 'Paytm response did not include an order list'", "error: 'Paytm response did not include an order list', missingList: true");
  replaceOnce("if (result.status === 'ERROR') {\n      log(", `if (result.missingList) {
      scanScheduler.defer(scan);
      log('Paytm order list missing on ' + formatPaytmDate(scan.start).slice(0,10) + ' page ' + scan.page + '; retaining page for retry.', 'WARNING');
      return false;
    }
    if (result.status === 'ERROR') {
      log(`);
  replaceOnce('paytmScan = null;', 'scan.page = 1;\n      scan.seenPages.clear();\n      scanScheduler.defer(scan);');
  if (s.split('finishPaytmPage(scan, rawOrders);').length !== 3) throw Error('Unexpected save flow.');
  s = s.replaceAll('finishPaytmPage(scan, rawOrders);','scanScheduler.finish(scan, rawOrders);');
  new vm.Script(s);
  return s;
}
function pm2(args) {
  // Only fixed PM2 commands and numeric process IDs are passed to cmd.
  return cp.execFileSync('cmd.exe',['/d','/c','pm2',...args],{encoding:'utf8',maxBuffer:8*1024*1024});
}
function install() {
  const list = JSON.parse(pm2(['jlist']));
  const matches = list.filter(p => p.name === 'listener-1' && path.basename(p.pm2_env.pm_exec_path) === 'paytm-cdp-api.js');
  if (matches.length !== 1) throw Error('Expected one listener-1 running paytm-cdp-api.js under this Windows account.');
  const proc = matches[0];
  if (!Number.isInteger(proc.pm_id)) throw Error('Invalid PM2 process ID.');
  const file = proc.pm2_env.pm_exec_path;
  const original = fs.readFileSync(file,'utf8');
  if (original.includes('const scanScheduler = createScanScheduler();')) {console.log('Recovery update already installed.');return;}
  const updated = patch(original);
  const backup = file + '.before-recovery-' + Date.now() + '.bak';
  const temp = file + '.recovery-' + process.pid + '.tmp';
  fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(temp,updated,{flag:'wx'});
  fs.renameSync(temp,file);
  try {pm2(['restart',String(proc.pm_id)]);}
  catch (error) {fs.copyFileSync(backup,file);pm2(['restart',String(proc.pm_id)]);throw error;}
  console.log('Updated listener and restarted PM2. Backup: ' + backup);
}
module.exports = {patch,createScanScheduler};
if (require.main === module) {try {install();} catch(error) {console.error(error.message.split('\n')[0]); process.exitCode=1;}}
