"""Offline tests; all video inputs are generated locally."""

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import cv2
import numpy as np
from annotations import check_chords, Timeline, validate
from art import Artwork
from media import audio_peaks, frames, probe
from tracking import NeckTracker, Roles, smooth, strokes

HERE = Path(__file__).resolve().parent


def hand(x, y):
    p = np.full((21, 2), [x, y], float)
    p[0, 1] += 20
    return p


def annotation(w=320, h=180):
    return {
        "schema": "guitarvis/1",
        "source": {"width": w, "height": h, "duration": 1.0, "fps": 25},
        "frames": [
            {
                "t": i / 10,
                "pick": {"xy": hand(w * 0.25, h * 0.4 + i).tolist()},
                "fret": {"xy": hand(w * 0.75, h * 0.5).tolist()},
                "targets": [[10, 20]],
            }
            for i in range(10)
        ],
        "chords": [
            {"t": 0.25, "name": "Dm", "frets": [-1, -1, 0, 2, 3, 1]},
            {"t": 0.7, "name": "Bb"},
        ],
        "strums": [{"t": 0.24, "dir": "down"}],
    }


class AnnotationTests(unittest.TestCase):
    def test_interpolation_and_chord_boundaries(self):
        data = annotation()
        line = Timeline(data)
        self.assertAlmostEqual(line.pose(0.15)["pick"]["xy"][8, 1], 73.5)
        self.assertIsNone(line.events("chords", 0.24)[0])
        self.assertEqual(line.events("chords", 0.25)[0]["name"], "Dm")
        self.assertEqual(line.events("chords", 0.7)[0]["name"], "Bb")
        self.assertIsNone(line.pose(1.3)["pick"])
        data["frames"][2]["pick"] = None
        self.assertIsNone(line.pose(0.2)["pick"])

    def test_invalid_input(self):
        for frets in ([0] * 5, [-2] * 6, [37] * 6, [True] * 6, [0.5] * 6):
            with self.assertRaises(ValueError):
                check_chords([{"t": 0, "name": "C", "frets": frets}])
        data = annotation()
        data["frames"][1]["pick"]["xy"].pop()
        with self.assertRaises(ValueError):
            validate(data)
        data = annotation()
        data["chords"].reverse()
        with self.assertRaises(ValueError):
            validate(data)
        data = annotation()
        data["frames"][0]["targets"][0][0] = float("nan")
        with self.assertRaises(ValueError):
            validate(data)

    def test_compositions(self):
        for size in ((320, 180), (181, 319)):
            for mode in ("comic", "guide"):
                data = annotation(*size)
                data["neck"] = {"nut": [20, 80], "twelfth": [150, 80]}
                data["frames"][3]["pick"]["outline"] = [[[3, 3], [20, 20], [40, 15]]]
                line = Timeline(data)
                artist = Artwork(line, size, mode)
                source = np.full((*size[::-1], 3), 160, np.uint8)
                first = artist.draw(source, 0.0)
                active = artist.draw(source, 0.3)
                self.assertFalse(np.array_equal(active, first))
                self.assertEqual(active.shape, (artist.height, artist.width, 3))
                self.assertEqual((artist.height % 2, artist.width % 2), (0, 0))
                self.assertTrue(np.all(source == 160))


class MotionTests(unittest.TestCase):
    def test_roles(self):
        left, right = hand(12, 30), hand(90, 40)
        for side, expected in [("right", right), ("left", left)]:
            roles = Roles(100, side)
            self.assertIs(roles.assign([right, left])["pick"], expected)
            self.assertIsNone(roles.assign([expected])["fret"])

    def test_tracking(self):
        pair = np.array([[30, 70], [270, 70]], float)
        image = np.random.default_rng(8).integers(0, 256, (140, 300, 3), dtype=np.uint8)
        tracker = NeckTracker(pair)
        tracker.update(image)
        np.testing.assert_allclose(
            tracker.update(np.roll(image, (2, 4), axis=(0, 1))), pair + [4, 2], atol=0.4
        )
        tracker = NeckTracker(pair)
        tracker.update(image * 0)
        np.testing.assert_allclose(tracker.update(image * 0), pair)
        self.assertEqual(tracker.rejected, 1)

    def test_short_gap_only(self):
        records = [
            {"t": i / 30, "pick": hand(20, i) if i in [0, 2, 7] else None}
            for i in range(8)
        ]
        smooth(records, "pick")
        self.assertEqual(records[1]["pick"]["xy"][8], [20, 1])
        self.assertIsNone(records[4]["pick"])

    def test_motion_onsets_and_dropouts(self):
        def signal(values):
            return [
                {
                    "t": i * 0.05,
                    "pick": {"xy": hand(40, y).tolist()} if y is not None else None,
                }
                for i, y in enumerate(values)
            ]

        events = strokes(signal([0, 2, 14, 20, 13, 0, 0]), peaks=[0.08])
        self.assertEqual(
            events, [{"t": 0.08, "dir": "down"}, {"t": 0.225, "dir": "up"}]
        )
        self.assertFalse(strokes(signal([0, 1, 0, None, 30, 31, 30])))
        self.assertFalse(strokes(signal([None, None])))


@unittest.skipUnless(
    shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg required"
)
class PipelineTests(unittest.TestCase):
    def setUp(self):
        root = HERE.parent / "local" / "offline-tests"
        root.mkdir(parents=True, exist_ok=True)
        tmp = tempfile.TemporaryDirectory(dir=root)
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name)
        self.video = self.work / "test clip.mp4"
        self.sidecar = self.work / "track.json"

    def run_cli(self, script, *args, success=True):
        result = subprocess.run(
            [sys.executable, "-B", str(HERE / script), *map(str, args)],
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode == 0, success, result.stderr)

    def make_video(self, audio):
        cmd = [
            "ffmpeg",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=duration=1.04:size=320x180:rate=25",
        ]
        if audio:
            cmd += [
                "-f",
                "lavfi",
                "-i",
                "sine=duration=0.55:frequency=640",
                "-af",
                "adelay=200:all=1",
                "-c:a",
                "aac",
                "-metadata:s:a:0",
                "handler_name=PRIVATE_AUDIO",
            ]
        subprocess.run(
            cmd
            + [
                "-metadata",
                "title=PRIVATE_TITLE",
                "-metadata",
                "artist=PRIVATE_ARTIST",
                "-c:v",
                "libx264",
                str(self.video),
            ],
            check=True,
        )

    def test_audio_metadata_chords_and_new_files(self):
        self.make_video(True)
        video = probe(self.video)
        self.assertTrue(any(abs(x - 0.2) < 0.03 for x in audio_peaks(video, 1)))
        chords = self.work / "changes.json"
        changes = annotation()["chords"]
        changes[0]["ignore"] = "PRIVATE"
        chords.write_text(json.dumps(changes), encoding="utf-8")
        self.run_cli(
            "extract.py",
            self.video,
            self.sidecar,
            "--no-hands",
            "--audio",
            "--chords",
            chords,
            "--sample-fps",
            10,
            "--neck",
            260,
            80,
            75,
            78,
            "--track-neck",
        )
        data = json.loads(self.sidecar.read_text())
        validate(data)
        self.assertNotIn("PRIVATE", self.sidecar.read_text())
        self.assertAlmostEqual(data["source"]["duration"], 1.04, places=4)
        self.assertIn("neck", data["frames"][0])
        self.assertEqual(data["strums"], [])
        self.run_cli(
            "extract.py", self.video, self.sidecar, "--no-hands", success=False
        )
        self.assertEqual(data, json.loads(self.sidecar.read_text()))
        for mode in ("guide", "comic"):
            output = self.work / f"{mode}.mp4"
            self.run_cli("render.py", mode, self.video, self.sidecar, output)
            info = subprocess.check_output(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-show_format",
                    "-show_streams",
                    "-of",
                    "json",
                    str(output),
                ]
            )
            self.assertNotIn(b"PRIVATE", info)
            v, a = json.loads(info)["streams"]
            self.assertEqual((v["codec_name"], a["codec_name"]), ("h264", "aac"))
            self.assertEqual(v["color_range"], "tv")
            self.assertTrue(
                any(abs(x - 0.20) < 0.04 for x in audio_peaks(probe(output), 1))
            )
            self.assertEqual(int(v["nb_frames"]), 26)
            self.assertLess(abs(float(v["duration"]) - float(a["duration"])), 0.06)
            self.assertEqual(sum(1 for _ in frames(probe(output))), 26)
            self.run_cli(
                "render.py", mode, self.video, self.sidecar, output, success=False
            )

    def test_mute_and_subsecond_preview(self):
        self.make_video(True)
        self.sidecar.write_text(json.dumps(annotation()), encoding="utf-8")
        output = self.work / "muted.mp4"
        self.run_cli(
            "render.py",
            "guide",
            self.video,
            self.sidecar,
            output,
            "--mute",
            "--seconds",
            0.5,
        )
        self.assertIsNone(probe(output).audio_offset)
        self.assertEqual(sum(1 for _ in frames(probe(output))), 13)

    def test_vfr_and_no_chords(self):
        subprocess.run(
            [
                "ffmpeg",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=duration=2:size=320x180:rate=30",
                "-vf",
                r"select=lt(t\,1)+not(mod(n\,2))",
                "-vsync",
                "vfr",
                "-c:v",
                "libx264",
                str(self.video),
            ],
            check=True,
        )
        self.run_cli("extract.py", self.video, self.sidecar, "--no-hands")
        data = json.loads(self.sidecar.read_text())
        validate(data)
        self.assertEqual(data["chords"], [])
        self.assertLess(abs(data["source"]["duration"] - 2), 0.05)
        self.assertLess(abs(data["frames"][-1]["t"] - 2), 0.11)
        output = self.work / "vfr.mp4"
        self.run_cli("render.py", "guide", self.video, self.sidecar, output)
        # Final retained input frame is number 58 (zero-based), at 58/30 s.
        self.assertAlmostEqual(probe(output).duration, 59 / 30, delta=0.05)
        self.assertAlmostEqual(
            probe(output).duration, data["source"]["duration"], delta=0.05
        )

    def test_silent_rotation_and_clip(self):
        self.make_video(False)
        rotated = self.work / "portrait.mp4"
        subprocess.run(
            [
                "ffmpeg",
                "-loglevel",
                "error",
                "-i",
                str(self.video),
                "-c",
                "copy",
                "-metadata:s:v:0",
                "rotate=90",
                str(rotated),
            ],
            check=True,
        )
        self.run_cli(
            "extract.py",
            rotated,
            self.sidecar,
            "--no-hands",
            "--audio",
            "--seconds",
            0.4,
        )
        data = json.loads(self.sidecar.read_text())
        self.assertEqual(data["source"]["width"], 180)
        self.assertEqual(len(data["frames"]), 10)
        self.assertEqual(data["chords"], [])
        out = self.work / "silent.mp4"
        self.run_cli("render.py", "comic", rotated, self.sidecar, out, "--seconds", 0.4)
        self.assertIsNone(probe(out).audio_offset)
        self.assertAlmostEqual(probe(out).duration, 0.4)
        self.run_cli(
            "render.py",
            "guide",
            self.video,
            self.sidecar,
            self.work / "bad.mp4",
            success=False,
        )


if __name__ == "__main__":
    unittest.main()
