/**
 * The Picture shape: the outline of the shape in an image, as the path the bit's centre follows.
 *
 * The picture is resampled onto a grid with room around it, turned black and white by the threshold,
 * and a distance transform measures how far every cell is from the shape's edge. The path is where
 * that distance equals the bit's radius: outside the shape for an outside cut (the shape is kept),
 * inside it for an inside cut (the shape is removed). Marching squares place it smoothly between
 * cells. Only outer outlines are cut: holes inside the shape stay, so it comes out in one piece.
 *
 * An SVG is traced from its true outline instead (see @shared/vector): the distance to the edge is
 * exact near it, so the path follows the curves without the steps of a pixel picture.
 *
 * Coordinates are mm with (0, 0) at the centre of the picture's rectangle, like the rectangle and
 * circle outlines, so zeroing works the same way.
 */

import { distanceToOutside, fairRing, type Gray, type Grid, outerRings, pictureSize, type Pt, ringArea, ringsToMm, shapeMask, simplifyRing, traceContours } from "@shared/picture";

import type { SvgShape } from "@shared/svg";
import { vectorField, vectorRegion } from "@shared/vector";

import type { Outline, Vertex } from "./outline";
import type { Params } from "./params";

export type PictureOutlines = {
	/** Counter-clockwise closed paths for the bit's centre, around (0, 0) = the picture's centre. */
	rings: Pt[][];
	/** The whole picture's size, mm. */
	width: number;
	height: number;
	/** True when nothing in the picture counts as shape at this threshold. */
	empty: boolean;
};

export const pictureOutlines = (p: Params, gray: Gray, svg?: SvgShape): PictureOutlines => {
	const { width, height } = pictureSize(svg ?? gray, p.sizeBy, p.size);
	const r = p.toolDiameter / 2;
	let grid: Grid, field: Float32Array, rc: number, empty: boolean;
	if (svg) {
		const region = vectorRegion(svg, p.threshold, p.invert, width, height);
		const v = vectorField(region, width, height, { maxCells: 600, pad: r + 2, band: r + (Math.max(width, height) / 600) * 3 });
		grid = v.grid;
		empty = region.length === 0;
		rc = r / grid.cell;
		// The path is where the distance to the edge is the bit's radius: outside it, or inside.
		field = v.sd.map((d) => (p.mode === "part" ? rc + d : d - rc));
	} else {
		let mask: Uint8Array;
		({ grid, mask } = shapeMask(gray, p.threshold, p.invert, width, height, { maxCells: 500, pad: r + 2 }));
		empty = !mask.some((m) => m === 1);
		rc = r / grid.cell;
		field = rasterField(p, grid, mask, rc);
	}
	// The larger of a picture pixel and a grid cell, mm: the size of the steps in the traced outline.
	const px = Math.max(grid.cell, svg ? 0 : width / gray.w);
	const rings = outerRings(ringsToMm(grid, traceContours(field, grid.w, grid.h)))
		// A pixel picture's outline is evened out first: its pixel steps would make the path zigzag
		// (see fairRing). The smoothing reaches over a few pixels of the picture or cells of the grid.
		.map((ring) => (svg ? simplifyRing(ring, grid.cell * 0.05) : simplifyRing(fairRing(ring, grid.cell, { sigma: 3 * px, maxShift: 0.6 * px }), Math.min(0.15 * px, 0.05))))
		// Specks smaller than the bit are left out.
		.filter((ring) => ring.length >= 3 && Math.abs(ringArea(ring)) > p.toolDiameter * p.toolDiameter * 0.25)
		.map((ring) => {
			const centred = ring.map((pt) => ({ x: pt.x - width / 2, y: pt.y - height / 2 }));
			return ringArea(centred) < 0 ? centred.reverse() : centred;
		});
	return { rings, width, height, empty };
};

/** The pixel picture's field: the distance transform of its mask, less the bit's radius. */
const rasterField = (p: Params, grid: Grid, mask: Uint8Array, rc: number): Float32Array => {
	const field = new Float32Array(mask.length);
	if (p.mode === "part") {
		// Distance from each cell outside the shape to the shape; the edge sits half a cell from a cell centre.
		const notShape = mask.map((m) => (m ? 0 : 1));
		const d = distanceToOutside(notShape, grid.w, grid.h, false);
		for (let i = 0; i < field.length; i += 1) field[i] = rc - (d[i] - 0.5);
	} else {
		const d = distanceToOutside(mask, grid.w, grid.h);
		for (let i = 0; i < field.length; i += 1) field[i] = d[i] - 0.5 - rc;
	}
	return field;
};

/** A closed ring as an Outline (no straight sides, no arcs), starting at its lowest-left point. */
export const ringOutline = (ring: Pt[]): Outline => {
	let start = 0;
	ring.forEach((pt, i) => {
		const b = ring[start];
		if (pt.y < b.y - 1e-9 || (Math.abs(pt.y - b.y) < 1e-9 && pt.x < b.x)) start = i;
	});
	const pts = [...ring.slice(start), ...ring.slice(0, start), ring[start]];
	const vertices: Vertex[] = [];
	let s = 0;
	pts.forEach((pt, i) => {
		if (i > 0) s += Math.hypot(pt.x - pts[i - 1].x, pt.y - pts[i - 1].y);
		vertices.push({ x: pt.x, y: pt.y, s });
	});
	return { vertices, length: s, sides: [], arcs: [] };
};
