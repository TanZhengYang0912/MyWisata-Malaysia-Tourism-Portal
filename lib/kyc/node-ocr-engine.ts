import 'server-only';
import { fork } from 'node:child_process';
import { accessSync } from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { KycOcrInput } from './ocr';
import type { ExtractedKycFields } from './runtime/ocr-fields.cjs';

export type ModelManifest = { engine: string; version: string; coreVersion: string; models: { code: string; version: string; sha256: string }[] };
export type NodeOcrMetrics = { initializationMs: number; recognitionPasses?: number; childRssBytes: number; cpu: { user: number; system: number }; manifest: ModelManifest };
export type NodeOcrFailureStage = 'message_validation' | 'runtime_load' | 'image_decode' | 'model_manifest' | 'worker_initialize' |
  'worker_core_load' | 'worker_wasm_initialize' | 'worker_language_load' | 'worker_api_initialize' | 'worker_set_parameters' | 'worker_error_callback' |
  'recognition_front' | 'recognition_back' | 'passport_recovery' | 'unexpected_child_error' | 'child_bootstrap' | 'child_no_response' |
  'child_terminated' | 'child_ipc_disconnected';
export type NodeOcrFailureReason = 'module_not_found' | 'invalid_worker_path' | 'tesseract_rejected' | 'unknown' |
  'watchdog_timeout' | 'signal_termination';
export type NodeKycOcrOutcome = { ok: true; fields: ExtractedKycFields; metrics: NodeOcrMetrics } |
  { ok: false; failureCode: 'configuration' | 'service_unavailable' | 'timeout' | 'invalid_response' | 'evidence_invalid'; retryable: boolean; failureStage?: NodeOcrFailureStage; failureReason?: NodeOcrFailureReason };
let busy = false;
let workerThreadStuck = false;
const DEFAULT_MAX_WAIT_MS = 10000;
const waiters: Array<() => void> = [];

function resolveMaxWaiters(): number {
  const value = Number(process.env.KYC_NODE_OCR_MAX_QUEUE_WAITERS);
  return Number.isSafeInteger(value) && value >= 1 && value <= 10 ? value : 0;
}

function acquireSlot(): Promise<boolean> {
  if (!busy) {
    busy = true;
    return Promise.resolve(true);
  }
  const maxWaiters = resolveMaxWaiters();
  if (maxWaiters === 0 || waiters.length >= maxWaiters) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const wake = () => {
      if (settled) return;
      settled = true;
      clearTimeout(waitTimer);
      resolve(true);
    };
    const waitTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const idx = waiters.indexOf(wake);
      if (idx !== -1) waiters.splice(idx, 1);
      resolve(false);
    }, DEFAULT_MAX_WAIT_MS);
    waiters.push(wake);
  });
}

function releaseSlot() {
  const next = waiters.shift();
  if (next) {
    // Keep `busy = true` so the next queued waiter owns the slot directly.
    next();
    return;
  }
  busy = false;
}
const failureStages = new Set<NodeOcrFailureStage>(['message_validation', 'runtime_load', 'image_decode', 'model_manifest', 'worker_initialize',
  'worker_core_load', 'worker_wasm_initialize', 'worker_language_load', 'worker_api_initialize', 'worker_set_parameters', 'worker_error_callback',
  'recognition_front', 'recognition_back', 'passport_recovery', 'unexpected_child_error', 'child_bootstrap', 'child_no_response',
  'child_terminated', 'child_ipc_disconnected']);
const failureReasons = new Set<NodeOcrFailureReason>(['module_not_found', 'invalid_worker_path', 'tesseract_rejected', 'unknown',
  'watchdog_timeout', 'signal_termination']);
function parseChildPhase(value: unknown): NodeOcrFailureStage | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const message = value as Record<string, unknown>;
  if (Object.keys(message).length !== 2 || message.kind !== 'phase' || typeof message.stage !== 'string'
    || !failureStages.has(message.stage as NodeOcrFailureStage)) return undefined;
  return message.stage as NodeOcrFailureStage;
}
const failure = (failureCode: Extract<NodeKycOcrOutcome, { ok: false }>['failureCode'], retryable = false, failureStage?: NodeOcrFailureStage,
  failureReason?: NodeOcrFailureReason): NodeKycOcrOutcome => ({
  ok: false, failureCode, retryable, ...(failureStage ? { failureStage } : {}), ...(failureReason ? { failureReason } : {}),
});
const launchErrorCodes = new Set(['EACCES', 'EAGAIN', 'ENOENT', 'ENOMEM', 'EPERM', 'ERR_IPC_CHANNEL_CLOSED']);

export function parseNodeKycOcrOutcome(value: unknown): NodeKycOcrOutcome {
  try {
  if (!value || typeof value !== 'object' || Buffer.byteLength(JSON.stringify(value)) > 16384) return failure('invalid_response');
  const data = value as Record<string, unknown>;
  if (data.ok === false && ['configuration', 'service_unavailable', 'timeout', 'invalid_response', 'evidence_invalid'].includes(String(data.failureCode)) && typeof data.retryable === 'boolean') {
    if (data.failureStage !== undefined && (typeof data.failureStage !== 'string' || !failureStages.has(data.failureStage as NodeOcrFailureStage))) return failure('invalid_response');
    if (data.failureReason !== undefined && (typeof data.failureReason !== 'string' || !failureReasons.has(data.failureReason as NodeOcrFailureReason))) return failure('invalid_response');
    return failure(data.failureCode as Extract<NodeKycOcrOutcome, { ok: false }>['failureCode'], data.retryable,
      data.failureStage as NodeOcrFailureStage | undefined, data.failureReason as NodeOcrFailureReason | undefined);
  }
  if (data.ok !== true || !data.fields || typeof data.fields !== 'object') return failure('invalid_response');
  const fields = data.fields as Record<string, unknown>;
  const text = (key: string, max: number) => fields[key] === null || (typeof fields[key] === 'string' && (fields[key] as string).length <= max);
  const metrics = data.metrics as NodeOcrMetrics | undefined;
  if (!text('holderName', 160) || !text('documentNumber', 40) || !(fields.expiryDate === null || typeof fields.expiryDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fields.expiryDate)) || typeof fields.unreadable !== 'boolean' ||
    !(fields.confidence === null || (typeof fields.confidence === 'number' && Number.isFinite(fields.confidence) && fields.confidence >= 0 && fields.confidence <= 1)) ||
    !metrics || !Number.isFinite(metrics.initializationMs) || !Number.isFinite(metrics.childRssBytes) || !metrics.manifest || metrics.manifest.engine !== 'tesseract-js-7.0.0-v1') return failure('invalid_response');
  if (!metrics.cpu || ![metrics.cpu.user, metrics.cpu.system, metrics.initializationMs, metrics.childRssBytes].every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0) ||
    metrics.recognitionPasses !== undefined && (!Number.isSafeInteger(metrics.recognitionPasses) || metrics.recognitionPasses < 1 || metrics.recognitionPasses > 8) ||
    metrics.manifest.version !== '7.0.0' || metrics.manifest.coreVersion !== '7.0.0' || !Array.isArray(metrics.manifest.models) || metrics.manifest.models.length !== 3 ||
    metrics.manifest.models.some((model, index) => model.code !== ['eng', 'msa', 'chi_sim'][index] || model.version !== '1.0.0' || !/^[a-f0-9]{64}$/.test(model.sha256))) return failure('invalid_response');
  const safeMetrics: NodeOcrMetrics = { initializationMs: metrics.initializationMs, ...(metrics.recognitionPasses === undefined ? {} : { recognitionPasses: metrics.recognitionPasses }), childRssBytes: metrics.childRssBytes, cpu: { user: metrics.cpu.user, system: metrics.cpu.system },
    manifest: { engine: metrics.manifest.engine, version: metrics.manifest.version, coreVersion: metrics.manifest.coreVersion,
      models: metrics.manifest.models.map(({ code, version, sha256 }) => ({ code, version, sha256 })) } };
  const nullableCountry = (key: string) => fields[key] === null || fields[key] === undefined || typeof fields[key] === 'string' && /^[A-Z]{2}$/.test(fields[key] as string);
  const comparisonFields = ['document_number', 'holder_name', 'birth_date', 'expiry_date', 'nationality', 'issuer_country', 'sex'];
  const fieldList = (value: unknown) => value === undefined || Array.isArray(value) && value.length <= comparisonFields.length
    && value.every((field) => typeof field === 'string' && comparisonFields.includes(field));
  if (!nullableCountry('issuerCountry') || !nullableCountry('nationality')
    || fields.mrzStatus !== undefined && !['valid', 'invalid', 'unreadable', 'unsupported'].includes(String(fields.mrzStatus))
    || fields.mrzBirthDate !== undefined && (typeof fields.mrzBirthDate !== 'string' || !/^\d{6}$/.test(fields.mrzBirthDate))
    || fields.visualComparisonStatus !== undefined && !['consistent', 'conflict', 'incomplete'].includes(String(fields.visualComparisonStatus))
    || !fieldList(fields.visualMismatchFields) || !fieldList(fields.visualMissingFields)
    || fields.passportEvidenceVersion !== undefined && fields.passportEvidenceVersion !== 2) return failure('invalid_response');
  let visualFieldStatuses: ExtractedKycFields['visualFieldStatuses'];
  if (fields.visualFieldStatuses !== undefined) {
    if (!fields.visualFieldStatuses || typeof fields.visualFieldStatuses !== 'object' || Array.isArray(fields.visualFieldStatuses)) return failure('invalid_response');
    const statuses = fields.visualFieldStatuses as Record<string, unknown>;
    if (Object.keys(statuses).length !== comparisonFields.length || comparisonFields.some((field) => !['matched', 'missing', 'conflict'].includes(String(statuses[field])))) return failure('invalid_response');
    visualFieldStatuses = Object.fromEntries(comparisonFields.map((field) => [field, statuses[field]])) as ExtractedKycFields['visualFieldStatuses'];
  }
  if (fields.visualComparisonStatus === 'consistent' && (fields.passportEvidenceVersion !== 2 || !visualFieldStatuses ||
    Object.values(visualFieldStatuses).some((value) => value !== 'matched') || (fields.visualMismatchFields as string[] | undefined)?.length ||
    (fields.visualMissingFields as string[] | undefined)?.length)) return failure('invalid_response');
  return { ok: true, fields: { holderName: fields.holderName as string | null, documentNumber: fields.documentNumber as string | null,
    expiryDate: fields.expiryDate as string | null, confidence: fields.confidence as number | null, unreadable: fields.unreadable,
    issuerCountry: fields.issuerCountry as string | null | undefined, nationality: fields.nationality as string | null | undefined,
    mrzStatus: fields.mrzStatus as ExtractedKycFields['mrzStatus'],
    ...(typeof fields.mrzBirthDate === 'string' ? { mrzBirthDate: fields.mrzBirthDate } : {}),
    visualComparisonStatus: fields.visualComparisonStatus as ExtractedKycFields['visualComparisonStatus'],
    visualMismatchFields: fields.visualMismatchFields as string[] | undefined, visualMissingFields: fields.visualMissingFields as string[] | undefined,
    passportEvidenceVersion: fields.passportEvidenceVersion as 2 | undefined, visualFieldStatuses }, metrics: safeMetrics };
  } catch { return failure('invalid_response'); }
}

export type NodeOcrExecutionMode = 'fork' | 'worker-thread';
export function resolveNodeOcrExecutionMode(): NodeOcrExecutionMode | null {
  const mode = process.env.KYC_NODE_OCR_EXECUTION;
  if (!mode || mode === 'fork') return 'fork';
  if (mode === 'worker-thread') return 'worker-thread';
  return null;
}

export async function extractKycFieldsInNode(input: Pick<KycOcrInput, 'documentType' | 'front' | 'back'>, timeoutMs: number): Promise<NodeKycOcrOutcome> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 20000) return failure('configuration');
  const executionMode = resolveNodeOcrExecutionMode();
  if (!executionMode) {
    console.warn('kyc_node_ocr_failed', { failureCode: 'configuration', failureStage: 'runtime_setup' });
    return failure('configuration');
  }
  if (executionMode === 'worker-thread' && workerThreadStuck) return failure('service_unavailable', true);
  if (busy) {
    if (!(await acquireSlot())) return failure('service_unavailable', true);
  } else {
    busy = true;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Next start's project root is the deployment root; tracing includes this
    // fixed runtime tree. Resolve it as a real CJS file, never a webpack chunk.
    const runtime = path.join(process.cwd(), 'lib/kyc/runtime/tesseract-process.cjs');
    accessSync(runtime);
    const startedAt = performance.now();
    return await new Promise<NodeKycOcrOutcome>((resolve) => {
      let outcome: NodeKycOcrOutcome = failure('service_unavailable', true), received = false, childStartedAck = false, timedOut = false;
      let settled = false;
      let childPhase: NodeOcrFailureStage | undefined;
      let spawned = false, launchError: string | undefined;
      let sendFailed = false, sendStatus: 'pending' | 'sent' | 'failed' = 'pending';
      let childIpcDisconnected = false;
      let parentStopReason: 'parent_timeout' | 'child_process_error' | 'ipc_send_error' | undefined;
      let parentKillRequested = false;
      let requestStop: () => void = () => {};
      const stop = (reason: NonNullable<typeof parentStopReason>) => {
        parentStopReason ??= reason;
        parentKillRequested = true;
        requestStop();
      };
      timer = setTimeout(() => { timedOut = true; stop('parent_timeout'); }, timeoutMs);
      const handleMessage = (message: unknown) => {
        if (settled) return;
        if (message && typeof message === 'object' && !Array.isArray(message)
          && Object.keys(message).length === 1 && (message as { kind?: unknown }).kind === 'started') {
          childStartedAck = true;
          return;
        }
        if (message && typeof message === 'object' && !Array.isArray(message) && (message as { kind?: unknown }).kind === 'phase') {
          childPhase = parseChildPhase(message) ?? childPhase;
          return;
        }
        if (!received) { received = true; outcome = parseNodeKycOcrOutcome(message); }
      };
      const handleExit = (code: number | null, signal: NodeJS.Signals | null) => {
        clearTimeout(timer); clearTimeout(killTimer);
        if (executionMode === 'worker-thread') workerThreadStuck = false;
        if (settled) return;
        settled = true;
        let result = outcome;
        if (timedOut) result = failure('timeout', true, childPhase);
        else if (launchError && !spawned) result = failure('configuration');
        else if (!received || (code !== 0 && outcome.ok)) result = failure('service_unavailable', true,
          sendFailed ? 'child_ipc_disconnected' : childPhase ?? (childStartedAck ? 'child_no_response' : 'child_bootstrap'));
        if (!result.ok && result.failureCode !== 'evidence_invalid') {
          // Log runtime status only. Worker output and error messages can contain private data.
          console.warn('kyc_node_ocr_failed', { executionMode, failureCode: result.failureCode,
            ...(result.failureStage ? { failureStage: result.failureStage } : {}), received, spawned, childStartedAck, sendStatus,
            ...('failureReason' in result && result.failureReason ? { failureReason: result.failureReason } : {}),
            exitCode: code, signal, launchError, sendFailed, childIpcDisconnected, parentStopReason, parentKillRequested, parentTimedOut: timedOut, durationMs: Math.round(performance.now() - startedAt) });
        }
        resolve(result);
      };
      const payload = { documentType: input.documentType, front: input.front, back: input.back, timeoutMs };
      if (executionMode === 'worker-thread') {
        const worker = new Worker(runtime, { env: { NODE_ENV: 'production' }, execArgv: [] });
        requestStop = () => {
          worker.terminate().catch(() => {});
          // Do not spawn overlapping native threads if V8 cannot interrupt a stalled call;
          // settle the request and keep worker-thread mode paused until exit actually fires.
          killTimer ??= setTimeout(() => {
            if (settled) return;
            workerThreadStuck = true;
            settled = true;
            clearTimeout(timer);
            const result = timedOut ? failure('timeout', true, childPhase) : failure('service_unavailable', true, childPhase ?? 'child_no_response');
            if (!result.ok) {
              console.warn('kyc_node_ocr_failed', { executionMode, failureCode: result.failureCode,
                ...(result.failureStage ? { failureStage: result.failureStage } : {}), received, spawned, childStartedAck, sendStatus,
                exitCode: null, signal: null, launchError, sendFailed, childIpcDisconnected, parentStopReason, parentKillRequested, parentTimedOut: timedOut, durationMs: Math.round(performance.now() - startedAt) });
            }
            resolve(result);
          }, 2000);
        };
        worker.once('online', () => { spawned = true; });
        worker.on('message', handleMessage);
        worker.on('error', (error) => {
          const code = (error as NodeJS.ErrnoException).code;
          if (!spawned) launchError = code && launchErrorCodes.has(code) ? code : 'other';
          stop('child_process_error');
        });
        worker.once('exit', (code) => {
          childIpcDisconnected = true;
          handleExit(code, null);
        });
        try {
          worker.postMessage(payload);
          sendStatus = 'sent';
        } catch {
          sendFailed = true;
          sendStatus = 'failed';
          stop('ipc_send_error');
        }
        return;
      }
      const child = fork(runtime, [], { execPath: process.execPath, execArgv: [], env: { NODE_ENV: 'production' }, serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      requestStop = () => {
        child.kill('SIGTERM');
        killTimer ??= setTimeout(() => child.kill('SIGKILL'), 2000);
      };
      child.once('spawn', () => { spawned = true; });
      child.on('message', handleMessage);
      child.on('error', (error) => {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ERR_IPC_CHANNEL_CLOSED') { sendFailed = true; sendStatus = 'failed'; }
        else launchError = code && launchErrorCodes.has(code) ? code : 'other';
        stop(code === 'ERR_IPC_CHANNEL_CLOSED' ? 'ipc_send_error' : 'child_process_error');
      });
      child.on('disconnect', () => { childIpcDisconnected = true; });
      child.on('close', handleExit);
      child.send(payload, (error) => {
        if (error) { sendFailed = true; sendStatus = 'failed'; stop('ipc_send_error'); }
        else sendStatus = 'sent';
      });
    });
  } catch {
    console.warn('kyc_node_ocr_failed', { failureCode: 'configuration', failureStage: 'runtime_setup' });
    return failure('configuration');
  }
  finally {
    clearTimeout(timer);
    clearTimeout(killTimer);
    releaseSlot();
  }
}
