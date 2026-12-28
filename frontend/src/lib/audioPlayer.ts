/**
 * Global single-speaker audio coordinator so Q&A playback (HeroStage) and
 * Voice Coach playback (BentoInsights) never speak simultaneously.
 */

type StopCallback = () => void;

let activeOwner: string | null = null;
let activeStopper: StopCallback | null = null;

export function claimAudioChannel(owner: string, stopCurrent: StopCallback): void {
  if (activeStopper && activeOwner !== owner) {
    try {
      activeStopper();
    } catch {
      // Ignore cleanup failures from previous player
    }
  }
  activeOwner = owner;
  activeStopper = stopCurrent;
}

export function releaseAudioChannel(owner: string): void {
  if (activeOwner === owner) {
    activeOwner = null;
    activeStopper = null;
  }
}

export function stopAllActiveAudio(): void {
  if (activeStopper) {
    const fn = activeStopper;
    activeOwner = null;
    activeStopper = null;
    try {
      fn();
    } catch {
      // Ignore cleanup errors
    }
  }
}
