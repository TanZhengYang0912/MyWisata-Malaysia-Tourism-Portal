"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, RefreshCw, Square, Video } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  classifyCameraError,
  isCameraOperationCurrent,
  stopCameraStream,
} from "@/lib/kyc/document-capture";
import {
  KYC_LIVENESS_DEFAULT_MAX_BYTES,
  KYC_LIVENESS_MIN_DURATION_MS,
  KYC_LIVENESS_RECORDING_DURATION_MS,
  KYC_LIVENESS_VIDEO_BITRATE_BPS,
  normalizeKycLivenessMime,
  pickSupportedRecorderMimeType,
} from "@/lib/kyc/liveness-policy";
import type { KycLivenessPromptStep } from "@/lib/kyc/types";

export type VerifiedLivenessChallenge = {
  challengeId: string;
  promptSteps: KycLivenessPromptStep[];
  durationMs: number;
  byteSize: number;
};

type ChallengeState = {
  challengeId: string;
  promptSteps: KycLivenessPromptStep[];
  expiresAt: string;
  maxBytes: number;
  recommendedDurationMs: number;
};

type RecorderError =
  | "unsupported"
  | "permission_denied"
  | "not_found"
  | "startup_failed"
  | "challenge_failed"
  | "recording_failed"
  | "too_short"
  | "too_large"
  | "upload_failed"
  | "rate_limited"
  | "challenge_expired"
  | "already_submitted";

/** Server answers a person can act on; everything else keeps the general message. */
const SERVER_ERRORS: Partial<Record<string, RecorderError>> = {
  RATE_LIMITED: "rate_limited",
  ACTIVE_SUBMISSION_EXISTS: "already_submitted",
  LIVENESS_CHALLENGE_EXPIRED: "challenge_expired",
  LIVENESS_CHALLENGE_USED: "challenge_expired",
  LIVENESS_CHALLENGE_NOT_FOUND: "challenge_expired",
  VIDEO_TOO_LARGE: "too_large",
  INVALID_VIDEO_DURATION: "too_short",
};

export function KycLivenessRecorderDialog({
  open,
  onOpenChange,
  onVerified,
  onChallengeIssued,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  onVerified(result: VerifiedLivenessChallenge): void;
  onChallengeIssued?(challengeId: string): void;
}) {
  const { t } = useTranslation("customer");
  const liveVideoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const previewUrlRef = useRef<string | null>(null);
  const recordStartRef = useRef<number>(0);
  const autoStopTimerRef = useRef<number | null>(null);
  const tickTimerRef = useRef<number | null>(null);
  const requestRef = useRef(0);
  const openRef = useRef(open);
  const onChallengeIssuedRef = useRef(onChallengeIssued);

  const [cameraReady, setCameraReady] = useState(false);
  const [challengeLoading, setChallengeLoading] = useState(false);
  const [challenge, setChallenge] = useState<ChallengeState | null>(null);
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<{ blob: Blob; durationMs: number; mimeType: string } | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<RecorderError | null>(null);

  const clearTimers = useCallback(() => {
    if (autoStopTimerRef.current !== null) {
      window.clearTimeout(autoStopTimerRef.current);
      autoStopTimerRef.current = null;
    }
    if (tickTimerRef.current !== null) {
      window.clearInterval(tickTimerRef.current);
      tickTimerRef.current = null;
    }
  }, []);

  const clearPreview = useCallback(() => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPreviewUrl(null);
    setRecordedBlob(null);
    setElapsedMs(0);
  }, []);

  const stopAll = useCallback(() => {
    clearTimers();
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== "inactive") {
      try { recorder.stop(); } catch { /* Ignore cleanup stop errors. */ }
    }
    setRecording(false);
    stopCameraStream(streamRef.current);
    streamRef.current = null;
    if (liveVideoRef.current) liveVideoRef.current.srcObject = null;
    setCameraReady(false);
  }, [clearTimers]);

  const loadChallenge = useCallback(async (forceNew = false, options?: { preserveError?: boolean }) => {
    setChallengeLoading(true);
    if (!options?.preserveError) {
      setError(null);
    }
    try {
      const response = await fetch("/api/kyc/liveness/challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceNew }),
        cache: "no-store",
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.data?.challengeId || !Array.isArray(body.data?.promptSteps)) {
        setError(SERVER_ERRORS[body.error?.code] ?? "challenge_failed");
        setChallenge(null);
        return;
      }
      onChallengeIssuedRef.current?.(body.data.challengeId);
      setChallenge({
        challengeId: body.data.challengeId,
        promptSteps: body.data.promptSteps as KycLivenessPromptStep[],
        expiresAt: body.data.expiresAt,
        maxBytes: typeof body.data.limits?.maxBytes === "number"
          ? body.data.limits.maxBytes
          : KYC_LIVENESS_DEFAULT_MAX_BYTES,
        recommendedDurationMs: typeof body.data.limits?.recommendedDurationMs === "number"
          ? body.data.limits.recommendedDurationMs
          : KYC_LIVENESS_RECORDING_DURATION_MS,
      });
    } catch {
      setError("challenge_failed");
      setChallenge(null);
    } finally {
      setChallengeLoading(false);
    }
  }, []);

  useEffect(() => { openRef.current = open; }, [open]);
  useEffect(() => { onChallengeIssuedRef.current = onChallengeIssued; }, [onChallengeIssued]);

  useEffect(() => {
    if (!open) return;
    const id = ++requestRef.current;
    let active = true;
    (async () => {
      await loadChallenge(false);
      if (!active || !isCameraOperationCurrent(id, requestRef.current, openRef.current)) return;
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        setError("unsupported");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "user" },
            width: { ideal: 640, max: 854 },
            height: { ideal: 480, max: 480 },
            frameRate: { ideal: 24, max: 30 },
          },
        });
        if (!active || !isCameraOperationCurrent(id, requestRef.current, openRef.current)) {
          stopCameraStream(stream);
          return;
        }
        const video = liveVideoRef.current;
        if (!video) {
          stopCameraStream(stream);
          setError("startup_failed");
          return;
        }
        streamRef.current = stream;
        video.srcObject = stream;
        await video.play();
        if (!active || !isCameraOperationCurrent(id, requestRef.current, openRef.current)) {
          stopAll();
          return;
        }
        setCameraReady(true);
      } catch (cause) {
        if (active && isCameraOperationCurrent(id, requestRef.current, openRef.current)) {
          setError(classifyCameraError(cause) as RecorderError);
        }
      }
    })();
    return () => {
      active = false;
      requestRef.current += 1;
      stopAll();
    };
  }, [open, loadChallenge, stopAll]);

  useEffect(() => () => {
    requestRef.current += 1;
    stopAll();
    clearPreview();
  }, [stopAll, clearPreview]);

  function startRecording() {
    const stream = streamRef.current;
    if (!stream || !challenge || recording) return;
    setError(null);
    clearPreview();
    chunksRef.current = [];
    const chosenMime = pickSupportedRecorderMimeType(
      typeof MediaRecorder.isTypeSupported === "function"
        ? (mime) => MediaRecorder.isTypeSupported(mime)
        : undefined,
    );
    try {
      const options: MediaRecorderOptions = {
        videoBitsPerSecond: KYC_LIVENESS_VIDEO_BITRATE_BPS,
        ...(chosenMime ? { mimeType: chosenMime } : {}),
      };
      const recorder = new MediaRecorder(stream, options);
      recorderRef.current = recorder;
      recordStartRef.current = performance.now();

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        clearTimers();
        setRecording(false);
        setError("recording_failed");
      };
      recorder.onstop = () => {
        clearTimers();
        setRecording(false);
        const durationMs = Math.round(performance.now() - recordStartRef.current);
        const rawType = recorder.mimeType || chosenMime || "video/webm";
        const normalizedMime = normalizeKycLivenessMime(rawType);
        const blob = new Blob(chunksRef.current, { type: normalizedMime ?? rawType });
        chunksRef.current = [];
        if (durationMs < KYC_LIVENESS_MIN_DURATION_MS) {
          setError("too_short");
          return;
        }
        if (blob.size <= 0 || !normalizedMime) {
          setError("recording_failed");
          return;
        }
        if (blob.size > challenge.maxBytes) {
          setError("too_large");
          return;
        }
        const url = URL.createObjectURL(blob);
        previewUrlRef.current = url;
        setPreviewUrl(url);
        setRecordedBlob({ blob, durationMs, mimeType: normalizedMime });
      };

      recorder.start(250);
      setRecording(true);
      setElapsedMs(0);
      tickTimerRef.current = window.setInterval(() => {
        setElapsedMs(Math.round(performance.now() - recordStartRef.current));
      }, 200);
      autoStopTimerRef.current = window.setTimeout(() => {
        if (recorderRef.current && recorderRef.current.state === "recording") {
          recorderRef.current.stop();
        }
      }, challenge.recommendedDurationMs);
    } catch {
      setError("recording_failed");
    }
  }

  function stopRecording() {
    if (recorderRef.current && recorderRef.current.state === "recording") {
      recorderRef.current.stop();
    }
  }

  async function uploadRecording() {
    if (!challenge || !recordedBlob || uploading) return;
    setUploading(true);
    setError(null);
    try {
      const extension = recordedBlob.mimeType === "video/mp4" ? "mp4" : "webm";
      const file = new File([recordedBlob.blob], `liveness.${extension}`, { type: recordedBlob.mimeType });
      const formData = new FormData();
      formData.append("challengeId", challenge.challengeId);
      formData.append("durationMs", String(recordedBlob.durationMs));
      formData.append("videoFile", file);

      const response = await fetch("/api/kyc/liveness/upload", {
        method: "POST",
        body: formData,
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.data?.challengeId) {
        const reason = SERVER_ERRORS[body.error?.code] ?? "upload_failed";
        setError(reason);
        if (reason === "challenge_expired") {
          clearPreview();
          void loadChallenge(true, { preserveError: true });
        }
        return;
      }

      const verified: VerifiedLivenessChallenge = {
        challengeId: body.data.challengeId,
        promptSteps: challenge.promptSteps,
        durationMs: recordedBlob.durationMs,
        byteSize: recordedBlob.blob.size,
      };
      requestRef.current += 1;
      stopAll();
      clearPreview();
      onVerified(verified);
      onOpenChange(false);
    } catch {
      setError("upload_failed");
    } finally {
      setUploading(false);
    }
  }

  function retake() {
    clearPreview();
    setError(null);
    void liveVideoRef.current?.play().catch(() => undefined);
  }

  const seconds = Math.min(
    Math.ceil((challenge?.recommendedDurationMs ?? KYC_LIVENESS_RECORDING_DURATION_MS) / 1000),
    Math.floor(elapsedMs / 1000),
  );
  const maxSeconds = Math.ceil((challenge?.recommendedDurationMs ?? KYC_LIVENESS_RECORDING_DURATION_MS) / 1000);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          requestRef.current += 1;
          stopAll();
          clearPreview();
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("ui.kyc.liveness.dialogTitle")}</DialogTitle>
          <DialogDescription>{t("ui.kyc.liveness.dialogGuide")}</DialogDescription>
        </DialogHeader>

        {challenge && (
          <ol className="grid gap-2 sm:grid-cols-2" aria-label={t("ui.kyc.liveness.stepsLabel")}>
            {challenge.promptSteps.map((step, index) => (
              <li
                key={`${step.type}-${index}`}
                className="flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-sm font-semibold text-foreground"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                  {index + 1}
                </span>
                <span>
                  {step.type === "turn_head"
                    ? t(`ui.kyc.liveness.stepTurnHead.${step.direction}`)
                    : t("ui.kyc.liveness.stepShowFingers", { count: step.count })}
                </span>
              </li>
            ))}
          </ol>
        )}

        <div className="relative mx-auto aspect-[4/3] w-full max-h-[50vh] overflow-hidden rounded-xl bg-black">
          <video
            ref={liveVideoRef}
            autoPlay
            muted
            playsInline
            className={`absolute inset-0 h-full w-full object-cover ${previewUrl ? "hidden" : ""}`}
          />
          {previewUrl && (
            <video
              src={previewUrl}
              controls
              muted
              playsInline
              className="absolute inset-0 h-full w-full object-contain"
            />
          )}
          {cameraReady && !previewUrl && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-[10%] inset-x-[24%] rounded-full border-2 border-dashed border-white/75"
            />
          )}
          {recording && (
            <div
              role="status"
              className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-destructive px-3 py-1 text-xs font-semibold text-destructive-foreground"
            >
              <span className="h-2 w-2 rounded-full bg-current" />
              {t("ui.kyc.recordingSeconds", { seconds, maxSeconds })}
            </div>
          )}
          {(!cameraReady || challengeLoading) && !error && !previewUrl && (
            <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-white">
              <Loader2 size={16} className="animate-spin" />
              {t("ui.kyc.cameraStarting")}
            </div>
          )}
          {error && (error === "unsupported" || error === "permission_denied" || error === "not_found" || error === "startup_failed") && (
            <div role="alert" className="absolute inset-0 flex items-center justify-center bg-black/80 p-6 text-center text-sm text-white">
              {t(`ui.kyc.liveness.errors.${error}`)}
            </div>
          )}
        </div>

        {error && !["unsupported", "permission_denied", "not_found", "startup_failed"].includes(error) && (
          <p role="alert" className="text-xs text-destructive">
            {t(`ui.kyc.liveness.errors.${error}`)}
          </p>
        )}

        <DialogFooter className="sm:justify-between">
          {recordedBlob ? (
            <>
              <Button type="button" variant="outline" disabled={uploading} onClick={retake}>
                <RefreshCw size={15} /> {t("ui.kyc.liveness.retake")}
              </Button>
              <Button type="button" disabled={uploading} onClick={() => void uploadRecording()}>
                {uploading ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                {uploading ? t("ui.kyc.liveness.uploading") : t("ui.kyc.liveness.useVideo")}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={recording || challengeLoading}
                onClick={() => void loadChallenge(true)}
              >
                <RefreshCw size={15} /> {t("ui.kyc.liveness.newChallenge")}
              </Button>
              {recording ? (
                <Button
                  type="button"
                  variant="destructive"
                  disabled={elapsedMs < KYC_LIVENESS_MIN_DURATION_MS}
                  onClick={stopRecording}
                >
                  <Square size={15} /> {t("ui.kyc.liveness.stopRecording")}
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled={!cameraReady || !challenge || challengeLoading}
                  onClick={startRecording}
                >
                  <Video size={15} /> {t("ui.kyc.liveness.startRecording")}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
