// Classic worker: the WASM loader uses importScripts. Process one frame at a time.
const TASKS_VISION_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

let tracker;

async function initialize() {
  const { HandLandmarker } = await import(
    `${TASKS_VISION_CDN}/vision_bundle.mjs`
  );
  // MediaPipe's internal Safari UA check misidentifies iOS/iPadOS Chrome (CriOS)
  // and tries document.createElement('canvas') inside the worker unless canvas is passed.
  const canvas =
    typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : undefined;
  return HandLandmarker.createFromOptions(
    {
      wasmLoaderPath: `${TASKS_VISION_CDN}/wasm/vision_wasm_internal.js`,
      wasmBinaryPath: `${TASKS_VISION_CDN}/wasm/vision_wasm_internal.wasm`,
    },
    {
      ...(canvas ? { canvas } : {}),
      baseOptions: {
        modelAssetPath: MODEL_URL,
        delegate: 'CPU',
      },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.38,
      minHandPresenceConfidence: 0.38,
      minTrackingConfidence: 0.42,
    },
  );
}

self.onmessage = async ({ data }) => {
  try {
    if (data.init) {
      tracker = await initialize();
      self.postMessage({ ready: true });
      return;
    }
    const { landmarks } = tracker.detectForVideo(data.frame, data.time);
    self.postMessage({ time: data.time, hands: landmarks });
  } catch (error) {
    self.postMessage({ error: String(error) });
  } finally {
    data.frame?.close();
  }
};
