import { spawn } from "node:child_process";
import { once, EventEmitter } from "node:events";

export function launch(executable, args) {
  const child = spawn(executable, [...args, "--remote-debugging-pipe", "about:blank"],
    { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
  const events = new EventEmitter();
  const pending = new Map();
  let current = 0;
  let buffer = "";
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr = (stderr + chunk).slice(-12_000); });
  function abort(error) {
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(error);
    }
    pending.clear();
  }
  child.on("error", abort);
  child.stdio[3].on("error", abort);
  child.on("exit", (code, signal) => abort(new Error(`Browser exited (${code}, ${signal})\n${stderr}`)));
  child.stdio[4].setEncoding("utf8").on("data", chunk => {
    buffer += chunk;
    let boundary;
    while ((boundary = buffer.indexOf("\0")) >= 0) {
      const reply = JSON.parse(buffer.slice(0, boundary));
      buffer = buffer.slice(boundary + 1);
      if (reply.id === undefined) {
        events.emit(reply.method, reply.params, reply.sessionId);
        continue;
      }
      const request = pending.get(reply.id);
      if (!request) continue;
      pending.delete(reply.id);
      clearTimeout(request.timer);
      if (reply.error) request.reject(new Error(`${request.method}: ${reply.error.message}`));
      else request.resolve(reply.result);
    }
  });
  function send(method, params = {}, sessionId, timeoutMs = 30_000) {
    const id = ++current;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs} ms\n${stderr}`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer, method });
      child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
    });
  }
  return { send, events, pid: child.pid, async close() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    await send("Browser.close", {}, undefined, 3000).catch(() => child.kill("SIGTERM"));
    const kill = setTimeout(() => child.kill("SIGKILL"), 5000);
    try { await exited; } finally { clearTimeout(kill); }
  }};
}
