import { afterEach, expect, it, vi } from 'vitest';
import { fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdtemp, mkdir, copyFile, symlink, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { extractKycFieldsInNode, parseNodeKycOcrOutcome, resolveNodeOcrExecutionMode } from '../node-ocr-engine';
import { bridgeTesseractWorkerEvents, classifyTesseractFailure, createTesseractInitializationReporter, initializationStageForTesseractStatus } from '../runtime/tesseract-diagnostics.cjs';
import { EventEmitter } from 'node:events';

const image = { mimeType: 'image/png', bytes: new Uint8Array([1, 2]) };
afterEach(() => vi.unstubAllEnvs());
it('maps only known Tesseract initialization statuses to fixed safe phases', () => {
  expect(initializationStageForTesseractStatus('loading tesseract core')).toBe('worker_core_load');
  expect(initializationStageForTesseractStatus('initializing tesseract')).toBe('worker_wasm_initialize');
  expect(initializationStageForTesseractStatus('loading language traineddata')).toBe('worker_language_load');
  expect(initializationStageForTesseractStatus('initializing api')).toBe('worker_api_initialize');
  expect(initializationStageForTesseractStatus('/private/path/private-document-name')).toBeUndefined();
  expect(initializationStageForTesseractStatus({ status: 'loading language traineddata', error: 'private OCR text' })).toBeUndefined();
});
it('maps Tesseract errors to fixed safe failure reasons without exposing their text', () => {
  expect(classifyTesseractFailure(new Error("Cannot find module '/private/app/tesseract-worker.js'"))).toBe('module_not_found');
  expect(classifyTesseractFailure('ERR_WORKER_PATH: /private/worker.js')).toBe('invalid_worker_path');
  expect(classifyTesseractFailure('initialization failed: /private/model path')).toBe('tesseract_rejected');
  expect(classifyTesseractFailure(new Error('private raw exception'))).toBe('unknown');
});
it('preserves the last specific initialization phase and ignores private callback data', () => {
  const phases: string[] = [];
  const reporter = createTesseractInitializationReporter((stage) => phases.push(stage));
  const privateEvent = { status: 'loading language traineddata', progress: 0.5, path: '/private/model/path', text: 'private OCR text' };
  reporter.onProgress(privateEvent);
  reporter.begin();
  reporter.onProgress(privateEvent);
  reporter.onProgress(privateEvent);
  reporter.onError({ message: 'private filesystem error' });
  reporter.finish();
  reporter.onProgress({ status: 'initializing api', text: 'private OCR text' });
  reporter.onError({ message: 'private filesystem error' });

  expect(phases).toEqual(['worker_language_load']);
  expect(JSON.stringify(phases)).not.toMatch(/private|path|0\.5/);
});
it('reports an error callback only when no Tesseract initialization phase was observed', () => {
  const phases: string[] = [];
  const reporter = createTesseractInitializationReporter((stage) => phases.push(stage));
  reporter.begin();
  reporter.onError({ message: 'private filesystem error' });
  expect(phases).toEqual(['worker_error_callback']);
});
it('bridges Node worker error and abnormal exit events into Tesseract initialization failure handling', () => {
  const phases: string[] = [];
  const worker = new EventEmitter() as EventEmitter & { onerror?: (error: Error) => void };
  const onerror = vi.fn();
  bridgeTesseractWorkerEvents(worker, (stage) => phases.push(stage));
  worker.onerror = onerror;

  worker.emit('error', new Error('private worker startup details'));
  worker.emit('exit', 1);

  expect(onerror).toHaveBeenCalledTimes(1);
  expect(onerror.mock.calls[0]?.[0]).toBeInstanceOf(Error);
  expect(phases).toEqual(['worker_error_callback']);
  expect(JSON.stringify(phases)).not.toMatch(/private|startup details/);
});
it('converts a nonzero Node worker exit without an error event into a bounded failure callback', () => {
  const phases: string[] = [];
  const worker = new EventEmitter() as EventEmitter & { onerror?: (error: Error) => void };
  const onerror = vi.fn();
  bridgeTesseractWorkerEvents(worker, (stage) => phases.push(stage));
  worker.onerror = onerror;

  worker.emit('exit', 1);

  expect(onerror).toHaveBeenCalledTimes(1);
  expect(onerror.mock.calls[0]?.[0]).toMatchObject({ message: 'worker_thread_exit' });
  expect(phases).toEqual(['worker_error_callback']);
});
it('rejects malformed evidence without reflecting bytes or environment', async () => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'sentinel-never-in-child');
  const result = await extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000);
  expect(result).toMatchObject({ ok: false, failureCode: 'evidence_invalid', retryable: false });
  expect(JSON.stringify(result)).not.toContain('sentinel');
});
it('terminates a timed-out real child before accepting another call', async () => {
  expect(await extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 1))
    .toMatchObject({ ok: false, failureCode: 'timeout' });
  expect(await extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000))
    .toMatchObject({ failureCode: 'evidence_invalid' });
});
it('rejects local reentry while the first child is owned', async () => {
  const first = extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000);
  expect(await extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000))
    .toMatchObject({ failureCode: 'service_unavailable' });
  await first;
});
it('logs only process status when the OCR child is terminated before replying', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'kyc-child-exit-'));
  const runtime = resolve(root, 'lib/kyc/runtime');
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await mkdir(runtime, { recursive: true });
    await writeFile(resolve(runtime, 'tesseract-process.cjs'),
      "process.once('message', () => process.kill(process.pid, 'SIGTERM'));");
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    let pending: ReturnType<typeof extractKycFieldsInNode>;
    try {
      pending = extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000);
    } finally { cwd.mockRestore(); }

    expect(await pending).toEqual({ ok: false, failureCode: 'service_unavailable', retryable: true, failureStage: 'child_bootstrap' });
    expect(warning.mock.calls[0]?.[0]).toBe('kyc_node_ocr_failed');
    expect(warning.mock.calls[0]?.[1]).toMatchObject({ failureCode: 'service_unavailable', failureStage: 'child_bootstrap',
      received: false, spawned: true, childStartedAck: false, exitCode: null, signal: 'SIGTERM' });
  } finally {
    warning.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 5000);
it('distinguishes a child that acknowledged startup but exited before returning OCR fields', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'kyc-child-no-result-'));
  const runtime = resolve(root, 'lib/kyc/runtime');
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await mkdir(runtime, { recursive: true });
    await writeFile(resolve(runtime, 'tesseract-process.cjs'),
      "process.once('message', () => process.send({kind:'started'}, () => process.exit(1)));");
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    let pending: ReturnType<typeof extractKycFieldsInNode>;
    try {
      pending = extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000);
    } finally { cwd.mockRestore(); }

    const result = await pending;
    expect(result).toEqual({ ok: false, failureCode: 'service_unavailable', retryable: true, failureStage: 'child_no_response' });
    expect(warning.mock.calls[0]?.[0]).toBe('kyc_node_ocr_failed');
    expect(warning.mock.calls[0]?.[1]).toMatchObject({ failureCode: 'service_unavailable', failureStage: 'child_no_response',
      received: false, spawned: true, childStartedAck: true, exitCode: 1, signal: null });
  } finally {
    warning.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 5000);
it('preserves the last allowlisted child phase when the process exits before OCR output', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'kyc-child-phase-exit-'));
  const runtime = resolve(root, 'lib/kyc/runtime');
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await mkdir(runtime, { recursive: true });
    await writeFile(resolve(runtime, 'tesseract-process.cjs'),
      "process.once('message', () => process.send({kind:'started'}, () => process.send({kind:'phase',stage:'worker_language_load'}, () => process.exit(1))));");
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    let pending: ReturnType<typeof extractKycFieldsInNode>;
    try { pending = extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000); }
    finally { cwd.mockRestore(); }

    expect(await pending).toEqual({ ok: false, failureCode: 'service_unavailable', retryable: true, failureStage: 'worker_language_load' });
    expect(warning.mock.calls[0]?.[1]).toMatchObject({ failureStage: 'worker_language_load', received: false,
      spawned: true, childStartedAck: true, exitCode: 1, signal: null });
  } finally {
    warning.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 5000);
it('ignores unknown child phase messages without reflecting their contents', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'kyc-child-phase-unknown-'));
  const runtime = resolve(root, 'lib/kyc/runtime');
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await mkdir(runtime, { recursive: true });
    await writeFile(resolve(runtime, 'tesseract-process.cjs'),
      "process.once('message', () => process.send({kind:'started'}, () => process.send({kind:'phase',stage:'private_text',rawText:'private sentinel'}, () => process.exit(1))));");
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    let pending: ReturnType<typeof extractKycFieldsInNode>;
    try { pending = extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000); }
    finally { cwd.mockRestore(); }

    expect(await pending).toEqual({ ok: false, failureCode: 'service_unavailable', retryable: true, failureStage: 'child_no_response' });
    expect(JSON.stringify(warning.mock.calls)).not.toContain('private sentinel');
    expect(warning.mock.calls[0]?.[1]).toMatchObject({ received: false, childStartedAck: true, exitCode: 1 });
  } finally {
    warning.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 5000);
it('records the parent timeout as the SIGTERM source', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'kyc-child-phase-timeout-'));
  const runtime = resolve(root, 'lib/kyc/runtime');
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await mkdir(runtime, { recursive: true });
    await writeFile(resolve(runtime, 'tesseract-process.cjs'),
      "process.once('message', () => process.send({kind:'started'}, () => process.send({kind:'phase',stage:'recognition_front'}))); setInterval(() => {}, 1000);");
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    let pending: ReturnType<typeof extractKycFieldsInNode>;
    try { pending = extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 50); }
    finally { cwd.mockRestore(); }

    expect(await pending).toMatchObject({ ok: false, failureCode: 'timeout', retryable: true });
    expect(warning.mock.calls[0]?.[1]).toMatchObject({ parentStopReason: 'parent_timeout', parentTimedOut: true });
  } finally { warning.mockRestore(); await rm(root, { recursive: true, force: true }); }
}, 5000);
it('logs the allowlisted OCR stage returned by the child without error text', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'kyc-child-stage-'));
  const runtime = resolve(root, 'lib/kyc/runtime');
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await mkdir(runtime, { recursive: true });
    await writeFile(resolve(runtime, 'tesseract-process.cjs'),
      "process.once('message', () => process.send({kind:'started'}, () => process.send({ok:false,failureCode:'service_unavailable',retryable:true,failureStage:'recognition_front'}, () => process.exit(0))));");
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    let pending: ReturnType<typeof extractKycFieldsInNode>;
    try {
      pending = extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000);
    } finally { cwd.mockRestore(); }

    expect(await pending).toEqual({ ok: false, failureCode: 'service_unavailable', retryable: true, failureStage: 'recognition_front' });
    expect(warning.mock.calls[0]?.[0]).toBe('kyc_node_ocr_failed');
    expect(warning.mock.calls[0]?.[1]).toMatchObject({ failureCode: 'service_unavailable', failureStage: 'recognition_front', received: true,
      spawned: true, childStartedAck: true, exitCode: 0, signal: null });
  } finally {
    warning.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 5000);
it('preserves a structured child failure stage when the child exits nonzero afterward', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'kyc-child-stage-exit-'));
  const runtime = resolve(root, 'lib/kyc/runtime');
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await mkdir(runtime, { recursive: true });
    await writeFile(resolve(runtime, 'tesseract-process.cjs'),
      "process.once('message', () => process.send({kind:'started'}, () => process.send({ok:false,failureCode:'service_unavailable',retryable:true,failureStage:'worker_initialize'}, () => process.exit(1))));");
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    let pending: ReturnType<typeof extractKycFieldsInNode>;
    try {
      pending = extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000);
    } finally { cwd.mockRestore(); }

    expect(await pending).toEqual({ ok: false, failureCode: 'service_unavailable', retryable: true, failureStage: 'worker_initialize' });
    expect(warning.mock.calls[0]?.[1]).toMatchObject({ failureStage: 'worker_initialize', received: true,
      childStartedAck: true, exitCode: 1, signal: null });
  } finally {
    warning.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 5000);
it('returns the current safe stage when the OCR child has an unhandled rejection', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'kyc-child-fatal-'));
  const runtime = resolve(root, 'lib/kyc/runtime');
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await mkdir(runtime, { recursive: true });
    const source = await readFile(resolve('lib/kyc/runtime/tesseract-process.cjs'), 'utf8');
    const fatalSource = source.replace("reportPhase('runtime_load');", "reportPhase('worker_initialize'); Promise.reject(new Error('private raw error')); await new Promise(() => {});");
    expect(fatalSource).not.toBe(source);
    await writeFile(resolve(runtime, 'tesseract-process.cjs'), fatalSource);
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    let pending: ReturnType<typeof extractKycFieldsInNode>;
    try { pending = extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000); }
    finally { cwd.mockRestore(); }

    expect(await pending).toEqual({ ok: false, failureCode: 'service_unavailable', retryable: true, failureStage: 'worker_initialize', failureReason: 'unknown' });
    expect(JSON.stringify(warning.mock.calls)).not.toContain('private raw error');
    expect(warning.mock.calls[0]?.[0]).toBe('kyc_node_ocr_failed');
    expect(warning.mock.calls[0]?.[1]).toMatchObject({ failureCode: 'service_unavailable', failureStage: 'worker_initialize', failureReason: 'unknown', received: true,
      spawned: true, childStartedAck: true, sendStatus: 'sent', exitCode: 0, signal: null });
  } finally {
    warning.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 5000);
it('does not send a success result after reporting a fatal child error', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'kyc-child-fatal-race-'));
  const runtime = resolve(root, 'lib/kyc/runtime');
  let child: ReturnType<typeof fork> | undefined;
  try {
    await mkdir(runtime, { recursive: true });
    const source = await readFile(resolve('lib/kyc/runtime/tesseract-process.cjs'), 'utf8');
    const fatalSource = source.replace("reportPhase('runtime_load');", "reportPhase('worker_initialize'); reportFatalFailure(); send({ ok: true, fields: {}, metrics: {} }); return;");
    expect(fatalSource).not.toBe(source);
    const runtimePath = resolve(runtime, 'tesseract-process.cjs');
    await writeFile(runtimePath, fatalSource);
    child = fork(runtimePath, [], { env: { NODE_ENV: 'production' }, execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    const messages: unknown[] = [];
    child.on('message', (message: unknown) => messages.push(message));
    await once(child, 'spawn');
    child.send({ documentType: 'national_id', front: image, back: image, timeoutMs: 2000 });
    await once(child, 'close');

    expect(messages).toEqual([{ kind: 'started' }, { kind: 'phase', stage: 'message_validation' },
      { kind: 'phase', stage: 'worker_initialize' }, { ok: false, failureCode: 'service_unavailable', retryable: true, failureStage: 'worker_initialize', failureReason: 'unknown' }]);
  } finally {
    if (child?.exitCode === null) child.kill('SIGKILL');
    await rm(root, { recursive: true, force: true });
  }
}, 5000);
it('bounds child lifetime if fatal IPC delivery never calls back', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'kyc-child-fatal-stall-'));
  const runtime = resolve(root, 'lib/kyc/runtime');
  try {
    await mkdir(runtime, { recursive: true });
    const source = await readFile(resolve('lib/kyc/runtime/tesseract-process.cjs'), 'utf8');
    const stalledSource = source.replace("reportPhase('runtime_load');", "reportPhase('worker_initialize'); process.send = () => true; reportFatalFailure(); return;");
    expect(stalledSource).not.toBe(source);
    await writeFile(resolve(runtime, 'tesseract-process.cjs'), stalledSource);
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    let pending: ReturnType<typeof extractKycFieldsInNode>;
    try { pending = extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 4000); }
    finally { cwd.mockRestore(); }

    expect(await pending).toEqual({ ok: false, failureCode: 'service_unavailable', retryable: true, failureStage: 'worker_initialize' });
  } finally { await rm(root, { recursive: true, force: true }); }
}, 5000);
it('reports a safe termination reason when the real child receives SIGTERM', async () => {
  // A fixed wait after 'spawn' raced Node's boot on a loaded CI runner: SIGTERM landed before the handler existed and
  // killed the child silently. The copy reports 'ready' once the real SIGTERM handler is installed.
  const root = await mkdtemp(resolve(tmpdir(), 'kyc-child-sigterm-'));
  const runtime = resolve(root, 'lib/kyc/runtime');
  let child: ReturnType<typeof fork> | undefined;
  try {
    await mkdir(runtime, { recursive: true });
    const source = await readFile(resolve('lib/kyc/runtime/tesseract-process.cjs'), 'utf8');
    const handler = "process.once('SIGTERM', () => reportTermination('child_terminated', 'service_unavailable', 'signal_termination'));";
    const readySource = source.replace(handler, `${handler} process.send({ kind: 'ready' });`);
    expect(readySource).not.toBe(source);
    const runtimePath = resolve(runtime, 'tesseract-process.cjs');
    await writeFile(runtimePath, readySource);
    child = fork(runtimePath, [], { env: { NODE_ENV: 'production' }, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    const messages: unknown[] = [];
    child.on('message', (message: unknown) => messages.push(message));
    const closed = once(child, 'close');
    await once(child, 'message');
    child.kill('SIGTERM');
    await closed;
    expect(messages).toContainEqual({ ok: false, failureCode: 'service_unavailable', retryable: true, failureStage: 'child_terminated', failureReason: 'signal_termination' });
  } finally {
    if (child?.exitCode === null) child.kill('SIGKILL');
    await rm(root, { recursive: true, force: true });
  }
}, 5000);
it('child exits when the parent IPC connection disappears', async () => {
  const child = fork(resolve('lib/kyc/runtime/tesseract-process.cjs'), [], { env: { NODE_ENV: 'production' }, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const closed = once(child, 'exit');
  await once(child, 'spawn');
  child.disconnect();
  expect((await closed)[0]).toBe(1);
});
it('rejects malformed IPC and removes unknown metadata before returning it', () => {
  expect(parseNodeKycOcrOutcome({ ok: true, fields: {}, metrics: { secret: 'never' } })).toMatchObject({ failureCode: 'invalid_response' });
  const result = parseNodeKycOcrOutcome({ ok: true, fields: { holderName: null, documentNumber: null, confidence: null, expiryDate: null, unreadable: true, rawText: 'never' },
    metrics: { initializationMs: 1, childRssBytes: 1, cpu: { user: 1, system: 1 }, internalPath: '/never', manifest: { engine: 'tesseract-js-7.0.0-v1', version: '7.0.0', coreVersion: '7.0.0',
      models: ['eng', 'msa', 'chi_sim'].map(code => ({ code, version: '1.0.0', sha256: 'a'.repeat(64), path: '/never' })) } } });
  expect(result.ok).toBe(true); expect(JSON.stringify(result)).not.toMatch(/never|rawText|internalPath/);
  if (result.ok) {
    expect(parseNodeKycOcrOutcome({ ...result, fields: { ...result.fields, mrzBirthDate: '900101' } }))
      .toMatchObject({ ok: true, fields: { mrzBirthDate: '900101' } });
    expect(parseNodeKycOcrOutcome({ ...result, fields: { ...result.fields, mrzBirthDate: '1990-01-01' } }))
      .toMatchObject({ ok: false, failureCode: 'invalid_response' });
    expect(parseNodeKycOcrOutcome({ ...result, fields: { ...result.fields, visualComparisonStatus: 'consistent' } }))
      .toMatchObject({ ok: false, failureCode: 'invalid_response' });
    expect(parseNodeKycOcrOutcome({ ...result, metrics: { ...result.metrics, recognitionPasses: 9 } }))
      .toMatchObject({ ok: false, failureCode: 'invalid_response' });
  }
});
it('does not leave a child alive after its actual parent is SIGKILLed', async () => {
  const parent = spawn(process.execPath, ['-e', `const {fork}=require('node:child_process');const c=fork(process.argv[1],[],{env:{NODE_ENV:'production'},execArgv:[],stdio:['ignore','ignore','ignore','ipc']});c.once('spawn',()=>process.send(c.pid));process.on('message',()=>{});`, resolve('lib/kyc/runtime/tesseract-process.cjs')],
    { env: { NODE_ENV: 'production' }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const [pid] = await once(parent, 'message') as [number];
  const exited = once(parent, 'exit');
  parent.kill('SIGKILL'); await exited;
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let attempt = 0; attempt < 150 && alive(); attempt += 1) await sleep(20);
  const residual = alive();
  if (residual) process.kill(pid, 'SIGKILL');
  expect(residual).toBe(false);
}, 5000);
it('fails closed for a missing packaged model without downloading a replacement', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'kyc-missing-model-'));
  let child: ReturnType<typeof fork> | undefined;
  try {
    await mkdir(resolve(root, 'node_modules/@tesseract.js-data/eng'), { recursive: true });
    for (const name of ['tesseract-process.cjs', 'tesseract-worker.cjs', 'ocr-fields.cjs']) await copyFile(resolve('lib/kyc/runtime', name), resolve(root, name));
    for (const name of ['sharp', 'tesseract.js', 'tesseract.js-core']) await symlink(resolve('node_modules', name), resolve(root, 'node_modules', name));
    await writeFile(resolve(root, 'node_modules/@tesseract.js-data/eng/package.json'), '{"version":"1.0.0"}');
    const bytes = new Uint8Array(await sharp({ create: { width: 30, height: 20, channels: 3, background: '#fff' } }).png().toBuffer());
    child = fork(resolve(root, 'tesseract-process.cjs'), [], { env: { NODE_ENV: 'production' }, execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    const messages: unknown[] = [];
    child.on('message', (message: unknown) => messages.push(message));
    const closed = once(child, 'close');
    await once(child, 'spawn');
    child.send({ documentType: 'national_id', front: { mimeType: 'image/png', bytes }, back: { mimeType: 'image/png', bytes }, timeoutMs: 2000 });
    await closed;
    expect(messages).toContainEqual({ kind: 'started' });
    expect(messages).toContainEqual({ ok: false, failureCode: 'configuration', retryable: false, failureStage: 'model_manifest' });
  } finally { if (child?.exitCode === null) child.kill('SIGKILL'); await rm(root, { recursive: true, force: true }); }
}, 5000);
it('rejects oversized, over-pixel and MIME-mismatched evidence before model initialization', async () => {
  const png = new Uint8Array(await sharp({ create: { width: 30, height: 20, channels: 3, background: '#fff' } }).png().toBuffer());
  const highPixelPng = new Uint8Array(await sharp({ create: { width: 5001, height: 4000, channels: 3, background: '#fff' } }).png().toBuffer());
  for (const front of [{ mimeType: 'image/png', bytes: new Uint8Array(5 * 1024 * 1024 + 1) }, { mimeType: 'image/png', bytes: highPixelPng }, { mimeType: 'image/jpeg', bytes: png }]) {
    expect(await extractKycFieldsInNode({ documentType: 'national_id', front, back: { mimeType: 'image/png', bytes: png } }, 2000))
      .toMatchObject({ ok: false, failureCode: 'evidence_invalid', retryable: false });
  }
}, 5000);

it('upscales and reads a small split-cropped MyKad image instead of returning unreadable', async () => {
  const frontSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <text x="24" y="55" font-family="sans-serif" font-size="16" font-weight="bold" fill="#111111">KAD PENGENALAN MALAYSIA</text>
    <text x="24" y="115" font-family="monospace" font-size="22" font-weight="bold" fill="#111111">900101-14-5678</text>
    <text x="24" y="175" font-family="sans-serif" font-size="16" font-weight="bold" fill="#111111">NAMA</text>
    <text x="24" y="215" font-family="sans-serif" font-size="18" font-weight="bold" fill="#111111">TAN ZHENG YANG</text>
  </svg>`);
  const backSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <text x="24" y="120" font-family="monospace" font-size="20" font-weight="bold" fill="#111111">900101-14-5678</text>
  </svg>`);
  const front = new Uint8Array(await sharp(frontSvg).png().toBuffer());
  const back = new Uint8Array(await sharp(backSvg).png().toBuffer());
  const result = await extractKycFieldsInNode({
    documentType: 'national_id',
    front: { mimeType: 'image/png', bytes: front },
    back: { mimeType: 'image/png', bytes: back },
  }, 15000);
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.fields.unreadable).toBe(false);
    expect(result.fields.documentNumber).toBe('900101145678');
    expect(result.fields.holderName).toBe('TAN ZHENG YANG');
  }
}, 20000);

it('extracts both IC number and name from a realistic label-free MyKad card via layout geometry', async () => {
  const frontSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="856" height="540">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <text x="260" y="65" font-family="sans-serif" font-size="24" font-weight="bold" fill="#111111">KAD PENGENALAN MALAYSIA</text>
    <text x="280" y="145" font-family="monospace" font-size="30" font-weight="bold" fill="#111111">780505-14-0005</text>
    <text x="280" y="235" font-family="sans-serif" font-size="24" font-weight="bold" fill="#111111">MUHAMMAD ASRAF BIN SUKADI</text>
    <text x="280" y="325" font-family="sans-serif" font-size="18" font-weight="bold" fill="#111111">NO. 20 PERSIARAN PERDANA</text>
    <text x="280" y="365" font-family="sans-serif" font-size="18" font-weight="bold" fill="#111111">62551 PUTRAJAYA</text>
    <text x="48" y="470" font-family="sans-serif" font-size="18" font-weight="bold" fill="#111111">WARGANEGARA</text>
  </svg>`);
  const backSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="856" height="540">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <text x="280" y="290" font-family="monospace" font-size="26" font-weight="bold" fill="#111111">780505-14-0005-06-01</text>
  </svg>`);
  const front = new Uint8Array(await sharp(frontSvg).png().toBuffer());
  const back = new Uint8Array(await sharp(backSvg).png().toBuffer());
  const result = await extractKycFieldsInNode({
    documentType: 'national_id',
    front: { mimeType: 'image/png', bytes: front },
    back: { mimeType: 'image/png', bytes: back },
  }, 15000);
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.fields.unreadable).toBe(false);
    expect(result.fields.documentNumber).toBe('780505140005');
    expect(result.fields.holderName).toBe('MUHAMMAD ASRAF BIN SUKADI');
  }
}, 20000);

it('suppresses cyan security-artwork noise behind MyKad names via blue-channel extraction', async () => {
  const frontSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="856" height="540">
    <rect width="100%" height="100%" fill="#dff2fb"/>
    <path d="M520 265 Q610 175 700 265 T830 235" fill="none" stroke="#1888c8" stroke-width="10"/>
    <circle cx="685" cy="228" r="34" fill="#2ea4dc" opacity="0.75"/>
    <path d="M560 245 Q640 205 745 250" fill="none" stroke="#0e74b8" stroke-width="6"/>
    <text x="260" y="65" font-family="sans-serif" font-size="24" font-weight="bold" fill="#111111">KAD PENGENALAN MALAYSIA</text>
    <text x="280" y="145" font-family="monospace" font-size="30" font-weight="bold" fill="#111111">880808-10-1234</text>
    <text x="280" y="235" font-family="sans-serif" font-size="24" font-weight="bold" fill="#111111">NURUL HIDAYAH BINTI AHMAD</text>
    <text x="280" y="325" font-family="sans-serif" font-size="18" font-weight="bold" fill="#111111">NO 12 JALAN MERDEKA</text>
  </svg>`);
  const backSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="856" height="540">
    <rect width="100%" height="100%" fill="#dff2fb"/>
    <text x="280" y="290" font-family="monospace" font-size="26" font-weight="bold" fill="#111111">880808-10-1234-01-02</text>
  </svg>`);
  const front = new Uint8Array(await sharp(frontSvg).png().toBuffer());
  const back = new Uint8Array(await sharp(backSvg).png().toBuffer());
  const result = await extractKycFieldsInNode({
    documentType: 'national_id',
    front: { mimeType: 'image/png', bytes: front },
    back: { mimeType: 'image/png', bytes: back },
  }, 15000);
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.fields.unreadable).toBe(false);
    expect(result.fields.documentNumber).toBe('880808101234');
    expect(result.fields.holderName).toBe('NURUL HIDAYAH BINTI AHMAD');
  }
}, 20000);

it('preserves trailing I over a cyan dome curve on padded MyKad crops', async () => {
  const frontSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="760">
    <rect width="100%" height="100%" fill="#e5e7eb"/>
    <rect x="44" y="36" width="1112" height="688" rx="24" fill="#d9eef8"/>
    <path d="M510 385 Q605 260 700 385" fill="none" stroke="#1888c8" stroke-width="10"/>
    <circle cx="595" cy="340" r="32" fill="#2ea4dc" opacity="0.65"/>
    <text x="360" y="135" font-family="sans-serif" font-size="30" font-weight="bold" fill="#111111">KAD PENGENALAN MALAYSIA</text>
    <text x="380" y="230" font-family="monospace" font-size="38" font-weight="bold" fill="#111111">840312-10-4321</text>
    <text x="380" y="340" font-family="sans-serif" font-size="30" font-weight="bold" fill="#111111">ISMAIL BIN SUHAIMI</text>
    <text x="380" y="450" font-family="sans-serif" font-size="22" font-weight="bold" fill="#111111">NO 8 JALAN MAWAR</text>
  </svg>`);
  const backSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="760">
    <rect width="100%" height="100%" fill="#e5e7eb"/>
    <rect x="44" y="36" width="1112" height="688" rx="24" fill="#d9eef8"/>
    <text x="380" y="400" font-family="monospace" font-size="34" font-weight="bold" fill="#111111">840312-10-4321-01-02</text>
  </svg>`);
  const front = new Uint8Array(await sharp(frontSvg).png().toBuffer());
  const back = new Uint8Array(await sharp(backSvg).png().toBuffer());
  const result = await extractKycFieldsInNode({
    documentType: 'national_id',
    front: { mimeType: 'image/png', bytes: front },
    back: { mimeType: 'image/png', bytes: back },
  }, 15000);
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.fields.unreadable).toBe(false);
    expect(result.fields.documentNumber).toBe('840312104321');
    expect(result.fields.holderName).toBe('ISMAIL BIN SUHAIMI');
  }
}, 20000);

it('resolves KYC_NODE_OCR_EXECUTION strictly and fails closed on unknown values', async () => {
  vi.stubEnv('KYC_NODE_OCR_EXECUTION', '');
  expect(resolveNodeOcrExecutionMode()).toBe('fork');
  vi.stubEnv('KYC_NODE_OCR_EXECUTION', 'fork');
  expect(resolveNodeOcrExecutionMode()).toBe('fork');
  vi.stubEnv('KYC_NODE_OCR_EXECUTION', 'worker-thread');
  expect(resolveNodeOcrExecutionMode()).toBe('worker-thread');
  vi.stubEnv('KYC_NODE_OCR_EXECUTION', 'typo');
  expect(resolveNodeOcrExecutionMode()).toBeNull();
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    expect(await extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000))
      .toEqual({ ok: false, failureCode: 'configuration', retryable: false });
    expect(warning).toHaveBeenCalledWith('kyc_node_ocr_failed', { failureCode: 'configuration', failureStage: 'runtime_setup' });
  } finally {
    warning.mockRestore();
  }
});

it('rejects malformed evidence in worker-thread mode without leaking parent secrets', async () => {
  vi.stubEnv('KYC_NODE_OCR_EXECUTION', 'worker-thread');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'sentinel-never-in-worker');
  const result = await extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000);
  expect(result).toMatchObject({ ok: false, failureCode: 'evidence_invalid', retryable: false });
  expect(JSON.stringify(result)).not.toContain('sentinel');
}, 10000);

it('terminates a timed-out worker thread and rejects reentry before exit', async () => {
  vi.stubEnv('KYC_NODE_OCR_EXECUTION', 'worker-thread');
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const first = extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 1);
    expect(await extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000))
      .toMatchObject({ ok: false, failureCode: 'service_unavailable' });
    expect(await first).toMatchObject({ ok: false, failureCode: 'timeout' });
    expect(warning.mock.calls[0]?.[1]).toMatchObject({ executionMode: 'worker-thread', parentTimedOut: true, parentStopReason: 'parent_timeout' });
    expect(await extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000))
      .toMatchObject({ ok: false, failureCode: 'evidence_invalid' });
  } finally {
    warning.mockRestore();
  }
}, 10000);

it('extracts MyKad fields end-to-end inside a worker thread with Tesseract and sharp', async () => {
  vi.stubEnv('KYC_NODE_OCR_EXECUTION', 'worker-thread');
  const frontSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="856" height="540">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <text x="260" y="65" font-family="sans-serif" font-size="24" font-weight="bold" fill="#111111">KAD PENGENALAN MALAYSIA</text>
    <text x="280" y="145" font-family="monospace" font-size="30" font-weight="bold" fill="#111111">900101-14-5678</text>
    <text x="280" y="235" font-family="sans-serif" font-size="24" font-weight="bold" fill="#111111">TAN ZHENG YANG</text>
    <text x="280" y="325" font-family="sans-serif" font-size="18" font-weight="bold" fill="#111111">NO 10 JALAN AMPANG</text>
  </svg>`);
  const backSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="856" height="540">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <text x="280" y="290" font-family="monospace" font-size="26" font-weight="bold" fill="#111111">900101-14-5678-01-02</text>
  </svg>`);
  const front = new Uint8Array(await sharp(frontSvg).png().toBuffer());
  const back = new Uint8Array(await sharp(backSvg).png().toBuffer());
  const result = await extractKycFieldsInNode({
    documentType: 'national_id',
    front: { mimeType: 'image/png', bytes: front },
    back: { mimeType: 'image/png', bytes: back },
  }, 15000);
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.fields.unreadable).toBe(false);
    expect(result.fields.documentNumber).toBe('900101145678');
    expect(result.fields.holderName).toBe('TAN ZHENG YANG');
  }
}, 20000);

it('reports a safe failure and does not leak secrets when a worker thread rejects', async () => {
  vi.stubEnv('KYC_NODE_OCR_EXECUTION', 'worker-thread');
  const root = await mkdtemp(resolve(tmpdir(), 'kyc-worker-fatal-'));
  const runtime = resolve(root, 'lib/kyc/runtime');
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await mkdir(runtime, { recursive: true });
    const source = await readFile(resolve('lib/kyc/runtime/tesseract-process.cjs'), 'utf8');
    const fatalSource = source.replace("reportPhase('runtime_load');", "reportPhase('worker_initialize'); Promise.reject(new Error('private raw error')); await new Promise(() => {});");
    expect(fatalSource).not.toBe(source);
    await writeFile(resolve(runtime, 'tesseract-process.cjs'), fatalSource);
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    let pending: ReturnType<typeof extractKycFieldsInNode>;
    try { pending = extractKycFieldsInNode({ documentType: 'national_id', front: image, back: image }, 2000); }
    finally { cwd.mockRestore(); }

    expect(await pending).toEqual({ ok: false, failureCode: 'service_unavailable', retryable: true, failureStage: 'worker_initialize', failureReason: 'unknown' });
    expect(JSON.stringify(warning.mock.calls)).not.toContain('private raw error');
    expect(warning.mock.calls[0]?.[1]).toMatchObject({ executionMode: 'worker-thread', failureStage: 'worker_initialize', failureReason: 'unknown', received: true, spawned: true, childStartedAck: true, sendStatus: 'sent', exitCode: 0, signal: null });
  } finally {
    warning.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 10000);
