"""Image-space guitar tracking, smoothing and stroke heuristics."""

import cv2
import numpy as np


def neck_dict(pair):
    return dict(zip(("nut", "twelfth"), np.round(pair, 2).tolist()))


class NeckTracker:
    """Estimate small frame-to-frame similarity transforms near the fretboard."""

    def __init__(self, pair):
        self.pair = np.array(pair, dtype=np.float32)
        self.initial = np.linalg.norm(self.pair[1] - self.pair[0])
        self.prev = None
        self.rejected = 0

    def update(self, bgr):
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        prev, self.prev = self.prev, gray
        if prev is None:
            return self.pair
        mask = np.zeros_like(gray)
        a, b = self.pair.round().astype(int)
        cv2.line(mask, tuple(a), tuple(b), 255, max(8, int(self.initial * 0.16)))
        x = cv2.goodFeaturesToTrack(prev, 120, 0.015, 5, mask=mask)
        if x is not None and len(x) >= 6:
            y, status, _ = cv2.calcOpticalFlowPyrLK(prev, gray, x, None)
            good = status.ravel().astype(bool)
            if good.sum() >= 6:
                m, keep = cv2.estimateAffinePartial2D(
                    x[good], y[good], ransacReprojThreshold=2.5
                )
                if m is not None and keep.sum() >= max(6, good.sum() * 0.55):
                    support = x[good][keep.ravel().astype(bool), 0, :]
                    span = np.linalg.norm(np.ptp(support, axis=0))
                    new = cv2.transform(self.pair[None], m)[0]
                    length = np.linalg.norm(new[1] - new[0])
                    step = np.linalg.norm(new - self.pair, axis=1).max()
                    if (
                        span > 0.35 * self.initial
                        and 0.7 * self.initial < length < 1.4 * self.initial
                        and step < 0.12 * self.initial
                    ):
                        self.pair = new
                        return self.pair
        self.rejected += 1
        return self.pair


class Roles:
    """Assign by screen position, not the model's mirrored handedness label."""

    def __init__(self, width, pick_side):
        self.width = width
        self.left = pick_side == "left"
        self.centers = None

    def assign(self, hands, neck=None):
        result = {"pick": None, "fret": None}
        roles = ("pick", "fret") if self.left else ("fret", "pick")
        pairs = sorted(
            [(float(h[[0, 5, 9, 13, 17], 0].mean()), h) for h in hands],
            key=lambda item: item[0],
        )
        if len(pairs) == 2:
            self.centers = np.array([x for x, _ in pairs])
            result.update(zip(roles, [h for _, h in pairs]))
        elif pairs:
            x, h = pairs[0]
            if self.centers is not None:
                role = roles[int(np.argmin(abs(x - self.centers)))]
            elif neck is not None:
                d = neck[1] - neck[0]
                projection = (h[[0, 5, 9, 13, 17]].mean(axis=0) - neck[0]) @ d / (d @ d)
                role = "pick" if projection > 1.32 else "fret"
            else:
                role = roles[int(x >= self.width * 0.5)]
            result[role] = h
        return result


def smooth(records, role, gap=0.10):
    """Fill short interior holes, then apply a centered three-tap filter."""
    poses = [r[role] for r in records]
    valid = [i for i, p in enumerate(poses) if p is not None]
    for i, j in zip(valid, valid[1:]):
        if j > i + 1 and records[j]["t"] - records[i]["t"] <= gap + 1e-7:
            for k in range(i + 1, j):
                poses[k] = poses[i] + (poses[j] - poses[i]) * ((k - i) / (j - i))
    for i, p in enumerate(poses):
        if p is None:
            continue
        if (
            0 < i < len(poses) - 1
            and poses[i - 1] is not None
            and poses[i + 1] is not None
        ):
            p = 0.2 * poses[i - 1] + 0.6 * p + 0.2 * poses[i + 1]
        records[i][role] = {"xy": p.round(2).tolist()}


def pick_signal(record, static_neck):
    xy = np.asarray(record["pick"]["xy"])
    tip = (xy[4] + xy[8]) * 0.5
    palm = np.linalg.norm(xy[0] - xy[9])
    neck = record.get("neck", static_neck)
    if not neck:
        return tip[1], palm
    a, b = np.array([neck["nut"], neck["twelfth"]])
    axis = b - a
    normal = np.array([-axis[1], axis[0]]) / np.linalg.norm(axis)
    if normal[1] < 0:
        normal = -normal
    return (tip - b) @ normal, palm


def strokes(records, static_neck=None, peaks=(), sensitivity=0.35):
    """Find alternating excursions; time each by its strongest visual motion."""
    samples = [
        (r["t"], *pick_signal(r, static_neck)) if r["pick"] else None for r in records
    ]
    sizes = [s[2] for s in samples if s]
    if not sizes:
        return []
    threshold = max(3.0, np.median(sizes) * sensitivity)
    events = []

    def emit(start, end):
        if end <= start or samples[end][0] - samples[start][0] > 0.60:
            return
        sign = 1 if samples[end][1] > samples[start][1] else -1
        if abs(samples[end][1] - samples[start][1]) < threshold:
            return
        best = max(
            range(start, end), key=lambda i: sign * (samples[i + 1][1] - samples[i][1])
        )
        t = (samples[best][0] + samples[best + 1][0]) / 2
        if len(peaks):
            k = np.searchsorted(peaks, t)
            near = min(peaks[max(0, k - 1) : k + 1], key=lambda p: abs(t - p))
            if near >= 0 and abs(near - t) <= 0.045:
                t = float(near)
        if not events or t - events[-1]["t"] >= 0.065:
            events.append({"t": round(t, 6), "dir": "down" if sign > 0 else "up"})

    start = extreme = None
    direction = 0
    for i, s in enumerate(samples):
        if s is None or (i and samples[i - 1] and s[0] - samples[i - 1][0] > 0.25):
            if start is not None:
                emit(start, extreme)
            start = extreme = None
            direction = 0
        if s is None:
            continue
        if start is None:
            start = extreme = i
        delta = s[1] - samples[extreme][1]
        if not direction:
            if abs(delta) >= threshold:
                direction = np.sign(delta)
                extreme = i
        elif direction * delta >= 0:
            extreme = i
        elif direction * delta <= -threshold:
            emit(start, extreme)
            start, extreme = extreme, i
            direction = -direction
    if start is not None:
        emit(start, extreme)
    return events
