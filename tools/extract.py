"""Extract a guitarvis/1 JSON sidecar from a local performance video."""

import argparse
import json
import subprocess
import sys
from contextlib import ExitStack
from pathlib import Path

import cv2
import numpy as np
from annotations import neck_points, read_chords, validate
from media import audio_peaks, frames, positive, probe
from tracking import neck_dict, NeckTracker, Roles, smooth, strokes


def detector(confidence):
    try:
        import mediapipe as mp

        hands = mp.solutions.hands.Hands
    except (ImportError, AttributeError) as exc:
        raise RuntimeError(
            "Install tools/requirements.txt for MediaPipe Hands, or use --no-hands"
        ) from exc
    return hands(
        static_image_mode=False,
        max_num_hands=2,
        model_complexity=1,
        min_detection_confidence=confidence,
        min_tracking_confidence=confidence,
    )


def landmarks(model, bgr, scale, x0=0):
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    rgb.flags.writeable = False
    result = model.process(rgb)
    for hand in result.multi_hand_landmarks or ():
        xy = np.array([(p.x, p.y) for p in hand.landmark])
        yield (xy * [rgb.shape[1], rgb.shape[0]] + [x0, 0]) * scale


def recover_hand(model, bgr, scale, visible, left):
    # A second, tighter view can resolve a small hand against the fretboard.
    w = bgr.shape[1]
    x0, x1 = (0, round(0.58 * w)) if left else (round(0.42 * w), w)
    candidates = list(landmarks(model, bgr[:, x0:x1], scale, x0))
    if candidates:
        farthest = max(
            candidates, key=lambda h: np.linalg.norm((h - visible).mean(axis=0))
        )
        delta = (visible[:, 0].mean() - farthest[:, 0].mean()) * (1 if left else -1)
        palm = np.linalg.norm(visible[0] - visible[9])
        if delta > max(palm * 0.75, w * scale[0] * 0.05):
            return farthest
    return None


def extract(args):
    if args.output.exists():
        raise FileExistsError(args.output)
    video = probe(args.video)
    chords = read_chords(args.chords) if args.chords else []
    size = np.array([video.width, video.height])
    scaled = np.maximum(1, np.rint(size * min(1, args.max_size / size.max()))).astype(
        int
    )
    scale = size / scaled
    neck = None
    tracker = None
    if args.neck:
        neck = neck_dict(np.reshape(args.neck, (2, 2)))
        pair = neck_points(neck)
        if args.track_neck:
            tracker = NeckTracker(pair / scale)
    roles = Roles(video.width, args.pick_side)
    records = []
    with ExitStack() as stack:
        model = (
            None if args.no_hands else stack.enter_context(detector(args.confidence))
        )
        crops = {}
        for t, bgr in frames(video, args.seconds, args.sample_fps, tuple(scaled)):
            detected = list(landmarks(model, bgr, scale)) if model else []
            if len(detected) == 1 and not args.single_pass:
                left = detected[0][:, 0].mean() > video.width / 2
                if left not in crops:
                    crops[left] = stack.enter_context(detector(args.confidence))
                extra = recover_hand(crops[left], bgr, scale, detected[0], left)
                if extra is not None:
                    detected.append(extra)
            record = {"t": round(t, 6)}
            if tracker:
                pair = tracker.update(bgr) * scale
                record["neck"] = neck_dict(pair)
            record.update(roles.assign(detected, pair if neck else None))
            records.append(record)
    if tracker and tracker.rejected:
        print(f"Neck held on {tracker.rejected} low-confidence frames", file=sys.stderr)
    rate = min(video.fps, args.sample_fps or video.fps)
    # Some VFR files report a stream duration shorter than the final PTS.
    # Trust the decoded interval when the reported ending is impossible.
    duration = video.duration or len(records) / rate
    if args.seconds:
        duration = min(duration, args.seconds)
    if not records[-1]["t"] < duration <= len(records) / rate + 0.000001:
        duration = len(records) / rate
    for role in ("pick", "fret"):
        smooth(records, role)
    peaks = audio_peaks(video, duration) if args.audio else ()
    if args.audio and video.audio_offset is None:
        print("No audio stream; using motion alone", file=sys.stderr)
    events = strokes(records, neck, peaks, args.stroke_threshold)
    data = {
        "schema": "guitarvis/1",
        "source": {
            "width": video.width,
            "height": video.height,
            "duration": duration,
            "fps": rate,
        },
        "frames": records,
        "chords": [c for c in chords if c["t"] < duration],
        "strums": [e for e in events if e["t"] < duration],
    }
    if neck:
        data["neck"] = neck
    if args.title:
        data["title"] = args.title
    validate(data)
    with args.output.open("x", encoding="utf-8") as out:
        json.dump(data, out, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        out.write("\n")
    counts = [sum(r[key] is not None for r in records) for key in ("pick", "fret")]
    print(
        f"{len(records)} frames, pick {counts[0]}, fret {counts[1]}, {len(data['strums'])} estimated strokes, {len(data['chords'])} supplied chords"
    )
    if not args.no_hands and not sum(counts):
        print("Warning: no hands detected", file=sys.stderr)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("video", type=Path)
    p.add_argument("output", type=Path, help="New JSON file")
    p.add_argument(
        "--chords", type=Path, help="JSON chord list or object with a chords array"
    )
    p.add_argument("--title")
    p.add_argument(
        "--pick-side",
        choices=["left", "right"],
        default="left",
        help="Picking hand as seen on screen (default: left)",
    )
    p.add_argument(
        "--neck", type=float, nargs=4, metavar=("NUT_X", "NUT_Y", "F12_X", "F12_Y")
    )
    p.add_argument(
        "--track-neck",
        action="store_true",
        help="Follow the calibrated neck with optical flow",
    )
    p.add_argument(
        "--no-hands", action="store_true", help="Skip MediaPipe and stroke detection"
    )
    p.add_argument(
        "--single-pass",
        action="store_true",
        help="Disable the missing-hand crop retry for faster processing",
    )
    p.add_argument(
        "--confidence",
        type=float,
        default=0.45,
        help="Hand detection and tracking confidence",
    )
    p.add_argument(
        "--audio",
        action="store_true",
        help="Snap motion to nearby attacks in the soundtrack",
    )
    p.add_argument(
        "--stroke-threshold",
        type=positive,
        default=0.35,
        help="Minimum excursion in palm lengths",
    )
    p.add_argument(
        "--sample-fps",
        type=positive,
        help="Limit analysis rate, default full frame rate",
    )
    p.add_argument(
        "--max-size",
        type=positive,
        default=1280,
        help="Maximum analysis edge, in pixels",
    )
    p.add_argument("--seconds", type=positive, help="Analyze only the first N seconds")
    args = p.parse_args()
    if args.track_neck and not args.neck:
        p.error("--track-neck requires --neck")
    if not 0 < args.confidence < 1:
        p.error("--confidence must be between 0 and 1")
    try:
        extract(args)
    except (
        OSError,
        ValueError,
        RuntimeError,
        subprocess.CalledProcessError,
        cv2.error,
    ) as exc:
        p.error(str(exc))


if __name__ == "__main__":
    main()
