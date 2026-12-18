import { describe, expect, it } from "vitest";

import { mergeSaved } from "@shared/persist";
import { type RawImage, toGray } from "@shared/picture";

import { allTabSpans, autoTabPoints, generateGcode, toolOutlines } from "./generate";
import { check, defaultParams, type Params } from "./params";
import { pictureOutlines } from "./picture";

const picture = (w: number, h: number, grey: (x: number, y: number) => number): RawImage => {
	const data = new Uint8ClampedArray(w * h * 4);
	for (let y = 0; y < h; y += 1)
		for (let x = 0; x < w; x += 1) {
			const v = grey(x, y), i = 4 * (y * w + x);
			data[i] = data[i + 1] = data[i + 2] = v;
			data[i + 3] = 255;
		}
	return { width: w, height: h, data };
};

// A disc in an 800 px picture, cut 100 mm wide: the pixel steps used to make the path zigzag.
const disc = toGray(picture(800, 800, (x, y) => (Math.hypot(x - 400, y - 400) < 300 ? 0 : 255)));
const job = (patch: Partial<Params> = {}): Params => ({ ...defaultParams(), shape: "picture", size: 100, depth: 6, ...patch });

const turns = (ring: { x: number; y: number }[]) =>
	ring.map((b, i) => {
		const a = ring[(i - 1 + ring.length) % ring.length], c = ring[(i + 1) % ring.length];
		let d = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
		while (d > Math.PI) d -= 2 * Math.PI;
		while (d < -Math.PI) d += 2 * Math.PI;
		return (d * 180) / Math.PI;
	});

describe("smooth picture paths", () => {
	for (const mode of ["part", "hole"] as const) {
		it(`a circle's path turns the same way at every vertex, gently (${mode})`, () => {
			const ring = pictureOutlines(job({ mode }), disc).rings[0];
			const t = turns(ring);
			// Counter-clockwise: every turn is left; no zigzag back and forth.
			for (const d of t) expect(d).toBeGreaterThan(-0.5);
			expect(Math.max(...t)).toBeLessThan(8);
		});
	}
	it("keeps the sharp corners of an inside cut", () => {
		// A black 60 × 60 mm square in a 100 mm picture; the bit's centre runs 2 mm inside it.
		const sq = toGray(picture(400, 400, (x, y) => (Math.abs(x - 200) < 120 && Math.abs(y - 200) < 120 ? 0 : 255)));
		const ring = pictureOutlines(job({ mode: "hole" }), sq).rings[0];
		const corner = Math.min(...ring.map((p) => Math.hypot(p.x - 28, p.y - 28)));
		expect(corner).toBeLessThan(0.3);
	});
	it("stays on the circle", () => {
		const ring = pictureOutlines(job({ mode: "part" }), disc).rings[0];
		for (const p of ring) expect(Math.abs(Math.hypot(p.x, p.y) - 39.5)).toBeLessThan(0.2);
	});
});

describe("tabs placed by hand", () => {
	const rect = (patch: Partial<Params["tabs"]> = {}): Params => ({ ...defaultParams(), depth: 6, tabs: { ...defaultParams().tabs, placement: "manual", ...patch } });
	it("puts a tab centred on the nearest place on the path", () => {
		const p = rect({ points: [{ x: 5, y: 30 }] });
		const [path] = toolOutlines(p);
		const [{ spans }] = allTabSpans(p, [path]);
		expect(spans).toHaveLength(1);
		expect(spans[0].end - spans[0].start).toBeCloseTo(8);
	});
	it("no points: no tabs, and a warning", () => {
		const g = generateGcode(rect({ points: [] }));
		expect(check(rect({ points: [] })).warnings.join(" ")).toMatch(/No tabs placed/);
		expect(g.gcode).not.toMatch(/Tabs:/);
	});
	it("auto-place gives the same tabs as the automatic layout", () => {
		const auto = { ...defaultParams(), depth: 6 };
		const paths = toolOutlines(auto);
		const pts = autoTabPoints(auto, paths);
		expect(pts).toHaveLength(4);
		const manual = { ...auto, tabs: { ...auto.tabs, placement: "manual" as const, points: pts } };
		const a = allTabSpans(auto, paths)[0].spans, m = allTabSpans(manual, paths)[0].spans;
		m.forEach((t, i) => expect(t.start).toBeCloseTo(a[i].start, 3));
	});
	it("tabs that touch merge into one", () => {
		const p = rect({ points: [{ x: 0, y: -22 }, { x: 2, y: -22 }] });
		expect(allTabSpans(p, toolOutlines(p))[0].spans).toHaveLength(1);
	});
});

describe("saved settings", () => {
	it("fill in new settings from the defaults and drop unknown ones", () => {
		const d = defaultParams();
		const saved = { width: 99, bogus: 1, depth: "x", tabs: { length: 5, extra: true } };
		const m = mergeSaved(d, saved);
		expect(m.width).toBe(99);
		expect(m.depth).toBe(d.depth);
		expect(m.tabs.length).toBe(5);
		expect(m.tabs.placement).toBe("auto");
		expect("bogus" in m).toBe(false);
		expect("extra" in m.tabs).toBe(false);
	});
});
