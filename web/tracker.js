// Classic worker: the WASM loader uses importScripts. Process one frame at a time.
let tracker;

async function initialize() {
  const { HandLandmarker } = await import('./vendor/vision_bundle.mjs');
  const asset = (file) => new URL(`vendor/${file}`, self.location.href).href;
  return HandLandmarker.createFromOptions(
    {
      wasmLoaderPath: asset('wasm/vision_wasm_internal.js'),
      wasmBinaryPath: asset('wasm/vision_wasm_internal.wasm'),
    },
    {
      baseOptions: {
        modelAssetPath: asset('hand_landmarker.task'),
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
