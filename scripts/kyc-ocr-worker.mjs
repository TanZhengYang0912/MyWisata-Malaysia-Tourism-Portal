#!/usr/bin/env node
/**
 * Standalone KYC OCR Worker (Supabase Queue Consumer).
 *
 * Deploy separately from the Hostinger Next.js web app (e.g. Railway, Render,
 * Fly.io, or a VPS). Downloads raw original images via `.download()` so
 * Supabase Storage Image Transformations usage remains 0.
 *
 * Required env:
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 * Optional env:
 *   KYC_STORAGE_BUCKET (default: 'kyc-documents')
 *   KYC_OCR_WORKER_POLL_MS (default: 2000)
 *   KYC_OCR_WORKER_LEASE_SECONDS (default: 60)
 */
import { createClient } from '@supabase/supabase-js';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const bucket = process.env.KYC_STORAGE_BUCKET || 'kyc-documents';
const pollMs = Math.max(500, Number(process.env.KYC_OCR_WORKER_POLL_MS) || 2000);
const leaseSeconds = Math.max(10, Math.min(300, Number(process.env.KYC_OCR_WORKER_LEASE_SECONDS) || 60));

if (!supabaseUrl || !serviceKey) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

let stopping = false;
process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });

async function downloadRawBytes(storagePath) {
  const { data, error } = await supabase.storage.from(bucket).download(storagePath);
  if (error || !data) throw new Error(`download_failed:${storagePath}`);
  return Buffer.from(await data.arrayBuffer());
}

async function runOcr(job) {
  const frontBytes = await downloadRawBytes(job.front_path);
  const backBytes = job.back_path ? await downloadRawBytes(job.back_path) : null;

  // Reuse the shared Node OCR runtime so output matches the main portal.
  const runtimePath = path.join(process.cwd(), 'lib/kyc/runtime/tesseract-process.cjs');
  const { fork } = await import('node:child_process');
  return await new Promise((resolve, reject) => {
    const child = fork(runtimePath, [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('timeout'));
    }, 20000);

    child.once('message', (msg) => {
      if (msg && msg.kind === 'phase') return;
      clearTimeout(timer);
      child.kill('SIGKILL');
      resolve(msg);
    });
    child.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.send({
      documentType: job.document_type,
      front: { mimeType: 'image/jpeg', bytes: frontBytes },
      ...(backBytes ? { back: { mimeType: 'image/jpeg', bytes: backBytes } } : {}),
    });
  });
}

async function processOne() {
  const { data, error } = await supabase.rpc('claim_next_kyc_ocr_job', {
    p_lease_seconds: leaseSeconds,
  });
  if (error) {
    console.warn('kyc_ocr_worker_claim_failed', { message: error.message });
    return false;
  }
  const job = Array.isArray(data) ? data[0] : data;
  if (!job) return false;

  try {
    const outcome = await runOcr(job);
    if (outcome && outcome.ok === true && outcome.fields) {
      await supabase
        .from('kyc_ocr_jobs')
        .update({
          status: 'completed',
          result_status: outcome.fields.unreadable ? 'unreadable' : 'ok',
          result_holder_name: outcome.fields.holderName ?? null,
          result_document_number: outcome.fields.documentNumber ?? null,
          result_expiry_date: outcome.fields.expiryDate ?? null,
          result_confidence: outcome.fields.confidence ?? null,
          result_provider_model: outcome.metrics?.manifest?.engine ?? 'tesseract-js-7.0.0-v1',
          failure_code: null,
          locked_until: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', job.id);
    } else {
      throw new Error(outcome?.failureCode || 'ocr_failed');
    }
  } catch (err) {
    const code = err instanceof Error ? err.message : 'ocr_failed';
    const terminal = job.attempts >= job.max_attempts;
    await supabase
      .from('kyc_ocr_jobs')
      .update({
        status: terminal ? 'failed' : 'pending',
        failure_code: code.slice(0, 64),
        locked_until: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', job.id);
  }
  return true;
}

async function main() {
  console.log('kyc_ocr_worker_started', { bucket, pollMs, leaseSeconds });
  while (!stopping) {
    const worked = await processOne();
    if (!worked) {
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }
  console.log('kyc_ocr_worker_stopped');
}

main().catch((err) => {
  console.error('kyc_ocr_worker_fatal', err);
  process.exit(1);
});
