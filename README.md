# Guitarvis

A live guitar mirror that draws fingertip markers, motion trails and strum bursts over your webcam feed. An optional microphone helps confirm a strum when the picking motion is small.

## Run locally

You'll need Python 3.10 or newer and a recent desktop Chrome or Edge with WebGL 2. No Node.js, package manager, API key or Python packages are needed.

```sh
python serve.py
```

Open [127.0.0.1:8765](http://127.0.0.1:8765/) in your browser. Use `--port 9000` to change the port. Press Ctrl+C in the terminal to stop the server.

The first run downloads the pinned [MediaPipe Tasks Vision](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.22-rc.20250304) files and Google's [Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) model. The launcher checks their hashes and caches them in `web/vendor/`, which Git ignores. Use `python serve.py --prepare-only` to cache them ahead of time. Once cached, you can run offline. The server only listens on loopback and serves the `web/` directory.

## Play

1. Choose **Start camera** and frame both hands. Set the picking side as you see it in the mirrored preview. Mint marks your picking hand, orange marks the fretting hand.
2. Strum across the strings. Enable the mic separately if you want to combine the sound of the attack with your movement. Audio alone cannot trigger a burst.
3. Optionally select **Mark neck** and click the center of the nut, then the 12th fret wire. Hold the guitar steady and approximately parallel to the camera. Recalibrate if you move it.
4. To compare chord shapes, give each shape a name and hold it through the countdown. Save at least two distinct examples. The app compares fingertip positions, not the notes being played. It can't tell whether you actually pressed a string.

Camera frames and microphone samples stay in your browser. The app doesn't record, upload or play back your input. Stopping the camera or hiding the tab releases both devices and clears the learned shapes.

## GitHub Pages

In **Settings → Pages**, choose **GitHub Actions**. Once the workflow is on the default branch, open **Actions → Publish Guitarvis to Pages → Run workflow**. This is a manual deployment, not a push trigger. It fetches the verified assets and publishes only the contents of `web/`. The Python server is for local development only.

The app uses relative paths. It works at a project URL such as `/guitarvis/` and at `/` on a custom domain configured for this repository. Set the custom domain in Pages settings, configure DNS following [GitHub's guide](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site), and enable **Enforce HTTPS** once the certificate is ready. Camera and microphone access require a secure context.

## Development

- `web/app.js`: camera and mic controls, frame scheduling and Canvas 2D animation.
- `web/tracker.js`: MediaPipe hand tracking in a Web Worker, one frame at a time.
- `web/signal.js`: picking motion, audio attacks, timing, fret projection and chord-shape matching.
- `serve.py`: first-run asset preparation and a local static server.

Run `python smoke.py` to check the signal logic, start the hand model in a headless browser and exercise the controls using synthetic inputs. Use `--browser` to supply a Chromium executable. This tests integration, not tracking accuracy on a real guitar.

Strum detection is approximate. Occlusion, motion blur and low frame rates can cause missed or extra bursts. The app doesn't recognize songs.
