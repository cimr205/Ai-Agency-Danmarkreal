// A few still frames from a video, taken in the browser so Claude can see what
// the clip shows without the file being processed on a server. Sound is not read.

/** Evenly spaced times, each in the middle of its slice, so the black first and last frames are avoided. */
export function frameTimes(duration: number, count = 6): number[] {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  return Array.from({ length: count }, (_, i) => (duration * (i + 0.5)) / count);
}

const MAX_SIDE = 896;

function once(video: HTMLVideoElement, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (error?: Error) => {
      clearTimeout(timer);
      video.removeEventListener(event, ok);
      video.removeEventListener('error', fail);
      if (error) reject(error); else resolve();
    };
    const ok = () => done();
    const fail = () => done(new Error('The video cannot be read in this browser'));
    const timer = setTimeout(fail, 10_000);
    video.addEventListener(event, ok);
    video.addEventListener('error', fail);
  });
}

/** Base64 JPEG frames without the data-URL prefix. Throws when the browser cannot decode the video. */
export async function extractFrames(file: File, count = 6): Promise<string[]> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    const loaded = once(video, 'loadeddata');
    video.src = url;
    await loaded;
    const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext('2d');
    if (!context || !canvas.width || !canvas.height) throw new Error('The video has no picture');
    const frames: string[] = [];
    for (const time of frameTimes(video.duration, count)) {
      const seeked = once(video, 'seeked');
      video.currentTime = time;
      await seeked;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push(canvas.toDataURL('image/jpeg', 0.7).split(',')[1]);
    }
    if (!frames.length) throw new Error('The video has no readable length');
    return frames;
  } finally {
    URL.revokeObjectURL(url);
  }
}
