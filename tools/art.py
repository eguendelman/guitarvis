"""Video artwork in BGR. Labels live outside the source image."""

from collections import deque
from math import cos, pi, sin

import cv2
import numpy as np

INK = (33, 21, 20)
PAPER = (223, 244, 255)
PICK = (52, 198, 255)
FRET = (182, 247, 79)
POP = (99, 70, 250)
AA = cv2.LINE_AA


def pt(v):
    return tuple(np.rint(v).astype(np.int32))


def label(canvas, text, rect, color, bold=False):
    x, y, w, h = rect
    text = (
        str(text)
        .replace("♭", "b")
        .replace("♯", "#")
        .encode("ascii", "replace")
        .decode()
    )
    font = cv2.FONT_HERSHEY_DUPLEX if bold else cv2.FONT_HERSHEY_SIMPLEX
    stroke = max(1, round(h / 18))
    (tw, th), _ = cv2.getTextSize(text, font, 1, stroke)
    scale = min((w - stroke) / max(1, tw), (h - stroke) / th)
    if scale > 0:
        cv2.putText(
            canvas,
            text,
            pt([x, y + (h + scale * th) / 2]),
            font,
            scale,
            color,
            stroke,
            AA,
        )


def ribbon(strip, chord, next_chord, event, t, duration):
    h, w = strip.shape[:2]
    strip[:] = INK
    strip[: int(h * 0.05), : int(w * min(t / duration, 1))] = FRET

    def write(x, y, width, height, text, color=PAPER, bold=False):
        label(strip, text, (x * w, y * h, width * w, height * h), color, bold)

    write(0.025, 0.16, 0.18, 0.17, "CHORD", FRET)
    write(0.023, 0.42, 0.18, 0.41, chord["name"] if chord else "--", PAPER, True)
    if chord and "frets" in chord:
        for i, n in enumerate(chord["frets"]):
            x = 0.237 + i * 0.053
            write(x, 0.16, 0.045, 0.17, "EADGBe"[i], FRET)
            write(
                x,
                0.48,
                0.046,
                0.29,
                "X" if n < 0 else str(n),
                PAPER if n >= 0 else POP,
                True,
            )
    if next_chord:
        write(0.58, 0.16, 0.21, 0.17, f"NEXT  {max(0,next_chord['t']-t):.1f}s", PICK)
        write(0.58, 0.46, 0.21, 0.33, next_chord["name"], PAPER, True)
    if event and t - event["t"] < 0.3:
        sign = 1 if event["dir"] == "down" else -1
        x = 0.84 * w
        y = h * (0.50 + sign * (t - event["t"]) * 0.22)
        cv2.arrowedLine(
            strip,
            pt([x, y - sign * h * 0.24]),
            pt([x, y + sign * h * 0.24]),
            PICK,
            max(2, h // 22),
            AA,
            tipLength=0.35,
        )
        write(0.875, 0.37, 0.11, 0.25, event["dir"].upper(), PICK, True)


class PrintScreen:
    """Fixed-offset dot lattice plus ink contours and a limited palette."""

    def __init__(self, w, h):
        spacing = max(5, round(min(w, h) / 105))
        y, x = np.ogrid[:h, :w]
        dx = (x + spacing // 2 * (y // spacing % 2)) % spacing - spacing // 2
        dy = y % spacing - spacing // 2
        self.screen = np.clip(
            230 - 850 * (dx**2 + dy**2) / spacing**2, 0, 255
        ).astype("uint8")
        v = np.arange(256) // 32 * 32 + 16
        self.lut = (
            np.clip(np.stack([v * 0.93 + 6, v * 0.99 + 3, v * 1.08], axis=1), 0, 255)
            .astype("uint8")
            .reshape(256, 1, 3)
        )

    def apply(self, bgr):
        soft = cv2.GaussianBlur(bgr, (5, 5), 1.2)
        gray = cv2.cvtColor(soft, cv2.COLOR_BGR2GRAY)
        ink = cv2.Canny(gray, 46, 106)
        dots = cv2.compare(self.screen, gray, cv2.CMP_GT)
        image = cv2.LUT(soft, self.lut)
        cv2.copyTo(cv2.convertScaleAbs(image, alpha=0.55, beta=6), dots, image)
        image[ink != 0] = INK
        return image


def fretboard(canvas, neck, scale, r):
    a, b = [np.array(neck[k]) * scale for k in ("nut", "twelfth")]
    axis = b - a
    normal = np.array([-axis[1], axis[0]]) / max(np.linalg.norm(axis), 1)
    for i in range(13):
        p = a + axis * 2 * (1 - 2 ** (-i / 12))
        half = normal * (r if i not in (0, 12) else 2 * r)
        cv2.line(canvas, pt(p - half), pt(p + half), FRET, max(1, r // 3), AA)
    cv2.line(canvas, pt(a), pt(b), FRET, 1, AA)


def burst(image, center, r, age):
    for k in range(14):
        angle = 2 * pi * k / 14 + 0.22 * age
        vec = np.array([cos(angle), sin(angle)])
        start = center + vec * r * (5 + age * 6)
        end = start + vec * r * (1 - age) * (4 + k % 3 * 2)
        cv2.line(image, pt(start), pt(end), INK, max(1, r), AA)
        cv2.line(image, pt(start), pt(end), PICK, max(1, r // 2), AA)


class Artwork:
    def __init__(self, timeline, size, mode):
        self.timeline = timeline
        source = timeline.data["source"]
        self.scale = np.array(size) / [source["width"], source["height"]]
        self.duration = source["duration"]
        self.comic = mode == "comic"
        w, h = size
        self.r = max(2, round(min(w, h) / 112))
        self.trail = deque()
        self.focus = {}
        self.border = self.r if self.comic else 0
        self.portrait = h > w
        self.panels = []
        g = self.border
        if self.comic:
            self.screen = PrintScreen(w, h)
            if self.portrait:
                panel_w, panel_h = (w - g) // 2, round(w * 0.42)
                self.panels = [
                    (g + i * (panel_w + g), h + 2 * g, panel_w, panel_h)
                    for i in range(2)
                ]
                h += panel_h + g
            else:
                panel_w, panel_h = round(h * 0.56), (h - g) // 2
                self.panels = [
                    (w + 2 * g, g + i * (panel_h + g), panel_w, panel_h)
                    for i in range(2)
                ]
                w += panel_w + g
        self.width = (w + 2 * g + 1) // 2 * 2
        self.footer = max(56, round(min(size) * 0.165))
        self.height = (h + 2 * g + self.footer + 1) // 2 * 2

    def closeup(self, image, role, xy, rect, t):
        _, _, w, h = rect
        ih, iw = image.shape[:2]
        caption = max(18, h // 7)
        h -= caption
        center = np.array([iw * (0.25 if role == "pick" else 0.75), ih * 0.54])
        if xy is not None:
            center = xy.mean(axis=0)
        if role in self.focus:
            old, when = self.focus[role]
            if xy is None and t - when < 0.6:
                center = old
            elif xy is not None:
                center = old * 0.70 + center * 0.30
        if xy is not None:
            self.focus[role] = (center, t)
        factor = min(iw / w, ih / h, min(iw, ih) * 0.45 / h)
        cw, ch = max(1, round(factor * w)), max(1, round(factor * h))
        x, y = np.clip(
            np.rint(center - [cw / 2, ch / 2]), [0, 0], [iw - cw, ih - ch]
        ).astype(int)
        panel = np.empty((h + caption, w, 3), np.uint8)
        panel[:h] = cv2.resize(
            image[y : y + ch, x : x + cw], (w, h), interpolation=cv2.INTER_CUBIC
        )
        panel[h:] = PICK if role == "pick" else FRET
        name = "PICK" if role == "pick" else "FRET"
        label(
            panel,
            name if xy is not None else "WIDE",
            (0.06 * w, h + 0.2 * caption, 0.86 * w, 0.56 * caption),
            INK,
            True,
        )
        return panel

    def hands(self, image, pose, t, event):
        r = self.r
        coords = {}
        if pose.get("neck") and not self.comic:
            fretboard(image, pose["neck"], self.scale, r)
        for p in pose.get("targets", []):
            cv2.circle(
                image,
                pt(np.asarray(p) * self.scale),
                round(r * (1.8 + 0.35 * sin(12 * t))),
                PAPER,
                max(1, r // 3),
                AA,
            )
        for role, color in [("pick", PICK), ("fret", FRET)]:
            hand = pose[role]
            if not hand:
                if role == "pick":
                    self.trail.clear()
                continue
            xy = np.asarray(hand["xy"]) * self.scale
            coords[role] = xy
            for poly in hand.get("outline", []):
                if len(poly) >= 3:
                    cv2.polylines(
                        image,
                        [np.rint(np.asarray(poly) * self.scale).astype(np.int32)],
                        True,
                        color,
                        max(1, r // 2),
                        AA,
                    )
            if not self.comic:
                for chain in (
                    [0, 1, 2, 3, 4],
                    [0, 5, 6, 7, 8],
                    [5, 9, 10, 11, 12],
                    [9, 13, 14, 15, 16],
                    [13, 17, 18, 19, 20],
                    [0, 17],
                ):
                    cv2.polylines(
                        image,
                        [xy[chain].round().astype(np.int32)],
                        False,
                        color,
                        max(1, r // 3),
                        AA,
                    )
            if role == "fret":
                for i in (8, 12, 16, 20):
                    cv2.circle(image, pt(xy[i]), r + 2, INK, -1, AA)
                    cv2.circle(image, pt(xy[i]), r, FRET, -1, AA)
                continue
            tip = (xy[4] + xy[8]) / 2
            self.trail.append((t, tip))
            while t - self.trail[0][0] > 0.20:
                self.trail.popleft()
            prev = self.trail[0][1]
            for when, p in self.trail:
                width = max(1, round(r * 1.4 * (1 - (t - when) / 0.20)))
                cv2.line(image, pt(prev), pt(p), PICK, width, AA)
                prev = p
            cv2.circle(image, pt(tip), r * 2, INK, r, AA)
            cv2.circle(image, pt(tip), r * 2, PICK, max(1, r // 2), AA)
            if event and 0 <= t - event["t"] < 0.23:
                age = (t - event["t"]) / 0.23
                if self.comic:
                    burst(image, tip, r, age)
                else:
                    sign = 1 if event["dir"] == "down" else -1
                    start = tip + [-5 * r, sign * r * (age * 4 - 5)]
                    end = start + [0, sign * 9 * r]
                    cv2.arrowedLine(
                        image, pt(start), pt(end), INK, r + 2, AA, tipLength=0.28
                    )
                    cv2.arrowedLine(
                        image, pt(start), pt(end), PICK, r, AA, tipLength=0.28
                    )
        return coords

    def draw(self, bgr, t):
        pose = self.timeline.pose(t)
        chord, upcoming = self.timeline.events("chords", t)
        event, _ = self.timeline.events("strums", t)
        image = self.screen.apply(bgr) if self.comic else bgr.copy()
        coords = self.hands(image, pose, t, event)
        page = np.empty((self.height, self.width, 3), np.uint8)
        page[:] = INK
        h, w = image.shape[:2]
        g = self.border
        page[g : g + h, g : g + w] = image
        for role, rect in zip(("pick", "fret"), self.panels):
            x, y, pw, ph = rect
            page[y : y + ph, x : x + pw] = self.closeup(
                image, role, coords.get(role), rect, t
            )
        ribbon(page[-self.footer :], chord, upcoming, event, t, self.duration)
        return page
