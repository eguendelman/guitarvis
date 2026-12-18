# Guitarvis offline tools

Run from the project root in PowerShell with **64-bit Python 3.11 or 3.12** and `ffmpeg` / `ffprobe` on PATH (FFmpeg with libx264 and AAC). Setup needs public Python wheels; after that the tools use local files and the bundled MediaPipe Hands models. No server, account or runtime download is needed.

```powershell
python -m venv .venv
$py = '.\.venv\Scripts\python.exe'
& $py -m pip install -r tools/requirements.txt
& $py tools/extract.py take.mp4 take.json --chords changes.json --audio
& $py tools/render.py guide take.mp4 take.json guide.mp4
& $py tools/render.py comic take.mp4 take.json comic.mp4
& $py -B tools/test_tools.py -v
```

Use new output names in an existing directory. The tools refuse overwrites. Both commands accept `--seconds 5` for a preview and `--max-size 960` to limit the long edge of the analysis image or main video panel (default 1280). Use `--help` for all flags. Rendering and `extract.py --no-hands` need only NumPy and OpenCV in addition to FFmpeg.

## Annotations

**No chord recognition.** Omit `--chords` for an empty chord list, or supply UTF-8 JSON containing a sorted array like this (an object with a `chords` array also works):

```json
[{"t":0,"name":"Em","frets":[0,2,2,0,0,0]}, {"t":2.5,"name":"D"}]
```

Times are seconds from video start. Optional frets run low E to high e; `-1` means muted, `0` open. Each chord lasts until the next. Use ASCII labels; ♯ and ♭ are also mapped to `#` and `b`.

- Output is `guitarvis/1`: `source` (width, height, duration, nominal fps), `frames`, `chords`, `strums`, optional `neck` and explicit `--title`. Points are `[x,y]` in original displayed pixels after orientation, unmirrored. Video with variable frame timing is resampled by timestamp. `--sample-fps 15` limits extraction only; fast strokes may be missed.
- `pick` and `fret` are `null` or `{"xy":[...21 points...]}` in MediaPipe order. Set `--pick-side right` if the picking hand is on the viewer's right. One missing hand triggers a crop retry unless `--single-pass` is set. Smoothing fills short gaps bounded by observations up to 100 ms apart. Crossed hands, occlusion, camera cuts and multiple players can confuse assignments.
- Optional `--neck 1160 240 680 300` sets nut and twelfth-fret centers on the first frame. Add `--track-neck` for optical flow; it holds the last pose when uncertain and can drift. Fret ticks assume equal temperament without perspective correction.
- Strums estimate up/down motion of the thumb/index midpoint across the neck (screen vertical without calibration). Increase `--stroke-threshold` above 0.35 palm lengths to suppress small movements. `--audio` snaps strokes to energy attacks within 45 ms; it cannot distinguish other instruments or prove string contact. Review events before use.

## Rendering

Guide draws landmarks, trails, direction arrows and calibrated fret ticks. Comic adds ink, halftone, bursts and two moving close-ups. Both show chord changes, optional frets and the upcoming chord outside the main image. They accept optional frame `targets` and hand `outline` polygons; extraction does not infer these.

Outputs are H.264 MP4 with the first original soundtrack re-encoded to AAC if present (`--mute` to omit). Source tags, chapters, subtitles and extra tracks are not copied; standard MP4 technical fields remain. This does not anonymize visible or audible content. Keep private inputs and renders local. Tests generate temporary clips under `local/offline-tests/` and require no example footage.
