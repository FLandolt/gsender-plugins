import { describe, expect, it } from "vitest";

import { flattenPath, parseSvg, parseTransform } from "@shared/svg";
import { vectorGray, vectorRegion } from "@shared/vector";

import { generateGcode } from "./generate";
import { defaultParams, type Params } from "./params";
import { pictureOutlines } from "./picture";

const blank = { w: 1, h: 1, v: new Float32Array(1) };
const job = (patch: Partial<Params> = {}): Params => ({ ...defaultParams(), shape: "picture", size: 100, depth: 6, tabs: { ...defaultParams().tabs, perSide: 4 }, ...patch });

// A disc of radius 30 in the middle of a 100 × 100 frame.
const disc = parseSvg(`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="30"/></svg>`);

describe("SVG reading", () => {
	it("reads the frame, a physical width and the filled shapes", () => {
		const s = parseSvg(`<svg width="80mm" height="40mm" viewBox="0 0 160 80"><rect x="10" y="10" width="20" height="20" fill="#000"/><rect width="5" height="5" fill="none" stroke="black"/><text>Hi</text></svg>`);
		expect([s.w, s.h, s.widthMm]).toEqual([160, 80, 80]);
		expect(s.paths).toHaveLength(1);
		expect(s.notes.join(" ")).toMatch(/Text/);
		expect(s.notes.join(" ")).toMatch(/strokes/);
	});
	it("flattens curves within the tolerance", () => {
		const [ring] = flattenPath("M 10 0 A 10 10 0 0 1 -10 0 A 10 10 0 0 1 10 0 Z", [1, 0, 0, 1, 0, 0], 0.001);
		for (const pt of ring) expect(Math.hypot(pt.x, pt.y)).toBeCloseTo(10, 6);
		// Midpoints of chords sag at most the tolerance.
		for (let i = 0; i < ring.length; i += 1) {
			const a = ring[i], b = ring[(i + 1) % ring.length];
			expect(10 - Math.hypot((a.x + b.x) / 2, (a.y + b.y) / 2)).toBeLessThan(0.0011);
		}
	});
	it("reads compact path data, relative commands and arc flags without spaces", () => {
		const [ring] = flattenPath("m0 0h10v10h-10z", [1, 0, 0, 1, 0, 0], 0.01);
		expect(ring).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]);
		const arc = flattenPath("M0 0a5 5 0 105 5z", [1, 0, 0, 1, 0, 0], 0.01)[0];
		expect(arc[arc.length - 1]).toEqual({ x: 5, y: 5 });
	});
	it("applies transforms, groups and CSS classes", () => {
		expect(parseTransform("translate(10 20) scale(2)")).toEqual([2, 0, 0, 2, 10, 20]);
		const s = parseSvg(`<svg viewBox="0 0 100 100"><style>.w{fill:#fff}.k{fill:#111}</style><g transform="translate(50 0)"><rect class="k" width="10" height="10"/></g><rect class="w" x="0" y="0" width="5" height="5"/></svg>`);
		expect(s.paths[0].rings[0][0]).toEqual({ x: 50, y: 0 });
		expect(s.paths[0].gray).toBeLessThan(20);
		expect(s.paths[1].gray).toBe(255);
	});
	it("light fills paint over dark ones, by the threshold", () => {
		const s = parseSvg(`<svg viewBox="0 0 100 100"><rect width="100" height="100"/><circle cx="50" cy="50" r="20" fill="white"/></svg>`);
		const region = vectorRegion(s, 128, false, 100, 100);
		// The square with a round hole: an outer ring and a hole ring.
		expect(region).toHaveLength(2);
		const g = vectorGray(s, 100);
		expect(g.v[50 * 100 + 50]).toBe(255);
		expect(g.v[5 * 100 + 5]).toBe(0);
	});
	it("even-odd fill makes holes", () => {
		const s = parseSvg(`<svg viewBox="0 0 100 100"><path fill-rule="evenodd" d="M0 0H100V100H0Z M30 30H70V70H30Z"/></svg>`);
		const g = vectorGray(s, 100);
		expect(g.v[50 * 100 + 50]).toBe(255);
		expect(g.v[10 * 100 + 10]).toBe(0);
	});
});

describe("SVG outline", () => {
	it("outside cut follows the true circle, far closer than a picture can", () => {
		const o = pictureOutlines(job({ mode: "part" }), blank, disc);
		expect(o.rings).toHaveLength(1);
		for (const pt of o.rings[0]) expect(Math.abs(Math.hypot(pt.x, pt.y) - 32)).toBeLessThan(0.02);
	});
	it("inside cut too", () => {
		const o = pictureOutlines(job({ mode: "hole" }), blank, disc);
		expect(o.rings).toHaveLength(1);
		for (const pt of o.rings[0]) expect(Math.abs(Math.hypot(pt.x, pt.y) - 28)).toBeLessThan(0.02);
	});
	it("straight edges stay straight", () => {
		const sq = parseSvg(`<svg viewBox="0 0 100 100"><rect x="20" y="20" width="60" height="60"/></svg>`);
		const o = pictureOutlines(job({ mode: "hole" }), blank, sq);
		const xs = o.rings[0].map((pt) => pt.x);
		expect(Math.max(...xs)).toBeCloseTo(28, 2);
		expect(Math.min(...xs)).toBeCloseTo(-28, 2);
	});
	it("the threshold doesn't move a black shape's outline", () => {
		const a = pictureOutlines(job({ mode: "part", threshold: 10 }), blank, disc).rings;
		const b = pictureOutlines(job({ mode: "part", threshold: 245 }), blank, disc).rings;
		expect(a).toEqual(b);
	});
	it("an SVG with nothing counting as shape says so", () => {
		const o = pictureOutlines(job(), blank, parseSvg(`<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="white"/></svg>`));
		expect(o.empty).toBe(true);
	});
	it("writes G-code at the size set", () => {
		const p = job({ mode: "part", origin: "lower-left", size: 50 });
		const { gcode } = generateGcode(p, pictureOutlines(p, blank, disc));
		expect(gcode).not.toMatch(/NaN|undefined|Infinity/);
		expect(gcode).toMatch(/G1/);
	});
});
