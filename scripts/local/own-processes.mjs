import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
/** Clocks and slow starts: a process this much later than its record still counts as recorded. */
const SLACK_MS = 60_000;

/** When each of these processes started; one that no longer runs is left out. */
async function startTimes(pids) {
  const list = pids.join(",");
  const [command, args] = process.platform === "win32"
    ? ["powershell", ["-NoProfile", "-NonInteractive", "-Command",
        `Get-Process -Id ${list} -ErrorAction SilentlyContinue | Where-Object StartTime | ForEach-Object { "$($_.Id) $($_.StartTime.ToUniversalTime().ToString('o'))" }; exit 0`]]
    : ["ps", ["-o", "pid=,lstart=", "-p", list]];
  const { stdout } = await run(command, args, { windowsHide: true, timeout: 20_000, env: { ...process.env, LC_ALL: "C" } })
    .catch((error) => ({ stdout: error.stdout ?? "" }));
  return new Map(stdout.split(/\r?\n/).flatMap((line) => {
    const [, pid, at] = line.trim().match(/^(\d+)\s+(.+)$/) ?? [];
    return pid ? [[Number(pid), Date.parse(at)]] : [];
  }));
}

/**
 * The record of a running stack, without the processes that ended. After a
 * restart of the computer their numbers belong to other programs, which would
 * be taken for the stack and, on stop, ended in its place.
 */
export async function ownRuntimeState(state) {
  const recordedAt = Date.parse(state?.startedAt ?? "");
  if (!Number.isFinite(recordedAt)) return state;
  const numbers = [state.launcherPid, ...Object.values(state.pids ?? {})].map(Number).filter((pid) => Number.isInteger(pid) && pid > 0);
  if (!numbers.length) return state;
  const started = await startTimes(numbers);
  const own = (pid) => started.get(Number(pid)) <= recordedAt + SLACK_MS;
  return {
    ...state,
    launcherPid: own(state.launcherPid) ? state.launcherPid : undefined,
    pids: Object.fromEntries(Object.entries(state.pids ?? {}).filter(([, pid]) => own(pid))),
  };
}
