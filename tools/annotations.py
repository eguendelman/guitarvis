"""guitarvis/1 validation, chord import and time-based lookup."""

import json
import math
from bisect import bisect_right
from pathlib import Path

import numpy as np


def require(condition, message):
    if not condition:
        raise ValueError(message)


def number(n):
    return type(n) in (int, float) and math.isfinite(n)


def point(p):
    return isinstance(p, list) and len(p) == 2 and all(number(n) for n in p)


def neck_points(neck):
    require(
        isinstance(neck, dict) and all(point(neck.get(k)) for k in ("nut", "twelfth")),
        "Expected neck.nut and neck.twelfth points",
    )
    require(neck["nut"] != neck["twelfth"], "Neck points must be distinct")
    return np.asarray([neck["nut"], neck["twelfth"]], float)


def check_timeline(items, kind):
    require(isinstance(items, list), f"Expected a list of {kind}")
    last = -1
    for i, item in enumerate(items):
        require(
            isinstance(item, dict)
            and number(item.get("t"))
            and item["t"] >= 0
            and item["t"] > last,
            f"{kind}[{i}]: expected strictly increasing nonnegative seconds",
        )
        last = item["t"]


def check_chords(chords):
    check_timeline(chords, "chords")
    for c in chords:
        require(
            isinstance(c.get("name"), str) and c["name"].strip(),
            "Each chord needs a name",
        )
        if "frets" in c:
            f = c["frets"]
            require(
                isinstance(f, list)
                and len(f) == 6
                and all(type(n) is int and -1 <= n <= 36 for n in f),
                "Expected six integer frets (-1 to 36), low E first",
            )


def read_chords(path):
    data = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    chords = data.get("chords") if isinstance(data, dict) else data
    check_chords(chords)
    return [{key: c[key] for key in ("t", "name", "frets") if key in c} for c in chords]


def validate(data):
    require(
        isinstance(data, dict) and data.get("schema") == "guitarvis/1",
        "Expected guitarvis/1 JSON",
    )
    s = data.get("source")
    require(
        isinstance(s, dict)
        and all(type(s.get(k)) is int and s[k] > 0 for k in ("width", "height"))
        and all(number(s.get(k)) and s[k] > 0 for k in ("fps", "duration")),
        "Expected positive source width, height, fps and duration",
    )
    require(isinstance(data.get("title", ""), str), "Expected a string title")
    check_chords(data.get("chords"))
    check_timeline(data.get("strums"), "strums")
    for event in data["strums"]:
        require(event.get("dir") in ("up", "down"), "Invalid strum direction")
    if "neck" in data:
        neck_points(data["neck"])
    check_timeline(data.get("frames"), "frames")
    for key in ("frames", "chords", "strums"):
        if data[key]:
            require(
                data[key][-1]["t"] <= s["duration"] + 0.001,
                f"{key} extends beyond the video",
            )
    for i, frame in enumerate(data["frames"]):
        if "neck" in frame:
            neck_points(frame["neck"])
        targets = frame.get("targets", [])
        require(
            isinstance(targets, list) and all(map(point, targets)),
            f"frames[{i}]: invalid targets",
        )
        for role in ("pick", "fret"):
            require(role in frame, f"frames[{i}]: missing {role}")
            hand = frame[role]
            if hand is None:
                continue
            require(
                isinstance(hand, dict)
                and isinstance(hand.get("xy"), list)
                and len(hand["xy"]) == 21
                and all(map(point, hand["xy"])),
                f"frames[{i}].{role}: expected 21 points",
            )
            outlines = hand.get("outline", [])
            require(
                isinstance(outlines, list)
                and all(
                    isinstance(poly, list) and len(poly) >= 3 and all(map(point, poly))
                    for poly in outlines
                ),
                "Invalid outline",
            )


class Timeline:
    """Interpolate only between neighboring observations; don't bridge dropouts."""

    def __init__(self, data):
        validate(data)
        self.data = data
        self.times = {
            key: [x["t"] for x in data[key]] for key in ("frames", "chords", "strums")
        }

    def events(self, key, t):
        items = self.data[key]
        idx = bisect_right(self.times[key], t + 1.0e-8)
        return (
            items[idx - 1] if idx else None,
            items[idx] if idx < len(items) else None,
        )

    def pose(self, t):
        a, b = self.events("frames", t)
        empty = {
            "pick": None,
            "fret": None,
            "targets": [],
            "neck": self.data.get("neck"),
        }
        if a is None or t - a["t"] > 0.25:
            return empty
        if not b or b["t"] - a["t"] > 0.25:
            return {**empty, **a}
        f = (t - a["t"]) / (b["t"] - a["t"])
        result = {**empty, **(a if f < 0.5 else b)}

        def mix(x, y):
            return np.asarray(x) * (1 - f) + np.asarray(y) * f

        for role in ("pick", "fret"):
            if a[role] and b[role]:
                result[role] = {**result[role], "xy": mix(a[role]["xy"], b[role]["xy"])}
        if a.get("neck") and b.get("neck"):
            result["neck"] = {
                k: mix(a["neck"][k], b["neck"][k]) for k in ("nut", "twelfth")
            }
        if a.get("targets") and len(a["targets"]) == len(b.get("targets", [])):
            result["targets"] = mix(a["targets"], b["targets"])
        return result
