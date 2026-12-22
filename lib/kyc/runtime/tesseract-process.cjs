/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';
const path = require('node:path');
const { isMainThread, parentPort } = require('node:worker_threads');
const isWorkerThread = !isMainThread && parentPort !== null;
let workerPortOpen = isWorkerThread;
let exiting = false;
function isChannelConnected() {
  return isWorkerThread ? workerPortOpen : Boolean(process.connected);
}
function sendChannel(payload, onSent) {
  if (isWorkerThread) {
    if (!workerPortOpen) {
      if (onSent) onSent(new Error('channel_closed'));
      return;
    }
    try {
      parentPort.postMessage(payload);
      if (onSent) setImmediate(() => onSent(null));
    } catch (error) {
      if (onSent) onSent(error);
    }
    return;
  }
  if (!process.connected) {
    if (onSent) onSent(new Error('channel_closed'));
    return;
  }
  try { process.send(payload, onSent); }
  catch (error) { if (onSent) onSent(error); }
}
function exitRuntime(code) {
  if (exiting) return;
  exiting = true;
  if (isWorkerThread) {
    workerPortOpen = false;
    try { parentPort.close(); } catch {}
  }
  process.exit(code);
}
function classifyFailure(error) {
  try { return require('./tesseract-diagnostics.cjs').classifyTesseractFailure(error); }
  catch { return 'unknown'; }
}
function bridgeWorkerEvents(worker, reportPhase) {
  return require('./tesseract-diagnostics.cjs').bridgeTesseractWorkerEvents(worker, reportPhase);
}
// Register ownership before loading native libraries or model code.
if (isWorkerThread) {
  parentPort.once('close', () => {
    workerPortOpen = false;
    if (!exiting) process.exit(1);
  });
} else {
  process.once('disconnect', () => process.exit(1));
}
let watchdog = setTimeout(() => reportTermination('child_bootstrap', 'timeout', 'watchdog_timeout'), 2000);
let started = false;
let failureStage = 'message_validation';
let lastReportedStage;
let fatalReported = false;
function reportPhase(stage) {
  failureStage = stage;
  if (lastReportedStage === stage) return;
  lastReportedStage = stage;
  if (!isChannelConnected()) return;
  try { sendChannel({ kind: 'phase', stage }, () => {}); } catch {}
}
function reportFatalFailure(error) {
  if (!started || fatalReported || !isChannelConnected()) return exitRuntime(1);
  fatalReported = true;
  clearTimeout(watchdog);
  watchdog = setTimeout(() => exitRuntime(1), 2000);
  try {
    sendChannel({ ok: false, failureCode: 'service_unavailable', retryable: true, failureStage,
      failureReason: classifyFailure(error) }, (sendError) => {
      clearTimeout(watchdog);
      exitRuntime(sendError ? 1 : 0);
    });
  } catch { exitRuntime(1); }
}
function reportTermination(stage, failureCode, failureReason) {
  if (fatalReported || !isChannelConnected()) return exitRuntime(1);
  fatalReported = true;
  clearTimeout(watchdog);
  watchdog = setTimeout(() => exitRuntime(1), 250);
  try {
    sendChannel({ ok: false, failureCode, retryable: true, failureStage: stage, failureReason }, (sendError) => {
      clearTimeout(watchdog);
      exitRuntime(sendError ? 1 : 0);
    });
  } catch { exitRuntime(1); }
}
if (!isWorkerThread) {
  process.once('SIGTERM', () => reportTermination('child_terminated', 'service_unavailable', 'signal_termination'));
}
process.on('uncaughtException', reportFatalFailure);
process.on('unhandledRejection', reportFatalFailure);
const onIncomingMessage = async (message) => {
  if (started) return;
  started = true;
  if (isChannelConnected()) sendChannel({ kind: 'started' });
  reportPhase('message_validation');
  const send = (result) => {
    if (fatalReported || exiting) return;
    if (!isChannelConnected()) return exitRuntime(1);
    sendChannel(result, () => exitRuntime(0));
  };
  const fail = (failureCode, retryable = false, stage = failureStage) => send({ ok: false, failureCode, retryable, failureStage: stage });
  try {
    if (!message || !Number.isSafeInteger(message.timeoutMs) || message.timeoutMs < 1 || message.timeoutMs > 20000) return fail('configuration', false, 'message_validation');
    clearTimeout(watchdog);
    watchdog = setTimeout(() => reportTermination(failureStage, 'timeout', 'watchdog_timeout'), message.timeoutMs);
    reportPhase('runtime_load');
    const { disableNetwork, modelManifest, codes } = require('./tesseract-worker.cjs');
    disableNetwork();
    const sharp = require('sharp');
    if (isWorkerThread) {
      // Bound libvips cache and threadpool when sharing the Next.js server process.
      sharp.cache(false);
      sharp.concurrency(1);
    }
    const { toOcrLines, toOcrLayoutV1, extractKycFields, passportFieldRegions } = require('./ocr-fields.cjs');
    reportPhase('image_decode');
    const runStartedAt = performance.now();
    const formats = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };
    const images = [];
    if (!['national_id', 'passport', 'driving_license'].includes(message.documentType)) return fail('evidence_invalid');
    const requiredSides = message.documentType === 'passport' ? ['front'] : ['front', 'back'];
    const TARGET_MIN_LONG_SIDE = 1600;
    const MAX_UPSCALED_PIXELS = 6_000_000;
    try {
      for (const sideName of requiredSides) {
        const side = message[sideName];
        if (!side || !formats[side.mimeType] || !(side.bytes instanceof Uint8Array) || !side.bytes.length || side.bytes.length > 5 * 1024 * 1024) return fail('evidence_invalid');
        const decoder = sharp(Buffer.from(side.bytes), { limitInputPixels: 20000000, animated: false });
        const meta = await decoder.metadata();
        if (meta.format !== formats[side.mimeType] || (meta.pages ?? 1) !== 1 || !meta.width || !meta.height || meta.width * meta.height > 20000000) return fail('evidence_invalid');
        const rotated = await decoder.rotate().png().toBuffer({ resolveWithObject: true });
        const longSide = Math.max(rotated.info.width, rotated.info.height);
        if (longSide > 0 && longSide < TARGET_MIN_LONG_SIDE) {
          const maxScaleByPixels = Math.sqrt(MAX_UPSCALED_PIXELS / Math.max(1, rotated.info.width * rotated.info.height));
          const scale = Math.min(4, TARGET_MIN_LONG_SIDE / longSide, maxScaleByPixels);
          if (scale > 1.05) {
            images.push(await sharp(rotated.data).resize({
              width: Math.max(1, Math.round(rotated.info.width * scale)),
              height: Math.max(1, Math.round(rotated.info.height * scale)),
              kernel: sharp.kernel.lanczos3,
              fit: 'fill',
            }).png().toBuffer());
            continue;
          }
        }
        images.push(rotated.data);
      }
    } catch { return fail('evidence_invalid'); }
    let worker, manifest;
    const begin = performance.now();
    try {
      reportPhase('model_manifest');
      manifest = await modelManifest();
    } catch { return fail('configuration', false, 'model_manifest'); }
    try {
      reportPhase('worker_initialize');
      const tesseractRoot = path.dirname(require.resolve('tesseract.js/package.json'));
      const nodeAdapter = require(path.join(tesseractRoot, 'src/worker/node'));
      const spawnWorker = nodeAdapter.spawnWorker;
      nodeAdapter.spawnWorker = (options) => bridgeWorkerEvents(spawnWorker(options), reportPhase);
      const { createWorker, PSM } = require('tesseract.js');
      const { createTesseractInitializationReporter } = require('./tesseract-diagnostics.cjs');
      const diagnostics = createTesseractInitializationReporter(reportPhase);
      diagnostics.begin();
      try {
        worker = await createWorker(message.documentType === 'passport' ? codes : ['eng'], 1, {
          workerPath: require.resolve('./tesseract-worker.cjs'),
          langPath: __dirname,
          cacheMethod: 'none',
          gzip: true,
          logging: false,
          logger: diagnostics.onProgress,
          errorHandler: diagnostics.onError,
        });
        reportPhase('worker_set_parameters');
        await worker.setParameters({
          tessedit_pageseg_mode: PSM.AUTO,
          user_defined_dpi: '300',
          ...(message.documentType === 'national_id'
            ? { tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .,'-/@:" }
            : {}),
        });
      } finally { diagnostics.finish(); }
    } catch (error) { return send({ ok: false, failureCode: 'configuration', retryable: false, failureStage,
      failureReason: classifyFailure(error) }); }
    const initializationMs = performance.now() - begin;
    let sides;
    let recognitionPasses = 0;
    const primaryBuffers = [];
    const shouldZeroPrimaryBuffers = message.documentType === 'national_id';
    try {
      if (shouldZeroPrimaryBuffers) {
        for (const imageBuffer of images) {
          const metadata = await sharp(imageBuffer).metadata();
          const pipeline = sharp(imageBuffer).flatten({ background: '#ffffff' });
          const channelPrepared = (metadata.channels ?? 0) >= 3
            ? pipeline.extractChannel('blue')
            : pipeline.grayscale();
          primaryBuffers.push(await channelPrepared.linear(1.5, 0).png().toBuffer());
        }
      } else {
        primaryBuffers.push(...images);
      }
      reportPhase('recognition_front');
      const data = (await worker.recognize(primaryBuffers[0], {}, { text: false, blocks: true })).data;
      recognitionPasses += 1;
      const front = toOcrLines(data);
      const frontLayout = toOcrLayoutV1(data, await sharp(primaryBuffers[0]).metadata());
      reportPhase('recognition_back');
      const back = requiredSides.includes('back')
        ? toOcrLines((await worker.recognize(primaryBuffers[1], {}, { text: false, blocks: true })).data)
        : [];
      if (requiredSides.includes('back')) recognitionPasses += 1;
      sides = { front, back, ...(frontLayout ? { frontLayout } : {}) };
    } catch (error) {
      return fail(error instanceof Error && error.message === 'invalid_response' ? 'invalid_response' : 'service_unavailable', !(error instanceof Error && error.message === 'invalid_response'), failureStage);
    } finally {
      if (shouldZeroPrimaryBuffers) {
        for (const buffer of primaryBuffers) {
          buffer.fill(0);
        }
      }
    }
    let fields = extractKycFields(sides, message.documentType);
    if (message.documentType !== 'passport'
      && (fields.unreadable || !fields.documentNumber || !fields.holderName)
      && (performance.now() - runStartedAt) < message.timeoutMs * 0.65) {
      const enhancedBuffers = [];
      try {
        for (const imageBuffer of images) {
          enhancedBuffers.push(await sharp(imageBuffer).grayscale().normalize().sharpen({ sigma: 1.0 }).png().toBuffer());
        }
        reportPhase('recognition_front');
        const enhancedFrontData = (await worker.recognize(enhancedBuffers[0], {}, { text: false, blocks: true })).data;
        const enhancedFront = toOcrLines(enhancedFrontData);
        const enhancedFrontLayout = toOcrLayoutV1(enhancedFrontData, await sharp(enhancedBuffers[0]).metadata());
        recognitionPasses += 1;
        reportPhase('recognition_back');
        const enhancedBack = enhancedBuffers[1]
          ? toOcrLines((await worker.recognize(enhancedBuffers[1], {}, { text: false, blocks: true })).data)
          : [];
        if (enhancedBuffers[1]) recognitionPasses += 1;
        const enhancedFields = extractKycFields({ front: enhancedFront, back: enhancedBack, ...(enhancedFrontLayout ? { frontLayout: enhancedFrontLayout } : {}) }, message.documentType);
        const fieldScore = (item) => (item.documentNumber ? 2 : 0) + (item.holderName ? 1 : 0) + (item.unreadable ? 0 : 1);
        if (fieldScore(enhancedFields) > fieldScore(fields)
          || (fieldScore(enhancedFields) === fieldScore(fields) && (enhancedFields.confidence ?? 0) > (fields.confidence ?? 0))) {
          fields = enhancedFields;
        } else if (!fields.holderName && enhancedFields.holderName) {
          fields = { ...fields, holderName: enhancedFields.holderName, unreadable: false };
        } else if (!fields.documentNumber && enhancedFields.documentNumber) {
          fields = { ...fields, documentNumber: enhancedFields.documentNumber, unreadable: false };
        }
      } catch {
        // Keep the primary recognition result when the contrast fallback cannot complete.
      } finally {
        for (const buffer of enhancedBuffers) buffer.fill(0);
      }
    }
    if (message.documentType === 'passport' && sides.frontLayout && fields.visualMissingFields?.length) {
      reportPhase('passport_recovery');
      const regions = passportFieldRegions(sides.frontLayout, fields.visualMissingFields);
      if (regions.length) {
        await worker.reinitialize('eng', 1);
        await worker.setParameters({ tessedit_pageseg_mode: 7, user_defined_dpi: '300' });
        for (const { bbox } of regions) {
          const crop = await sharp(images[0]).extract({ left: bbox.x0, top: bbox.y0, width: bbox.x1-bbox.x0, height: bbox.y1-bbox.y0 })
            .resize({ width: Math.min(2400, (bbox.x1-bbox.x0)*3) }).png().toBuffer();
          try {
            const meta = await sharp(crop).metadata();
            const data = (await worker.recognize(crop, {}, { text: false, blocks: true })).data;
            recognitionPasses += 1;
            const layout = toOcrLayoutV1(data, meta);
            const sx = (bbox.x1-bbox.x0)/layout.width, sy = (bbox.y1-bbox.y0)/layout.height;
            const transform = (box) => ({ x0: bbox.x0+box.x0*sx, y0: bbox.y0+box.y0*sy, x1: bbox.x0+box.x1*sx, y1: bbox.y0+box.y1*sy });
            for (const line of layout.lines) sides.frontLayout.lines.push({ ...line, bbox: transform(line.bbox),
              ...(line.words ? { words: line.words.map((word)=>({...word,bbox:transform(word.bbox)})) } : {}) });
          } finally { crop.fill(0); }
        }
        fields = extractKycFields(sides, message.documentType);
      }
    }
    reportPhase('unexpected_child_error');
    send({ ok: true, fields, metrics: { initializationMs, recognitionPasses, childRssBytes: process.memoryUsage().rss, cpu: process.cpuUsage(), manifest } });
    // process.exit after channel flush ends the worker as well. A terminate Promise
    // alone does not prove that the underlying native thread has stopped.
  } catch { fail('service_unavailable', true, failureStage); }
};
if (isWorkerThread) {
  parentPort.once('message', onIncomingMessage);
} else {
  process.on('message', onIncomingMessage);
}
