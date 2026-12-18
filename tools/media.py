"""Local FFmpeg I/O. All consumers share the same presentation-time grid."""

import json
import math
import subprocess
from contextlib import contextmanager
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path

import numpy as np


@dataclass(frozen=True)
class Video:
    path: Path
    width: int
    height: int
    rate: Fraction
    audio_offset: float | None
    duration: float | None

    @property
    def fps(self):
        return float(self.rate)


def probe(path):
    path = Path(path).resolve(strict=True)
    result = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-show_streams",
            "-of",
            "json",
            str(path),
        ]
    )
    streams = json.loads(result)["streams"]
    video = next(
        (
            s
            for s in streams
            if s["codec_type"] == "video"
            and not s.get("disposition", {}).get("attached_pic")
        ),
        None,
    )
    if not video:
        raise ValueError("No video stream")
    audio = next((s for s in streams if s["codec_type"] == "audio"), None)
    offset = (
        None
        if audio is None
        else float(audio.get("start_time", 0)) - float(video.get("start_time", 0))
    )
    width, height = video["width"], video["height"]
    rotation = next(
        (s["rotation"] for s in video.get("side_data_list", []) if "rotation" in s),
        video.get("tags", {}).get("rotate", 0),
    )
    if int(rotation) % 180 == 90:
        width, height = height, width
    for key in ("avg_frame_rate", "r_frame_rate"):
        try:
            rate = Fraction(video[key])
            if 0 < rate <= 1000:
                duration = float(video.get("duration", 0))
                return Video(
                    path,
                    width,
                    height,
                    rate,
                    offset,
                    duration if duration > 0 else None,
                )
        except (KeyError, ValueError, ZeroDivisionError):
            continue
    raise ValueError("No usable frame rate")


def positive(value):
    n = float(value)
    if not math.isfinite(n) or n <= 0:
        raise ValueError("Expected a positive number")
    return n


def ffmpeg():
    return ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror"]


def local_input(video):
    return ["-protocol_whitelist", "file,pipe", "-i", str(video.path)]


def frames(video, seconds=None, sample_fps=None, size=None):
    """Decode unmirrored, autorotated BGR frames; resample VFR by timestamp."""
    width, height = size or (video.width, video.height)
    rate = (
        video.rate if sample_fps is None else min(video.rate, Fraction(str(sample_fps)))
    )
    filters = f"setpts=PTS-STARTPTS,fps={rate}:round=near:eof_action=pass,scale={width}:{height}:flags=area"
    cmd = ffmpeg() + local_input(video) + ["-map", "0:V:0", "-vf", filters]
    if seconds is not None:
        cmd.extend(["-frames:v", str(math.ceil(seconds * float(rate)))])
    cmd.extend(["-pix_fmt", "bgr24", "-f", "rawvideo", "pipe:1"])
    length = width * height * 3
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as proc:
        try:
            i = 0
            while chunk := proc.stdout.read(length):
                if len(chunk) != length:
                    raise ValueError("Incomplete decoded frame")
                yield float(i / rate), np.frombuffer(chunk, np.uint8).reshape(
                    height, width, 3
                )
                i += 1
            if proc.wait():
                raise RuntimeError("FFmpeg decoding failed")
            if not i:
                raise ValueError("No frames decoded")
        finally:
            if proc.poll() is None:
                proc.kill()


def audio_peaks(video, duration):
    """Return candidate attacks from 10 ms log-energy rises, not notes."""
    if video.audio_offset is None:
        return np.empty(0)
    cmd = (
        ffmpeg()
        + local_input(video)
        + [
            "-map",
            "0:a:0",
            "-t",
            str(max(0, duration - video.audio_offset)),
            "-ac",
            "1",
            "-ar",
            "16000",
            "-f",
            "f32le",
            "pipe:1",
        ]
    )
    samples = np.frombuffer(subprocess.check_output(cmd), "<f4")
    bins = len(samples) // 160
    if bins < 4:
        return np.empty(0)
    energy = np.log(
        1e-8 + np.mean(samples[: bins * 160].reshape(bins, 160) ** 2, axis=1)
    )
    rise = np.diff(energy, prepend=energy[0])
    peaks = (
        (rise[1:-1] > rise[:-2])
        & (rise[1:-1] >= rise[2:])
        & (rise[1:-1] > 0.65)
        & (energy[1:-1] > energy.max() - 7)
    )
    return (np.flatnonzero(peaks) + 1) * 0.01 + video.audio_offset


@contextmanager
def encoder(video, output, width, height, mute=False):
    """Encode a fresh MP4; map only pixels and optionally the first audio track."""
    dest = Path(output).resolve()
    if dest.suffix.lower() != ".mp4":
        raise ValueError("Output must be a new .mp4 file")
    if dest.exists():
        raise FileExistsError(dest)
    cmd = ffmpeg() + [
        "-n",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "bgr24",
        "-s",
        f"{width}x{height}",
        "-r",
        str(video.rate),
        "-i",
        "pipe:0",
    ]
    audio = not mute and video.audio_offset is not None
    if audio:
        cmd.extend(local_input(video))
    cmd.extend(
        [
            "-map",
            "0:v:0",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "18",
            "-vf",
            "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
            "-colorspace",
            "bt709",
            "-color_primaries",
            "bt709",
            "-color_trc",
            "bt709",
            "-color_range",
            "tv",
        ]
    )
    if audio:
        sync = f"asetpts=PTS-STARTPTS+({video.audio_offset})/TB,aresample=async=1:first_pts=0,apad"
        cmd.extend(
            ["-map", "1:a:0", "-af", sync, "-c:a", "aac", "-b:a", "192k", "-shortest"]
        )
    cmd.extend(
        [
            "-map_metadata",
            "-1",
            "-map_metadata:s",
            "-1",
            "-map_chapters",
            "-1",
            "-fflags",
            "+bitexact",
            "-movflags",
            "+faststart",
            str(dest),
        ]
    )
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as proc:
        try:
            yield proc.stdin
            proc.stdin.close()
            if proc.wait():
                raise RuntimeError("FFmpeg encoding failed")
        finally:
            if proc.poll() is None:
                proc.kill()
