// Classic worker: the WASM loader uses importScripts. Process one frame at a time.
const TASKS_VISION_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

let tracker;
let activeDelegate = 'CPU';
let handLandmarkerModule;

async function createTracker(delegate) {
  handLandmarkerModule ??= await import(`${TASKS_VISION_CDN}/vision_bundle.mjs`);
  const { HandLandmarker } = handLandmarkerModule;
  // Pass a fresh OffscreenCanvas per attempt to bypass MediaPipe's broken Safari/CriOS UA check
  // and avoid reusing a canvas whose context creation failed.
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
        delegate,
      },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.38,
      minHandPresenceConfidence: 0.38,
      minTrackingConfidence: 0.42,
    },
  );
}

async function initialize() {
  for (const delegate of ['GPU', 'CPU']) {
    try {
      const instance = await createTracker(delegate);
      activeDelegate = delegate;
      return instance;
    } catch (error) {
      if (delegate === 'CPU') throw error;
      console.warn('GPU delegate unavailable in worker, falling back to CPU:', error);
    }
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.init) {
      tracker = await initialize();
      self.postMessage({ ready: true, delegate: activeDelegate });
      return;
    }
    let result;
    try {
      result = tracker.detectForVideo(data.frame, data.time);
    } catch (error) {
      if (activeDelegate !== 'GPU') throw error;
      console.warn('GPU inference failed, switching to CPU delegate:', error);
      tracker?.close?.();
      tracker = await createTracker('CPU');
      activeDelegate = 'CPU';
      result = tracker.detectForVideo(data.frame, data.time);
    }
    self.postMessage({
      time: data.time,
      hands: result.landmarks,
      delegate: activeDelegate,
    });
  } catch (error) {
    self.postMessage({ error: String(error) });
  } finally {
    data.frame?.close();
  }
};
