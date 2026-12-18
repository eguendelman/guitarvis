# Guitarvis

Visualize a guitar performance from a webcam or a local recording. Live and playback share the same fingertip, strum and comic effects. No sign-in, backend processing or media uploads.

## Run locally

Use Python 3.10+ and a recent desktop Chrome or Edge with WebGL 2. No Node.js or extra Python packages are needed for the web app.

```sh
python serve.py
```

Open [Guitarvis](http://127.0.0.1:8765/). Change the port with `--port 9000`. Press Ctrl+C to stop the local server. The first run retrieves pinned [MediaPipe Tasks Vision](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.22-rc.20250304) files and Google's [Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) model, verifies their hashes and caches them in `web/vendor/`. Use `python serve.py --prepare-only` to prefetch these assets for offline use. The server binds to loopback and serves only `web/`.

## Three ways to play

### [Live mirror](http://127.0.0.1:8765/live/)

1. Start the camera with both hands in view. Select the picking side **as shown in the mirror**. Mint marks the picking hand and orange the fretting hand in the Live view.
2. Switch between Live, Original, Guide and Comic while playing. The optional mic helps confirm attacks when hand motion is small; sound alone doesn't trigger bursts. No camera or microphone input is recorded or uploaded.
3. Optionally mark the nut and 12th fret wire along the neck centerline. Keep the guitar steady and face-on. Name and save at least two distinct shapes to compare the fingertips to those examples. Stop, hiding the tab, or recalibrating clears the examples. Hiding the tab also releases the camera and mic.

### [Player](http://127.0.0.1:8765/player/)

Drop a browser-playable recording and its JSON together, or open a video first and then add its JSON. H.264/AAC MP4 is a good starting point. **Original** shows the untouched video. **Guide** marks fingertips, strum direction, chord labels and any supplied fret targets. **Comic** adds a print shader, outlines, bursts and finger trails, with a Canvas fallback. Missing annotations don't prevent video playback.

Click a chord or strum tick to seek. Short ticks are upstrokes; tall ones are downstrokes. Space toggles playback and left/right step between annotation samples (nominal steps if no tracks). Select a hand for the magnified view. Switch between player and editor using the navigation in the same tab without reloading your recording.

### [Editor](http://127.0.0.1:8765/editor/)

1. Open a video with or without annotations. Set the picking side **as shown in the unmirrored recording**. Optionally mark the nut and the 12th fret on a paused frame. This replaces any moving neck and explicit targets with one stationary calibration. Undo restores the previous data.
2. Select **Find hands & strums**. The app samples the recording with a local hand model and estimates motion across the neck. Audio assistance uses nearby attacks when decoding is supported. Start with a short clip. Higher sampling rates can help with fast picking but take longer. Analysis replaces hand and strum tracks, not chord labels. Cancel keeps your previous work.
3. Pause at a chord change. Enter a name and optionally six frets from low E to high e (`x02210` or `x 0 2 2 1 0` for Am). Use spaces for double-digit frets. Set a chord at the playhead, or click an existing chord and set it again to replace it. Delete active removes the current chord. Add up/down events or delete the nearest strum.
4. Use **Move fingertips** to drag a marker on a tracked sample, or **Swap hands** to correct reversed roles for the whole clip. Hand outlines, targets and strum cues are separate from the landmarks. **Undo** reverses recent changes.
5. **Save JSON** downloads a companion file, not a video. Keep it with the recording. Reloading the page discards in-memory edits. To export a movie, use the [offline tools](tools/README.md).

**Limits:** Hand and strum detections are estimates. Occlusion, motion blur and missed frames can cause errors. The software does not infer individual string contact, pitches, chord names or songs automatically. Chords come from your labels or imported annotations. The browser uses an approximate stationary ruler; the offline extractor can track the calibrated neck with optical flow.

## Annotation format and offline tools

All components use [`guitarvis/1`](schema/annotations.schema.json). Times are seconds from video start, in strictly increasing order per array. Use timestamps, not sample numbers, for synchronization. Coordinates are `[x, y]` pixels in the original displayed frame, top-left origin, before any mirroring or CSS scaling. Each hand is `null` or has 21 `xy` points in MediaPipe order (wrist 0; tips 4, 8, 12, 16, 20), with optional `outline` polygons. `neck` uses `nut` and `twelfth` center points; per-frame calibration overrides the global one. Optional `targets` give exact overlay positions. `frets` uses -1 for muted and 0 for open. See the [synthetic example](examples/example.json). The player can also import `guitar-tracks/1` and export the fields used by Guitarvis as v1.

The [Python tools](tools/README.md) run independently of the browser. They extract a track file from video, optionally take a chord list, and render either a guide or a multi-panel comic with the soundtrack. They require FFmpeg and additional Python packages. Keep personal recordings, annotations and renders under `local/`, outside the website and ignored by Git. Never put private files in `web/` — its contents are published.

## TODO

- [ ] Reuse the live and playback effects for offline export. Render each frame in headless Chromium with the shared JavaScript, Canvas and WebGL code, then pipe the frames to FFmpeg and include the original soundtrack.

## Tests

`python smoke.py` runs headless Chrome or Edge against both the site root and a project subpath. It uses generated video and simulated devices, never the physical camera or mic. To exercise a short local MP4 and its annotations instead, run `python smoke.py --video local/take.mp4 --tracks local/take.json`. Use `--browser` to specify the browser executable. See [offline tests](tools/README.md) for the Python pipeline.

## GitHub Pages

Select **GitHub Actions** in Settings → Pages, then run **Publish Guitarvis to Pages** from the Actions tab. Deployment is manual. It downloads and verifies the model assets, then publishes the contents of `web/` only. No Python server runs on Pages. Relative URLs work under a project subpath or at the root of a custom domain. Follow [GitHub's custom domain instructions](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site) and enable HTTPS for camera and microphone access.
