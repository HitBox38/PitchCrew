import { spawn, type ChildProcess } from 'node:child_process';

export const terminateCli = (child: ChildProcess) => {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32' && child.pid)
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    }).on('error', () => {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    });
  else {
    child.kill('SIGTERM');
    const force = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }, 1000);
    force.unref();
    child.once('close', () => clearTimeout(force));
  }
};

/** A descendant can keep inherited pipes open even after the runtime process exits. */
export const watchRuntimeClose = (
  child: ChildProcess,
  closed: (code: number | null, signal: NodeJS.Signals | null) => void,
) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopping = false;
  let done = false;
  const clear = () => {
    done = true;
    clearTimeout(timer);
    child.off('exit', waitForClose);
    child.off('close', finish);
  };
  const finish = (code: number | null, signal: NodeJS.Signals | null) => {
    if (done) return;
    clear();
    closed(code, signal);
  };
  const waitForClose = () => {
    timer ??= setTimeout(() => {
      child.stdin?.destroy();
      child.stdout?.destroy();
      child.stderr?.destroy();
      finish(child.exitCode, child.signalCode);
    }, 2000);
  };
  child.once('exit', waitForClose);
  child.once('close', finish);
  return {
    clear,
    stop: () => {
      if (stopping || done) return;
      stopping = true;
      waitForClose();
      terminateCli(child);
    },
  };
};
