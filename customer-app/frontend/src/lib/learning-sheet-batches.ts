import type { JobSheets } from './admin-api';

export const jobSheetFileLimit = 2 * 1024 * 1024;
const requestLimit = 240 * 1024;

export function jobSheetBatches(document: JobSheets, turnLimit = Infinity): JobSheets[] {
  const encoder = new TextEncoder();
  const envelope = encoder.encode(JSON.stringify({ version: document.version, jobs: [] })).length;
  const batches: JobSheets[] = [];
  let batch: JobSheets = { version: document.version, jobs: [] };
  let bytes = envelope;
  let turns = 0;
  for (const [index, job] of document.jobs.entries()) {
    const jobBytes = encoder.encode(JSON.stringify(job)).length + 1;
    const cost = 1 + (job.followUps?.length ?? 0);
    if (envelope + jobBytes > requestLimit) throw new Error('Job sheet ' + (index + 1) + ' is too large to send.');
    if (batch.jobs.length && (bytes + jobBytes > requestLimit || turns + cost > turnLimit)) {
      batches.push(batch);
      batch = { version: document.version, jobs: [] };
      bytes = envelope;
      turns = 0;
    }
    batch.jobs.push(job);
    bytes += jobBytes;
    turns += cost;
  }
  if (batch.jobs.length) batches.push(batch);
  return batches;
}
