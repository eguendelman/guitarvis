"""Render a guitarvis/1 guide or comic to a local MP4."""

import argparse
import json
import subprocess
from pathlib import Path

import cv2
from annotations import Timeline
from art import Artwork
from media import encoder, frames, positive, probe


def render(args):
    data = json.loads(args.annotations.read_text(encoding="utf-8-sig"))
    timeline = Timeline(data)
    video = probe(args.video)
    if (data["source"]["width"], data["source"]["height"]) != (
        video.width,
        video.height,
    ):
        raise ValueError("Video dimensions do not match annotation source")
    factor = min(1.0, args.max_size / max(video.width, video.height))
    size = tuple(round(n * factor) for n in (video.width, video.height))
    if min(size) < 64:
        raise ValueError("Rendered source must be at least 64 pixels on each edge")
    artist = Artwork(timeline, size, args.mode)
    n = 0
    with encoder(video, args.output, artist.width, artist.height, args.mute) as out:
        for t, bgr in frames(video, args.seconds, size=size):
            out.write(artist.draw(bgr, t))
            n += 1
    print(f"{n} frames, {artist.width}x{artist.height}, {video.fps:.3f} fps")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("mode", choices=["guide", "comic"])
    p.add_argument("video", type=Path)
    p.add_argument("annotations", type=Path)
    p.add_argument("output", type=Path, help="New .mp4 file")
    p.add_argument(
        "--max-size",
        type=positive,
        default=1280,
        help="Maximum edge of main panel before adding margins (default 1280)",
    )
    p.add_argument("--seconds", type=positive, help="Render the first N seconds only")
    p.add_argument("--mute", action="store_true", help="Omit the original audio")
    try:
        render(p.parse_args())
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
