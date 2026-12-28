import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startJob, getJob, jobLogs, stopJob, listJobs } from '../src/index.js';

describe('jobs', () => {
function allowProjectBash(root: string): void {
  const dir = path.join(root, '.virca');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'permissions.json'), JSON.stringify({ rules: [{ effect: 'allow', tool: 'bash' }] }));
}

  it('starts, runs, exits with real code, and captures logs', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-job-'));
    allowProjectBash(root);
    const job: any = startJob(root, 'node -e "console.log(\'hi\'); process.exit(0)"');
    await new Promise((r) => setTimeout(r, 500));
    const status: any = getJob(root, job.id);
    assert.equal(status.status, 'exited');
    assert.equal(status.exitCode, 0);
    const logs: any = jobLogs(root, job.id, 10);
    assert.ok(logs.lines.join('').includes('hi'));
  });

  it('stops a long job', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-job-'));
    allowProjectBash(root);
    const job: any = startJob(root, 'node -e "setTimeout(function(){},10000)"');
    await new Promise((r) => setTimeout(r, 200));
    const stopped: any = stopJob(root, job.id);
    assert.equal(stopped.status, 'killed');
  });

  it('persists across reopen', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-job-'));
    allowProjectBash(root);
    const job: any = startJob(root, 'node -e "process.exit(0)"');
    await new Promise((r) => setTimeout(r, 500));
    const jobs: any = listJobs(root);
    assert.ok(jobs.some((j: any) => j.id === job.id));
  });
});
