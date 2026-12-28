/**
 * Converts a recorded browser MediaRecorder Blob (webm/ogg/mp4) into
 * clean 16kHz mono 16-bit PCM WAV so Sarvam Saaras v4 accepts it across all browsers.
 * Always closes AudioContext cleanly and maps fallback MIME types to accurate filenames.
 */

export function getAudioFilenameForMime(mimeType: string, fallbackName?: string): string {
  const base = (mimeType || "").split(";")[0].trim().toLowerCase();
  const extByMime: Record<string, string> = {
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/wave": ".wav",
    "audio/webm": ".webm",
    "video/webm": ".webm",
    "audio/ogg": ".ogg",
    "audio/opus": ".opus",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/m4a": ".m4a",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/aac": ".aac",
    "audio/flac": ".flac",
  };
  const ext = extByMime[base];
  if (ext) {
    if (fallbackName && fallbackName.toLowerCase().endsWith(ext)) {
      return fallbackName;
    }
    return `voice-note${ext}`;
  }
  return fallbackName || "voice-note.webm";
}

export async function convertBlobToWav(
  blob: Blob
): Promise<{ blob: Blob; filename: string; converted: boolean }> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  if (!AudioCtx) {
    return {
      blob,
      filename: getAudioFilenameForMime(blob.type),
      converted: false,
    };
  }

  let audioCtx: AudioContext | null = null;
  try {
    const arrayBuffer = await blob.arrayBuffer();
    audioCtx = new AudioCtx();
    const decoded = await audioCtx.decodeAudioData(arrayBuffer);

    const targetSampleRate = 16000;
    const offlineCtx = new OfflineAudioContext(
      1,
      Math.max(1, Math.ceil(decoded.duration * targetSampleRate)),
      targetSampleRate
    );

    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(offlineCtx.destination);
    source.start(0);

    const rendered = await offlineCtx.startRendering();
    const samples = rendered.getChannelData(0);
    const wavBuffer = encodePcmWav(samples, targetSampleRate);
    return {
      blob: new Blob([wavBuffer], { type: "audio/wav" }),
      filename: "voice-log.wav",
      converted: true,
    };
  } catch {
    // Preserve accurate file extension matching original blob MIME type
    return {
      blob,
      filename: getAudioFilenameForMime(blob.type),
      converted: false,
    };
  } finally {
    if (audioCtx) {
      audioCtx.close().catch(() => {});
    }
  }
}

function encodePcmWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return buffer;
}

function writeString(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}
