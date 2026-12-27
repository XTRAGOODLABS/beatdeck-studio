// Runs the stem splitter in its own process, so Beatdeck keeps playing while it works.
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const NAMES = ['drums', 'bass', 'vocals', 'other'];
module.exports = function createStems({ home, script }) {
  const python = path.join(home, 'venv', 'bin', 'python');
  let job = null;
  const check = () => ({ ready: fs.existsSync(path.join(home, 'ready')) && fs.existsSync(python) && fs.existsSync(script) });
  function cancel() { if (job) { job.cancelled = true; try { job.child?.kill('SIGKILL'); } catch {} } }
  async function split(wav, progress) {
    if (job) { cancel(); await job.done; }
    if (!check().ready) return { ok: false, reason: 'missing' };
    const me = job = { cancelled: false, child: null };
    let finish; me.done = new Promise(r => { finish = r; });
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'beatdeck-stems-'));
    try {
      await fs.promises.writeFile(path.join(dir, 'in.wav'), Buffer.from(wav));
      if (me.cancelled) return { ok: false, reason: 'cancelled' };
      const said = { error: '', done: false, scale: 1, tail: '' };
      await new Promise(res => {
        const child = me.child = spawn(python, ['-I', script, path.join(dir, 'in.wav'), dir], { cwd: dir, env: { ...process.env, TORCH_HOME: path.join(home, 'models') } });
        let rest = '';
        child.stdout.on('data', b => {
          rest += b; const lines = rest.split('\n'); rest = lines.pop();
          for (const l of lines) {
            if (l.startsWith('P ')) progress({ part: Number(l.slice(2)) || 0 });
            else if (l.startsWith('STATUS ')) progress({ status: l.slice(7) });
            else if (l.startsWith('SCALE ')) said.scale = Number(l.slice(6)) || 1;
            else if (l.startsWith('ERROR ')) said.error = l.slice(6);
            else if (l === 'DONE') said.done = true;
          }
        });
        child.stderr.on('data', b => { said.tail = (said.tail + b).slice(-600); });
        child.on('error', e => { said.error = e.message; res(); });
        child.on('close', () => res());
      });
      if (me.cancelled) return { ok: false, reason: 'cancelled' };
      if (!said.done) return { ok: false, reason: 'failed', message: said.error || said.tail.trim().split('\n').pop() || 'the splitter stopped' };
      const files = {};
      for (const n of NAMES) files[n] = new Uint8Array(await fs.promises.readFile(path.join(dir, n + '.wav')));
      return { ok: true, files, scale: said.scale };
    } catch (e) { return { ok: false, reason: 'failed', message: e.message }; }
    finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); if (job === me) job = null; finish(); }
  }
  return { check, split, cancel };
};
