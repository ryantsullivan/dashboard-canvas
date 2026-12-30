// An engine for each test, on a project folder of its own.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, test } from '@playwright/test';
import { Engine } from '../../vendor/canvas-design/plugin/engine-client.mjs';

export const repo = join(import.meta.dirname, '../..');
export const binary =
  process.env.DASHBOARD_CANVAS_ENGINE ?? join(repo, 'target/debug/dashboard-canvas-engine');
const web = process.env.DASHBOARD_CANVAS_WEB ?? join(repo, 'canvas/dist');

export let engine: Engine;
/** What a program of a test runs with. Its notes stay in the test's folder too. */
export const settings = (root = engine.root) => ({
  ...process.env,
  HOME: root,
  XDG_STATE_HOME: join(root, '.state'),
  // The browser with which the AI looks at a page.
  CANVAS_CHROMIUM: process.env.PW_CHROMIUM_PATH ?? chromium.executablePath(),
});
let again: ReturnType<typeof spawn> | undefined;

/** Every test of the file that calls this has `engine`. */
export function eachWithAnEngine() {
  test.beforeEach(async () => {
    const root = mkdtempSync(join(tmpdir(), 'dashboard-live-'));
    engine = new Engine(binary, root, { web, env: settings(root) });
    await engine.start();
  });
  test.afterEach(async () => {
    if (again) await new Promise((ended) => (again!.once('close', ended), again!.kill()));
    again = undefined;
    await engine.stop();
    rmSync(engine.root, { recursive: true, force: true });
  });
}

/** Starts the engine once more where it was, as when Claude opens the dashboard again. */
export const startAgain = (canvas: string) => {
  const own = { ROOT: engine.root, WEB: web, PORT: new URL(canvas).port };
  const env = Object.entries(own).map(([name, is]) => [`DASHBOARD_CANVAS_${name}`, is]);
  again = spawn(binary, [], {
    cwd: engine.root,
    env: { ...settings(), ...Object.fromEntries(env) },
    stdio: ['pipe', 'ignore', 'ignore'],
  });
};
