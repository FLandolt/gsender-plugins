/**
 * Vector shapes (from an SVG) on the same grids as pictures, but with exact edges.
 *
 * A pixel picture's edge is only known to the nearest pixel, so a distance transform of its black
 * and white mask is all there is. A vector shape's edge is known exactly, so here the distance from
 * each cell to the edge is measured to the true outline wherever it matters (within `band` of it),
 * and the outlines traced from that field follow the curves smoothly instead of in steps. Further
 * away the usual distance transform fills in; nothing there decides where the bit meets a wall.
 *
 * The filled elements are combined first (later ones paint over earlier ones; the threshold and
 * invert decide which fills are shape, as for a picture) with Clipper, into one clean set of rings.
 */

import * as ClipperLib from "clipper-lib";

import { distanceToOutside, type Gray, type Grid, type Pt, simplifyRing } from "./picture";
import { parseSvg, type SvgPath, type SvgShape } from "./svg";

const { Clipper, ClipType, PolyFillType, PolyType } = ClipperLib;

/** Clipper works in integers: user units are scaled so the frame's long side is this many. */
const INT_SIDE = 1e7;

const intScale = (s: SvgShape) => INT_SIDE / Math.max(s.w, s.h);

/** Each element's rings, cleaned into non-overlapping outlines (outer rings positive, holes negative). */
const normalised = new WeakMap<SvgPath, ClipperLib.Paths>();
const cleanPath = (s: SvgShape, p: SvgPath): ClipperLib.Paths => {
	let out = normalised.get(p);
	if (!out) {
		const k = intScale(s);
		const ints = p.rings.map((r) => r.map((pt) => ({ X: Math.round(pt.x * k), Y: Math.round(pt.y * k) })));
		out = Clipper.SimplifyPolygons(ints, p.fillRule === "evenodd" ? PolyFillType.pftEvenOdd : PolyFillType.pftNonZero);
		normalised.set(p, out);
	}
	return out;
};

export const isShapeGray = (gray: number, threshold: number, invert: boolean): boolean => (invert ? gray >= threshold : gray < threshold);

/**
 * The shape: what the filled elements whose colour counts as shape cover, after later elements
 * have painted over earlier ones, cut to the frame. Rings in mm, Y up, (0, 0) at the frame's
 * lower-left corner, `width` × `height` mm in all; they fill by the even-odd rule.
 */
export const vectorRegion = (s: SvgShape, threshold: number, invert: boolean, width: number, height: number): Pt[][] => {
	let region: ClipperLib.Paths = [];
	const run: ClipperLib.Paths = [];
	let runShape: boolean | null = null;
	const flush = () => {
		if (!run.length || runShape === null) return;
		const c = new Clipper();
		c.AddPaths(region, PolyType.ptSubject, true);
		c.AddPaths(run, PolyType.ptClip, true);
		const out: ClipperLib.Paths = [];
		c.Execute(runShape ? ClipType.ctUnion : ClipType.ctDifference, out, PolyFillType.pftPositive, PolyFillType.pftPositive);
		region = out;
		run.length = 0;
	};
	for (const p of s.paths) {
		const shape = isShapeGray(p.gray, threshold, invert);
		// Nothing painted yet: an element that isn't shape has nothing to cover.
		if (!shape && !region.length && runShape !== true) continue;
		if (shape !== runShape) flush();
		runShape = shape;
		run.push(...cleanPath(s, p));
	}
	flush();
	if (!region.length) return [];
	// Cut to the frame, like the edge of a picture.
	const k = intScale(s);
	const W = Math.round(s.w * k), H = Math.round(s.h * k);
	const c = new Clipper();
	c.AddPaths(region, PolyType.ptSubject, true);
	c.AddPaths([[{ X: 0, Y: 0 }, { X: W, Y: 0 }, { X: W, Y: H }, { X: 0, Y: H }]], PolyType.ptClip, true);
	const framed: ClipperLib.Paths = [];
	c.Execute(ClipType.ctIntersection, framed, PolyFillType.pftPositive, PolyFillType.pftNonZero);
	const kx = width / (s.w * k), ky = height / (s.h * k);
	return framed.filter((r) => r.length >= 3).map((r) => r.map((pt) => ({ x: pt.X * kx, y: height - pt.Y * ky })));
};

/** Calls `fill(j, i0, i1)` for each run of cells i0..i1 in row j whose centre is inside the rings (even-odd). */
const scanRows = (rings: Pt[][], w: number, h: number, fill: (j: number, i0: number, i1: number) => void) => {
	type E = { y0: number; y1: number; x0: number; slope: number };
	const edges: E[] = [];
	for (const r of rings)
		for (let k = 0; k < r.length; k += 1) {
			const a = r[k], b = r[(k + 1) % r.length];
			if (a.y === b.y) continue;
			const [lo, hi] = a.y < b.y ? [a, b] : [b, a];
			edges.push({ y0: lo.y, y1: hi.y, x0: lo.x, slope: (hi.x - lo.x) / (hi.y - lo.y) });
		}
	edges.sort((a, b) => a.y0 - b.y0);
	let active: E[] = [];
	let next = 0;
	const xs: number[] = [];
	for (let j = 0; j < h; j += 1) {
		const y = j + 0.5;
		while (next < edges.length && edges[next].y0 <= y) active.push(edges[next++]);
		active = active.filter((e) => e.y1 > y);
		xs.length = 0;
		for (const e of active) if (e.y0 <= y) xs.push(e.x0 + (y - e.y0) * e.slope);
		xs.sort((a, b) => a - b);
		for (let k = 0; k + 1 < xs.length; k += 2) {
			const i0 = Math.max(0, Math.ceil(xs[k] - 0.5)), i1 = Math.min(w - 1, Math.ceil(xs[k + 1] - 0.5) - 1);
			if (i1 >= i0) fill(j, i0, i1);
		}
	}
};

export type VectorField = {
	grid: Grid;
	/** 1 where a cell's centre is inside the shape. */
	mask: Uint8Array;
	/** Signed distance from each cell's centre to the shape's edge, in cells: positive inside. Exact within the band. */
	sd: Float32Array;
};

/**
 * The shape on a grid of square cells covering `width` × `height` mm plus `pad` mm all round (laid
 * out like makeGrid's), with the signed distance to its edge, exact within `band` mm of it.
 */
export const vectorField = (region: Pt[][], width: number, height: number, o: { maxCells: number; pad?: number; band: number }): VectorField => {
	const cell = Math.max(width, height) / o.maxCells;
	const padCells = Math.max(0, Math.ceil((o.pad ?? 0) / cell));
	const w = Math.max(1, Math.ceil(width / cell - 1e-9)) + 2 * padCells, h = Math.max(1, Math.ceil(height / cell - 1e-9)) + 2 * padCells;
	const x0 = -padCells * cell, y0 = -padCells * cell;
	// Rings in cell units (a cell's centre is at i + ½), simplified far below anything a bit can follow.
	const rings = region.map((r) => simplifyRing(r, cell * 0.01).map((pt) => ({ x: (pt.x - x0) / cell, y: (pt.y - y0) / cell })));

	const mask = new Uint8Array(w * h);
	scanRows(rings, w, h, (j, i0, i1) => mask.fill(1, j * w + i0, j * w + i1 + 1));

	// Exact distances near the edge: each segment marks the cells within the band of it.
	const B = o.band / cell;
	const d2 = new Float32Array(w * h).fill(Infinity);
	for (const r of rings)
		for (let k = 0; k < r.length; k += 1) {
			const a = r[k], b = r[(k + 1) % r.length];
			const dx = b.x - a.x, dy = b.y - a.y, ll = dx * dx + dy * dy || 1e-18;
			const i0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - B - 0.5)), i1 = Math.min(w - 1, Math.ceil(Math.max(a.x, b.x) + B - 0.5));
			const j0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - B - 0.5)), j1 = Math.min(h - 1, Math.ceil(Math.max(a.y, b.y) + B - 0.5));
			for (let j = j0; j <= j1; j += 1) {
				const py = j + 0.5;
				for (let i = i0; i <= i1; i += 1) {
					const px = i + 0.5;
					const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / ll));
					const ex = a.x + t * dx - px, ey = a.y + t * dy - py;
					const q = ex * ex + ey * ey;
					const idx = j * w + i;
					if (q < d2[idx]) d2[idx] = q;
				}
			}
		}

	// Further away, the distance transform of the mask (to the nearest cell centre across the edge, less half a cell).
	const inside = distanceToOutside(mask, w, h);
	const outside = distanceToOutside(mask.map((m) => (m ? 0 : 1)), w, h, false);
	const sd = new Float32Array(w * h);
	for (let i = 0; i < sd.length; i += 1) {
		const exact = Math.sqrt(d2[i]);
		const d = exact <= B ? exact : mask[i] ? inside[i] - 0.5 : outside[i] - 0.5;
		sd[i] = mask[i] ? d : -d;
	}
	const v = new Float32Array(w * h);
	for (let i = 0; i < v.length; i += 1) v[i] = mask[i] ? 0 : 255;
	return { grid: { w, h, cell, x0, y0, v, pad: padCells }, mask, sd };
};

/**
 * The SVG painted in grey levels (each filled element in the grey of its colour, white where
 * nothing is), at most `max` pixels on the long side: for the black-and-white preview and sizes.
 */
export const vectorGray = (s: SvgShape, max = 960): Gray => {
	const f = max / Math.max(s.w, s.h);
	const w = Math.max(1, Math.round(s.w * f)), h = Math.max(1, Math.round(s.h * f));
	const v = new Float32Array(w * h).fill(255);
	const k = f / intScale(s);
	for (const p of s.paths) {
		const rings = cleanPath(s, p).map((r) => r.map((pt) => ({ x: pt.X * k, y: pt.Y * k })));
		scanRows(rings, w, h, (j, i0, i1) => v.fill(p.gray, j * w + i0, j * w + i1 + 1));
	}
	return { w, h, v };
};

/** A picture as the plugins hold it: grey levels, and for an SVG the vector shape too. */
export type LoadedPicture = { name: string; gray: Gray; svg?: SvgShape };

export const isSvgFile = (file: File): boolean => file.type === "image/svg+xml" || /\.svg$/i.test(file.name);

/** Reads an SVG file (browser only). Throws with a message for the user when it has nothing to cut. */
export const readSvgPicture = async (file: File): Promise<LoadedPicture> => {
	const svg = parseSvg(await file.text());
	if (!svg.paths.length) throw new Error(svg.notes.length ? `The SVG has no filled shapes. ${svg.notes.join(" ")}` : "The SVG has no filled shapes.");
	return { name: file.name, gray: vectorGray(svg), svg };
};
