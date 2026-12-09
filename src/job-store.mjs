// Filesystem model of a job. The server builds every internal path itself;
// user-supplied file names are labels only and never become path components.
//
// DATA_DIR/
//   filelab.sqlite            persistent job state
//   tmp/upload-<uuid>/        multer staging (removed after accept/reject)
//   jobs/<jobId>/
//     meta.json               roles, original labels, sizes (internal only)
//     input/0001.bin ...      uploaded bytes under server-generated names
//     results/                final artifacts (published only when succeeded)
//     results.json            internal manifest written by the runner
//     error.json              internal error {code,message} on failure
import { mkdirSync, renameSync, rmSync, statSync, existsSync, readFileSync, writeFileSync, copyFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Fixed role order for topic 48 (matches kit/cases/48/case.json).
export const ROLES = ['users.csv', 'orders.csv'];
export const RESULT_NAMES = ['users-anon.csv', 'orders-anon.csv', 'report.json'];
export const JOB_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
export const RESULT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function jobDir(dataDir, jobId) {
  if (!JOB_ID_RE.test(jobId)) throw new Error('invalid job id');
  return path.join(dataDir, 'jobs', jobId);
}

export function createJobDir(dataDir, jobId) {
  const dir = jobDir(dataDir, jobId);
  mkdirSync(path.join(dir, 'input'), { recursive: true });
  mkdirSync(path.join(dir, 'results'), { recursive: true });
  return dir;
}

// Move staged uploads into the job directory under server-generated names.
export function storeInputs(dir, files) {
  const meta = { files: [] };
  files.forEach((file, i) => {
    const stored = `input/${String(i + 1).padStart(4, '0')}.bin`;
    const target = path.join(dir, stored);
    try {
      renameSync(file.path, target);
    } catch {
      // Cross-device fallback (staging and jobs are normally on one volume).
      copyFileSync(file.path, target);
      unlinkSync(file.path);
    }
    meta.files.push({
      role: ROLES[i] ?? `file-${i + 1}`,
      originalName: String(file.originalname ?? '').slice(0, 255), // label only
      stored,
      size: statSync(target).size,
    });
  });
  return meta;
}

export function writeMeta(dir, meta) {
  writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
}

export function removeDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}

// Read the runner manifest and verify every declared artifact really exists
// with the declared size before the job may be marked succeeded.
export function readVerifiedManifest(dir) {
  const manifestPath = path.join(dir, 'results.json');
  if (!existsSync(manifestPath)) return null;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (!Array.isArray(manifest.results)) return null;
  for (const r of manifest.results) {
    if (typeof r.name !== 'string' || !RESULT_NAME_RE.test(r.name)) return null;
    const p = path.join(dir, 'results', r.name);
    if (!existsSync(p)) return null;
    const size = statSync(p).size;
    if (size !== r.size) return null;
  }
  return manifest;
}

export function readRunnerError(dir) {
  const p = path.join(dir, 'error.json');
  if (!existsSync(p)) return null;
  try {
    const e = JSON.parse(readFileSync(p, 'utf8'));
    if (typeof e.code === 'string' && typeof e.message === 'string') {
      return { code: e.code.slice(0, 64), message: e.message.slice(0, 512) };
    }
  } catch { /* fall through */ }
  return null;
}

export function newUploadDir(dataDir) {
  const dir = path.join(dataDir, 'tmp', `upload-${randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}
