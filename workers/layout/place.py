"""Place parts by simulated annealing (Talos place_opt.py), streaming positions while it anneals.

Cost: per-net minimum-spanning-tree wire length, each small part's distance to the IC it serves (decoupling
caps at their pins), routing congestion, and overlap and leaving the board (removed exactly by a final
legalisation pass). Locked parts and parts outside the scope stay where they are and are obstacles; so are
keep-outs that forbid footprints.

Scope: {"refs": [...]} moves those parts; nothing moves every unlocked part. Settings: iterations (default
scaled to the number of parts), seed.

Moving a part breaks the routing on it: the result also rips up the tracks and vias of the moved parts' nets
(only the ones touching the moved pads, for nets with a copper pour), so a route job can redo them.
"""
from __future__ import annotations

import bisect
import math
import re
import os
import random
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from layoutlib import as_list, box_dist, emit, outline_box, pad_box, pad_layers, plane_nets, r4, read_input, rotate  # noqa: E402
import place_opt  # noqa: E402  (vendored, byte-identical to Talos)

CHUNKS = 40
# Sides. A rotation code at or past BACK means the part is on the bottom, turned (code - BACK) degrees: the annealer
# picks among codes as it does among rotations. Only surface-mount parts flip (settings.sides "both").
TOP_ROTS = (0, 90, 180, 270)
BACK = 1000
BOTH_ROTS = TOP_ROTS + tuple(BACK + r for r in TOP_ROTS)
W_BACK = 3.0  # cost of each part moved to the bottom (a second assembly side costs money): only worth it for room or wiring
# Parts that belong on the board edge: what plugs in from outside, and radio modules (their antenna wants open air).
EDGE_LIB = re.compile(r"Connector_USB|USB_|RJ45|Jack|Barrel|SMA|Connector_Coaxial|TerminalBlock|Connector_Card|RF_Module|Antenna", re.I)
W_EDGE = 20.0


class Placer(place_opt.Placer):
    """The Talos annealer plus one term: edge parts pay for every mm between their courtyard and the board edge."""

    def __init__(self, prob, seed, edge: set[str], sides: dict | None = None):
        self.edge = edge
        # ref -> {"fixed": "F"/"B" or None (it may flip), "tht": drilled pads (it is on both sides), "start": "F"/"B"}
        self.sides = sides or {}
        super().__init__(prob, seed)

    on_legalize = None  # called as (parts done, parts to do, part) while legalising, so the person can watch
    _undo = None  # what the last _apply replaced: (positions before, its nets, their lengths and boxes before)

    def _apply(self, moves, nets):
        """As the vendored one, but putting back what the last call moved (a rejected annealing step, a spot tried
        while legalising) restores the nets' lengths and boxes instead of measuring them again: same numbers, in
        the same order, without a spanning tree per net."""
        u = self._undo
        if u is not None and u[1] is nets and u[0] == moves:
            self._undo = None
            for n in nets:
                self._rudy(self.net_box[n], -1)
            for r, (x, y, rot) in moves.items():
                part = self.parts[r]
                part.x, part.y, part.rot = x, y, rot
            for n in nets:
                self.net_len[n], self.net_box[n] = u[2][n]
                self._rudy(self.net_box[n], +1)
            return
        before = {r: (self.parts[r].x, self.parts[r].y, self.parts[r].rot) for r in moves}
        saved = {n: (self.net_len[n], self.net_box[n]) for n in nets}
        super()._apply(moves, nets)
        self._undo = (before, nets, saved)

    def _mst(self, pts):
        """The same rectilinear spanning-tree length as the vendored one (Prim's, same choices, same sums), with
        the points not yet in the tree kept in lists that shrink as it grows."""
        n = len(pts)
        if n < 2:
            return 0.0
        if n == 2:
            return abs(pts[0][0] - pts[1][0]) + abs(pts[0][1] - pts[1][1])
        kx, ky = pts[0]
        rest = list(pts[1:])
        dist = [abs(kx - x) + abs(ky - y) for x, y in rest]
        total = 0.0
        while dist:
            m = min(dist)
            j = dist.index(m)
            total += m
            kx, ky = rest[j]
            last, dl = rest.pop(), dist.pop()
            if j < len(dist):
                rest[j], dist[j] = last, dl
            dist = [d if d <= (e := abs(kx - x) + abs(ky - y)) else e for d, (x, y) in zip(dist, rest)]
        return total

    def side(self, r: str) -> str:
        s = self.sides.get(r)
        if not s:
            return "F"
        return s["fixed"] or ("B" if self.parts[r].rot >= BACK else "F")

    def rots(self, r: str):
        s = self.sides.get(r)
        return BOTH_ROTS if s and not s["fixed"] else TOP_ROTS if self.parts[r].rot < BACK else tuple(BACK + x for x in TOP_ROTS)

    def collide(self, r: str, o: str, rot: int | None = None) -> bool:
        """Whether two parts compete for room (r turned to rot, if given): on the same side, or either goes through
        the board."""
        a, b = self.sides.get(r), self.sides.get(o)
        if not a or not b or a["tht"] or b["tht"]:
            return True
        mine = self.side(r) if rot is None else a["fixed"] or ("B" if rot >= BACK else "F")
        return mine == self.side(o)

    def obstacles(self, r: str, rot: int) -> list:
        """What r turned to rot must clear, as overlap_of() sees it: movable neighbours with their halo, fixed ones without."""
        return [self.box(o, halo=self.parts[o].movable) for o in self.refs if o != r and self.collide(r, o, rot)]

    def overlap_of(self, r: str) -> float:
        b = self.box(r)
        tot = 0.0
        for o in self.refs:
            if o == r or not self.collide(r, o):
                continue
            c = self.box(o, halo=False) if not self.parts[o].movable else self.box(o)
            ox = min(b[2], c[2]) - max(b[0], c[0])
            oy = min(b[3], c[3]) - max(b[1], c[1])
            if ox > 0 and oy > 0:
                tot += ox * oy
        x0, y0, x1, y1 = self.p.area
        bb = self.box(r, halo=False)
        out = max(0, x0 - bb[0]) + max(0, bb[2] - x1) + max(0, y0 - bb[1]) + max(0, bb[3] - y1)
        return tot + 10 * out

    def back_cost(self, r: str) -> float:
        s = self.sides.get(r)
        return W_BACK if s and not s["fixed"] and s["start"] == "F" and self.side(r) == "B" else 0.0

    def edge_cost(self, r: str) -> float:
        if r not in self.edge:
            return 0.0
        x0, y0, x1, y1 = self.p.area
        b = self.box(r, halo=False)
        return max(0.0, min(b[0] - x0, x1 - b[2], b[1] - y0, y1 - b[3]))

    def edge_jumps(self) -> int:
        """Try each edge part flush against each board edge (keeping its place along that edge), in each rotation; keep
        the best if it lowers the part's cost. Small anneal steps cannot carry a connector through the parts between
        it and the edge once overlap gets expensive; a jump can. Returns how many parts moved."""
        x0, y0, x1, y1 = self.p.area
        moved = 0
        for r in sorted(self.edge):
            if self.edge_cost(r) < 0.05:
                continue
            part = self.parts[r]
            here = (part.x, part.y, part.rot)
            nets = self.part_nets[r]
            best = (self._local_cost({r})[0], here)
            for rot in self.rots(r):
                bx0, by0, bx1, by1 = part.shapes[rot][0]
                snap = lambda v: round(v * 20) / 20
                cx = min(max(part.x, x0 - bx0), x1 - bx1)
                cy = min(max(part.y, y0 - by0), y1 - by1)
                for cand in ((snap(x0 - bx0 + 0.05), snap(cy)), (snap(x1 - bx1 - 0.05), snap(cy)), (snap(cx), snap(y0 - by0 + 0.05)), (snap(cx), snap(y1 - by1 - 0.05))):
                    self._apply({r: (*cand, rot)}, nets)
                    c = self._local_cost({r})[0]
                    if c < best[0] - 1e-9:
                        best = (c, (*cand, rot))
                    self._apply({r: here}, nets)
            if best[1] != here:
                self._apply({r: best[1]}, nets)
                moved += 1
        return moved

    def _local_cost(self, rs):
        c, nets = super()._local_cost(rs)
        return c + sum(W_EDGE * self.edge_cost(r) + self.back_cost(r) for r in sorted(rs)), nets

    def _legalize_one(self, r: str) -> bool:
        """Move one illegal part to its cheapest legal spot. The spots tried are the ones touching another part's
        box or the board edge (a hole always has such a spot), in each rotation, nearest first; Talos's dense
        0.25 mm spiral needed millions of tries on a crowded board."""
        part = self.parts[r]
        ox, oy, orot = part.x, part.y, part.rot
        x0, y0, x1, y1 = self.p.area
        gap = 0.06
        h = part.halo
        cands = set()
        obs = {}
        for rot in self.rots(r):
            others = obs[rot] = self.obstacles(r, rot)
            bx0, by0, bx1, by1 = part.shapes[rot][0]
            # Origin positions that put r's (haloed) box against each side of each neighbour, and against each edge.
            xs = {ox, x0 - bx0, x1 - bx1}
            ys = {oy, y0 - by0, y1 - by1}
            for c in others:
                xs.update((c[2] - (bx0 - h) + gap, c[0] - (bx1 + h) - gap))
                ys.update((c[3] - (by0 - h) + gap, c[1] - (by1 + h) - gap))
            near = lambda v, o: abs(v - o)
            # Each x with the y values nearest the original (and vice versa) keeps this to O(n) per rotation.
            if len(xs) * len(ys) <= 6000:  # few neighbours (the big-parts pass): try every combination
                cands.update((x, y, rot) for x in xs for y in ys)
                continue
            ys_near = sorted(ys, key=lambda v: near(v, oy))[:12]
            xs_near = sorted(xs, key=lambda v: near(v, ox))[:12]
            for x in xs:
                for y in ys_near:
                    cands.add((x, y, rot))
            for y in ys:
                for x in xs_near:
                    cands.add((x, y, rot))

        # Obstacles bucketed on a coarse grid, so a spot is checked only against what is near it.
        G = 2.0
        grid: dict = {}
        for rot, others in obs.items():
            cells: dict = {}
            for c in others:
                for gx in range(int(math.floor(c[0] / G)), int(math.floor(c[2] / G)) + 1):
                    for gy in range(int(math.floor(c[1] / G)), int(math.floor(c[3] / G)) + 1):
                        cells.setdefault((gx, gy), []).append(c)
            grid[rot] = cells

        def fits(x, y, rot):
            bx0, by0, bx1, by1 = part.shapes[rot][0]
            if x + bx0 < x0 or y + by0 < y0 or x + bx1 > x1 or y + by1 > y1:
                return False
            b = (x + bx0 - h, y + by0 - h, x + bx1 + h, y + by1 + h)
            cells = grid[rot]
            for gx in range(int(math.floor(b[0] / G)), int(math.floor(b[2] / G)) + 1):
                for gy in range(int(math.floor(b[1] / G)), int(math.floor(b[3] / G)) + 1):
                    for c in cells.get((gx, gy), ()):
                        if min(b[2], c[2]) > max(b[0], c[0]) and min(b[3], c[3]) > max(b[1], c[1]):
                            return False
            return True

        snap = lambda v: round(v * 20) / 20
        legal = []
        # Nearest first. Only the nearest 40 legal spots (and, for an edge part, the nearest 40 on the edge) are
        # judged below, and snapping moves a spot at most 0.05 mm per axis, so once a candidate's distance less
        # 0.1 mm is beyond the 40th found, no later candidate can make either list: stop there.
        order = sorted(cands, key=lambda c: (abs(c[0] - ox) + abs(c[1] - oy) + (0 if c[2] == orot else 0.5), c))
        want_edge = r in self.edge
        seen: set = set()
        ds: list = []  # distances of the distinct legal spots, sorted
        eds: list = []  # the same, for spots on the edge
        for x, y, rot in order:
            d0 = abs(x - ox) + abs(y - oy) + (0 if rot == orot else 0.5) - 0.1
            if len(ds) >= 40 and d0 > ds[39] and (not want_edge or (len(eds) >= 40 and d0 > eds[39])):
                break
            for sx in (snap(x), math.ceil(x * 20) / 20, math.floor(x * 20) / 20):
                for sy in (snap(y), math.ceil(y * 20) / 20, math.floor(y * 20) / 20):
                    if fits(sx, sy, rot):
                        bx0, by0, bx1, by1 = part.shapes[rot][0]
                        at_edge = min(sx + bx0 - x0, sy + by0 - y0, x1 - sx - bx1, y1 - sy - by1) < 0.3
                        spot = (abs(sx - ox) + abs(sy - oy) + (0 if rot == orot else 0.5), sx, sy, rot, at_edge)
                        if spot not in seen:
                            seen.add(spot)
                            legal.append(spot)
                            bisect.insort(ds, spot[0])
                            if at_edge:
                                bisect.insort(eds, spot[0])
                        break
                else:
                    continue
                break
        if not legal:
            return False
        nets = self.part_nets[r]
        best = None
        # The nearest few, judged by the full cost; a part that belongs on the edge also gets the nearest spots on it.
        pool = sorted(set(legal))[:40] + (sorted(c for c in set(legal) if c[4])[:40] if r in self.edge else [])
        for _, x, y, rot, _ in pool:
            self._apply({r: (x, y, rot)}, nets)
            if self.legal(r):
                c, _ = self._local_cost({r})
                if best is None or c < best[0]:
                    best = (c, (x, y, rot))
            self._apply({r: (ox, oy, orot)}, nets)
        if best:
            self._apply({r: best[1]}, nets)
        return best is not None

    def _legalize_anywhere(self, r: str) -> bool:
        """Last resort for one part: every spot on a 0.5 mm grid over the board, each rotation; the best of the nearest
        legal ones by the full cost. Slow (seconds), so it runs only after the contact search found nothing."""
        part = self.parts[r]
        ox, oy, orot = part.x, part.y, part.rot
        x0, y0, x1, y1 = self.p.area
        h = part.halo
        legal = []
        for rot in self.rots(r):
            others = self.obstacles(r, rot)
            bx0, by0, bx1, by1 = part.shapes[rot][0]
            x = math.ceil((x0 - bx0) * 2) / 2
            while x + bx1 <= x1:
                # The boxes that reach this column; then walk down it.
                col = [c for c in others if c[0] < x + bx1 + h and c[2] > x + bx0 - h]
                y = math.ceil((y0 - by0) * 2) / 2
                while y + by1 <= y1:
                    b0, b1 = y + by0 - h, y + by1 + h
                    if not any(c[1] < b1 and c[3] > b0 for c in col):
                        legal.append((abs(x - ox) + abs(y - oy), x, y, rot))
                    y += 0.5
                x += 0.5
        if not legal:
            return False
        nets = self.part_nets[r]
        best = None
        for _, x, y, rot in sorted(legal)[:40]:
            self._apply({r: (x, y, rot)}, nets)
            if self.legal(r):
                c, _ = self._local_cost({r})
                if best is None or c < best[0]:
                    best = (c, (x, y, rot))
            self._apply({r: (ox, oy, orot)}, nets)
        if best:
            self._apply({r: best[1]}, nets)
        return best is not None

    def _make_room(self, r: str) -> None:
        """No hole is big enough for r: put it where it overlaps the least of what can move (never on a fixed part or
        off the board), then move the parts it lands on, which are smaller (big parts go largest first)."""
        part = self.parts[r]
        x0, y0, x1, y1 = self.p.area
        h = part.halo
        best = None
        for rot in self.rots(r):
            fixed = [self.box(o, halo=False) for o in self.refs if o != r and not self.parts[o].movable and self.collide(r, o, rot)]
            loose = [self.box(o) for o in self.refs if o != r and self.parts[o].movable and self.collide(r, o, rot)]
            bx0, by0, bx1, by1 = part.shapes[rot][0]
            pitch = max(0.5, min(bx1 - bx0, by1 - by0) / 4)
            nx, ny = int((x1 - x0 - (bx1 - bx0)) / pitch), int((y1 - y0 - (by1 - by0)) / pitch)
            for i in range(nx + 1):
                for j in range(ny + 1):
                    x = math.ceil((x0 - bx0 + i * pitch) * 20) / 20
                    y = math.ceil((y0 - by0 + j * pitch) * 20) / 20
                    if x + bx1 > x1 or y + by1 > y1:
                        continue
                    b = (x + bx0 - h, y + by0 - h, x + bx1 + h, y + by1 + h)
                    if any(min(b[2], c[2]) > max(b[0], c[0]) and min(b[3], c[3]) > max(b[1], c[1]) for c in fixed):
                        continue
                    ov = sum(max(0.0, min(b[2], c[2]) - max(b[0], c[0])) * max(0.0, min(b[3], c[3]) - max(b[1], c[1])) for c in loose)
                    key = (round(ov, 3), abs(x - part.x) + abs(y - part.y))
                    if best is None or key < best[0]:
                        best = (key, (x, y, rot))
        if best is None:
            return
        self._apply({r: best[1]}, self.part_nets[r])
        under = [o for o in self.refs if o != r and self.parts[o].movable and self.collide(r, o) and place_opt._overlap(self.box(r), self.box(o))]
        for o in sorted(under, key=lambda o: (-self._area(o), o)):
            if not self.legal(o):
                self._legalize_one(o)

    def legalize(self):
        """Smallest parts first: moving the resistors out from under a battery holder usually makes the holder legal
        where it is, instead of searching the board for a hole the holder's size."""
        # Big parts first, among themselves (and what cannot move): they need the room, and small parts can go
        # anywhere afterwards.
        areas = sorted(self._area(r) for r in self.movable)
        big_cut = max(50.0, 6 * areas[len(areas) // 2]) if areas else 50.0
        big = [r for r in self.movable if self._area(r) >= big_cut]
        if big:
            every = self.refs
            self.refs = [r for r in every if r in big or not self.parts[r].movable]
            try:
                for r in sorted(big, key=lambda r: (-self._area(r), r)):
                    if not self.legal(r) and not self._legalize_one(r):
                        self._make_room(r)
            finally:
                self.refs = every
        failed = []
        todo = [r for r in sorted(self.movable, key=lambda r: (self._area(r), r)) if not self.legal(r)]
        for i, r in enumerate(todo):
            if self.on_legalize:
                self.on_legalize(i, len(todo), r)
            if not self.legal(r) and not self._legalize_one(r):
                failed.append(r)
        still = []
        for r in failed:
            # No hole big enough. Slide it back onto the board if it hangs off, then move what sits under it
            # (smallest first) and try it again.
            x0, y0, x1, y1 = self.p.area
            bb = self.box(r, halo=False)
            dx = max(0.0, x0 - bb[0]) - max(0.0, bb[2] - x1)
            dy = max(0.0, y0 - bb[1]) - max(0.0, bb[3] - y1)
            if dx or dy:
                part = self.parts[r]
                self._apply({r: (round((part.x + dx) * 20 + 0.49) / 20 if dx > 0 else math.floor((part.x + dx) * 20) / 20,
                                 round((part.y + dy) * 20 + 0.49) / 20 if dy > 0 else math.floor((part.y + dy) * 20) / 20, part.rot)}, self.part_nets[r])
            under = [o for o in self.movable if o != r and self.collide(r, o) and place_opt._overlap(self.box(r, halo=False), self.box(o))]
            for o in sorted(under, key=lambda o: (self._area(o), o)):
                self._legalize_one(o)
            if not self.legal(r) and not self._legalize_one(r) and not self._legalize_anywhere(r):
                still.append(r)
        # A part that is still stuck may be stuck only on another stuck part: try those once more, smallest first.
        return [r for r in sorted(still, key=lambda r: (self._area(r), r)) if not self.legal(r) and not self._legalize_anywhere(r)]

    def total(self):
        t = super().total()
        e = sum(self.edge_cost(r) for r in sorted(self.edge))
        t["edge"] = e
        t["cost"] += W_EDGE * e
        return t


def nearest_rot(deg: float) -> int | None:
    r = round(deg) % 360
    return r if r in TOP_ROTS else None


def edge_parts(board: dict, s: dict) -> set[str]:
    """Parts pulled to the board edge: named in settings.edge_parts, or connectors and radio modules by library."""
    named = set(as_list(s.get("edge_parts")))
    return {f["ref"] for f in board["footprints"] if f["ref"] in named or EDGE_LIB.search(f.get("lib") or "")}


def problem(board: dict, scope: dict, s: dict) -> tuple[place_opt.Problem, dict, dict]:
    """The annealer's problem, its parts, and each part's side facts (see Placer.sides)."""
    both = s.get("sides") == "both"
    # The vendored annealer turns a part by picking among place_opt.ROTS: with both sides those include the bottom codes.
    place_opt.ROTS = BOTH_ROTS if both else TOP_ROTS
    may_flip = set(as_list(s.get("back_parts")))
    edge = edge_parts(board, s)
    sides: dict = {}
    planes = plane_nets(board)
    refs = set(as_list(scope.get("refs")))
    parts: dict = {}
    # A part's own keep-out that forbids parts (a radio module's antenna area) travels with it: it joins the part's
    # box, so nothing else lands in it and it stays on the board.
    owned: dict = {}
    for z in board.get("zones", []):
        ko = z.get("keepout")
        if z.get("ref") and ko and not ko.get("footprints", True):
            owned.setdefault(z["ref"], []).extend(z["outline"])
    for f in board["footprints"]:
        rot = nearest_rot(f["rot_deg"])
        local = [rotate((x - f["x_mm"], y - f["y_mm"]), -f["rot_deg"]) for x, y in f["courtyard"] + owned.get(f["ref"], [])]
        pads = [(rotate((p["x_mm"] - f["x_mm"], p["y_mm"] - f["y_mm"]), -f["rot_deg"]), p["net"]) for p in f["pads"]]
        movable = rot is not None and not f["locked"] and (f["ref"] in refs if refs else True)
        back = f.get("layer") == "B.Cu"
        tht = any(p.get("drill_mm") for p in f["pads"])
        flips = both and movable and not tht and f["ref"] not in edge and (not may_flip or f["ref"] in may_flip)
        sides[f["ref"]] = {"fixed": None if flips else ("B" if back else "F"), "tht": tht, "start": "B" if back else "F"}

        def shapes_for(pts_local, pads_local):
            out = {}
            for R in TOP_ROTS:
                pts = [rotate(q, R) for q in pts_local] or [(0.0, 0.0)]
                xs, ys = [q[0] for q in pts], [q[1] for q in pts]
                out[R] = ((min(xs), min(ys), max(xs), max(ys)), [(*rotate(q, R), n) for q, n in pads_local])
            return out
        mine = shapes_for(local, pads)
        # On the other side the part is mirrored: its own y changes sign (KiCad's flip), then it turns as usual.
        other = shapes_for([(x, -y) for x, y in local], [((x, -y), n) for (x, y), n in pads])
        top, bottom = (other, mine) if back else (mine, other)
        if flips:
            shapes = {**top, **{BACK + R: v for R, v in bottom.items()}}
        else:  # one side only; with both sides on, its bottom codes mean the same as its top ones
            shapes = {**mine, **({BACK + R: v for R, v in mine.items()} if both else {})}
        code = (rot if rot is not None else 0) + (BACK if flips and back else 0)
        parts[f["ref"]] = place_opt.Part(ref=f["ref"], movable=movable, shapes=shapes, x=f["x_mm"], y=f["y_mm"],
                                         rot=code, halo=0.4 if movable else 0.0)
        if rot is None:  # an odd angle: keep its true box as a fixed obstacle
            xs, ys = [q[0] for q in f["courtyard"] + owned.get(f["ref"], [])], [q[1] for q in f["courtyard"] + owned.get(f["ref"], [])]
            box = (min(xs) - f["x_mm"], min(ys) - f["y_mm"], max(xs) - f["x_mm"], max(ys) - f["y_mm"])
            parts[f["ref"]].shapes = {R: (box, shapes[0][1]) for R in place_opt.ROTS}
    # Small parts sit by the IC they share the most signal nets with (decoupling caps, pull-ups).
    big = [f for f in board["footprints"] if len(f["pads"]) >= 6]
    for f in board["footprints"]:
        if len(f["pads"]) > 3 or not parts[f["ref"]].movable:
            continue
        mine = {p["net"] for p in f["pads"] if p["net"] and p["net"] not in planes}
        scored = sorted(((len(mine & {p["net"] for p in g["pads"]}), g["ref"]) for g in big if g["ref"] != f["ref"]), key=lambda t: (-t[0], t[1]))
        if scored and scored[0][0]:
            parts[f["ref"]].anchor = scored[0][1]
    # Keep-outs that forbid footprints are fixed obstacles.
    for k, z in enumerate(board.get("zones", [])):
        ko = z.get("keepout")
        if ko and not ko.get("footprints", True) and z["outline"] and not z.get("ref"):
            xs, ys = [q[0] for q in z["outline"]], [q[1] for q in z["outline"]]
            cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
            box = (min(xs) - cx, min(ys) - cy, max(xs) - cx, max(ys) - cy)
            parts[f"~keepout{k}"] = place_opt.Part(ref=f"~keepout{k}", movable=False, shapes={R: (box, []) for R in place_opt.ROTS}, x=cx, y=cy, rot=0, halo=0.0)
    x0, y0, x1, y1 = outline_box(board)
    e = s["edge_mm"] + 0.2
    return place_opt.Problem(parts=parts, area=(x0 + e, y0 + e, x1 - e, y1 - e), plane_nets=planes), parts, sides


def moves(board, sol, sides: dict | None = None) -> list[dict]:
    out = []
    for f in board["footprints"]:
        if f["ref"] in sol:
            x, y, code = sol[f["ref"]]
            rot = code % BACK
            s = (sides or {}).get(f["ref"])
            now = "B" if f.get("layer") == "B.Cu" else "F"
            side = (s["fixed"] or ("B" if code >= BACK else "F")) if s else now
            if abs(x - f["x_mm"]) > 1e-6 or abs(y - f["y_mm"]) > 1e-6 or (nearest_rot(f["rot_deg"]) or 0) != rot or side != now:
                out.append({"kind": "move_part", "ref": f["ref"], "x_mm": r4(x), "y_mm": r4(y), "rot_deg": rot,
                            **({"side": "bottom" if side == "B" else "top"} if side != now else {})})
    return out


def rip_up(board, moved: set[str]) -> list[dict]:
    """The routing a placement breaks: every track and via of the moved parts' nets, or for poured nets only
    the copper touching a moved pad."""
    planes = plane_nets(board)
    pads = [p for f in board["footprints"] if f["ref"] in moved for p in f["pads"] if p["net"]]
    nets = {p["net"] for p in pads if p["net"] not in planes}
    boxes = [(pad_box(p), pad_layers(p)) for p in pads if p["net"] in planes]
    on_moved = lambda x, y, layer: any(layer in ls and box_dist(b, x, y) == 0 for b, ls in boxes)
    ts = [t["uuid"] for t in board["tracks"] if t["net"] in nets or on_moved(t["x1_mm"], t["y1_mm"], t["layer"]) or on_moved(t["x2_mm"], t["y2_mm"], t["layer"])]
    vs = [v["uuid"] for v in board["vias"] if v["net"] in nets or any(box_dist(b, v["x_mm"], v["y_mm"]) == 0 for b, _ in boxes)]
    return [{"kind": "delete_track", "uuid": u} for u in sorted(ts)] + [{"kind": "delete_via", "uuid": u} for u in sorted(vs)]


FILL = 0.5  # the share of a grown board's area the parts' boxes (with their spacing) may take
GROW = 1.15  # how much wider and taller each retry makes the board
TRIES = 4


def with_outline(board: dict, box: tuple[float, float, float, float]) -> dict:
    """The board with its outline replaced by a rectangle."""
    x0, y0, x1, y1 = box
    c = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    return {**board, "outline": [{"a": list(c[i]), "b": list(c[(i + 1) % 4])} for i in range(4)]}


def grown(box, sx: float, sy: float) -> tuple[float, float, float, float]:
    """A box scaled about its centre, rounded outward to 0.5 mm."""
    x0, y0, x1, y1 = box
    cx, cy, hw, hh = (x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) * sx / 2, (y1 - y0) * sy / 2
    return (math.floor((cx - hw) * 2) / 2, math.floor((cy - hh) * 2) / 2, math.ceil((cx + hw) * 2) / 2, math.ceil((cy + hh) * 2) / 2)


def main() -> int:
    data = read_input()
    board, s, scope = data["board"], data["settings"], data["scope"]
    grow = bool(s.get("grow"))
    prob, parts, sides = problem(board, scope, s)
    movable = [r for r, p in parts.items() if p.movable]
    if not movable:
        emit("result", ops=[], summary="Nothing to place: every part in scope is locked", score={})
        return 0
    iterations = int(s.get("iterations") or min(150_000, 600 * len(movable) + 4000))
    first_box = outline_box(board)
    box = first_box
    outline_op: list[dict] = []
    if grow:
        # Too little room to start with: grow the board to what the parts need before annealing at all.
        pl = Placer(prob, int(data["seed"]), set(), sides)
        x0, y0, x1, y1 = prob.area
        need = sum((b[2] - b[0]) * (b[3] - b[1]) for b in (pl.box(r) for r in pl.refs)) / (2 if s.get("sides") == "both" else 1)
        have = max(1e-6, (x1 - x0) * (y1 - y0))
        if need > FILL * have:
            k = math.sqrt(need / (FILL * have))
            box = grown(first_box, k, k)
    for attempt in range(TRIES if grow else 1):
        if box != first_box:
            board_now = with_outline(board, box)
            outline_op = [{"kind": "set_outline", "x0_mm": box[0], "y0_mm": box[1], "x1_mm": box[2], "y1_mm": box[3]}]
            prob, parts, sides = problem(board_now, scope, s)
        else:
            board_now = board
        edge = {r for r in edge_parts(board_now, s) if parts[r].movable}
        pl = Placer(prob, int(data["seed"]) + attempt, edge, sides)
        if attempt == 0:
            start = pl.total()
            start_legal = all(pl.legal(r) for r in pl.movable)
        score = lambda c: {"wirelength_mm": round(c["wirelength"], 1), "overlap_mm2": round(c["overlap"], 2), "congestion": round(c["congestion"], 1),
                           "cost": round(c["cost"], 1), "start_wirelength_mm": round(start["wirelength"], 1), "parts": len(movable)}
        size = f"{box[2] - box[0]:.1f} × {box[3] - box[1]:.1f} mm"
        note = (f"Placing {len(movable)} part{'s' if len(movable) != 1 else ''}, {iterations} steps" if not outline_op
                else f"Placing {len(movable)} parts on a {size} board (grown from {first_box[2] - first_box[0]:.1f} × {first_box[3] - first_box[1]:.1f} mm)")
        emit("frame", ops=outline_op, replace=True, progress=0.0, score=score(pl.total()), note=note)
        # The annealer cools over one call; run it in chunks along the same schedule so the board can watch.
        # Overlap starts cheap and ends prohibitive: early on a big part (a battery holder, the module) can pass
        # through the small ones to where its nets want it; packed parts would otherwise pin it in place.
        # Steps scale with the board, so a part can cross it while the anneal is hot.
        x0, y0, x1, y1 = prob.area
        t0, t1, step0 = 4.0, 0.02, max(12.0, 0.35 * max(x1 - x0, y1 - y0))
        w_end, w_start = prob.w_overlap, float(s.get("overlap_start", 0.3))
        per = max(1, iterations // CHUNKS)
        last = 0.0
        began = time.time()

        def left(p: float) -> str:
            # Time left, judged from the time so far: shown once there is enough to judge by.
            el = time.time() - began
            if p < 0.05 or el < 2:
                return ""
            sec = el * (1 - p) / p
            return f" · about {max(1, round(sec))} s left" if sec < 90 else f" · about {round(sec / 60)} min left"

        def legalising(i: int, n: int, r: str) -> None:
            nonlocal last
            now = time.time()
            if now - last > 0.25:
                p = 0.9 + 0.1 * i / max(1, n)
                emit("frame", ops=outline_op + moves(board_now, pl.solution(), sides), replace=True, progress=round(p, 3), score=score(pl.total()),
                     note=f"Making parts legal: {r} ({i + 1} of {n}){left(p)}")
                last = now
        pl.on_legalize = legalising
        for k in range(CHUNKS):
            a, b = k / CHUNKS, (k + 1) / CHUNKS
            prob.w_overlap = w_start * (w_end / w_start) ** min(1.0, b / 0.8)
            if b <= 0.6:  # while the anneal is hot enough to settle what a jump disturbs
                pl.edge_jumps()
            pl.anneal(per, t0=t0 * (t1 / t0) ** a, t1=t0 * (t1 / t0) ** b, step0=max(0.5, step0 * (1 - a)))
            now = time.time()
            if now - last > 0.1 or k == CHUNKS - 1:
                emit("frame", ops=outline_op + moves(board_now, pl.solution(), sides), replace=True, progress=round(0.9 * b, 3), score=score(pl.total()),
                     note=f"Annealing, {k + 1} of {CHUNKS}{left(0.9 * b)}")
                last = now
        prob.w_overlap = w_end
        failed = pl.legalize()
        if not failed or not grow or attempt == TRIES - 1:
            break
        box = grown(box, GROW, GROW)
        emit("frame", ops=outline_op, replace=True, progress=0.0, score=score(pl.total()),
             note=f"{', '.join(failed[:6])} did not fit: trying a {box[2] - box[0]:.1f} × {box[3] - box[1]:.1f} mm board")
    board = board_now
    final = pl.total()
    if start_legal and not outline_op and final["cost"] >= start["cost"]:
        # The layout it started from was legal and better: keep it, rather than rip up routing for a worse one.
        emit("frame", ops=[], replace=True, progress=1.0, score=score(start), note="Kept the current layout")
        emit("result", ops=[], summary=(f"Placement found nothing better than the current layout (cost {start['cost']:.0f}; the best it found was "
                                        f"{final['cost']:.0f}, wire length {final['wirelength']:.0f} mm against {start['wirelength']:.0f}): nothing moved"),
             score={**score(start), "kept": 1}, failed=[])
        return 0
    mv = moves(board, pl.solution(), sides)
    emit("frame", ops=outline_op + mv, replace=True, progress=1.0, score=score(final), note="Legal" if not failed else f"Could not make {', '.join(failed)} legal")
    def blocked(r: str) -> str:
        what = sorted(o for o in pl.refs if o != r and pl.collide(r, o) and place_opt._overlap(pl.box(r, halo=False), pl.box(o, halo=False)))
        x0, y0, x1, y1 = prob.area
        bb = pl.box(r, halo=False)
        off = bb[0] < x0 or bb[1] < y0 or bb[2] > x1 or bb[3] > y1
        return f"{r} still overlaps {', '.join(o.lstrip('~') for o in what) or 'nothing'}{' and the board edge' if off else ''}" if what or off else f"{r} sits too close to its neighbours"
    moved = {m["ref"] for m in mv}
    rips = rip_up(board, moved)
    sc = score(final)
    sc["ripped"] = len(rips)
    flipped = sorted(m["ref"] for m in mv if m.get("side") == "bottom")
    if outline_op:
        sc["board_w_mm"], sc["board_h_mm"] = round(box[2] - box[0], 1), round(box[3] - box[1], 1)
    summary = (f"Place {len(moved)} part{'s' if len(moved) != 1 else ''}: wire length {start['wirelength']:.0f} → {final['wirelength']:.0f} mm"
               + (f", board grown from {first_box[2] - first_box[0]:.1f} × {first_box[3] - first_box[1]:.1f} to {box[2] - box[0]:.1f} × {box[3] - box[1]:.1f} mm" if outline_op else "")
               + (f", {len(flipped)} on the bottom ({', '.join(flipped[:8])}{'…' if len(flipped) > 8 else ''})" if flipped else "")
               + (f", {sum(1 for r in rips if r['kind'] == 'delete_track')} tracks to re-route" if rips else "")
               + (f"; {'; '.join(blocked(r) for r in failed)}" if failed else "")
               + ("; run it again with grow to make the board bigger" if failed and not grow else ""))
    emit("result", ops=outline_op + mv + rips if mv else [], summary=summary, score=sc, failed=failed)
    return 0


if __name__ == "__main__":
    random.seed(0)
    sys.exit(main())
