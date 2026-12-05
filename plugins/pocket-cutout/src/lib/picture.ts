/**
 * The Picture shape: the shape in an image, cleared as a pocket.
 *
 * The picture is resampled onto a grid, turned black and white by the threshold, and the shared
 * clearing plans each level: rings from the middle outwards wherever the whole bit fits inside the shape, ending on
 * one pass around each outline. Each level ramps in along its first row, so the bit doesn't plunge
 * straight into the material.
 *
 * An SVG is planned from its true outline (see @shared/vector), so the walls follow its curves
 * instead of the steps of a pixel picture.
 */

import { planClearing, type PassPlan } from "@shared/clearing";
import { blurGrid, type Gray, type Grid, makeGrid, pictureSize, type Pt, thresholdMask } from "@shared/picture";
import type { SvgShape } from "@shared/svg";
import { vectorField, vectorRegion } from "@shared/vector";

import type { Params } from "./params";

export type PicturePocket = {
	passes: PassPlan[];
	/** The whole picture's size, mm. */
	width: number;
	height: number;
	/** Nothing in the picture counts as shape at this threshold. */
	empty: boolean;
	/** Share of the shape the bit can't reach because it is narrower than the bit. */
	missed: number;
};

export const planPicturePocket = (p: Params, gray: Gray, svg?: SvgShape): PicturePocket => {
	const { width, height } = pictureSize(svg ?? gray, p.sizeBy, p.size);
	let grid: Grid, target: Uint8Array, distance: Float32Array | undefined, region: Pt[][] | null = null;
	if (svg) {
		// The exact outline: the distance to the edge is measured to the true curves near the walls.
		region = vectorRegion(svg, p.threshold, p.invert, width, height);
		const cell = Math.max(width, height) / 500;
		const v = vectorField(region, width, height, { maxCells: 500, pad: cell, band: p.toolDiameter / 2 + 3 * cell });
		grid = v.grid;
		target = v.mask;
		distance = v.sd;
	} else {
		grid = blurGrid(makeGrid(gray, width, height, { maxCells: 400 }), 1);
		target = thresholdMask(grid, p.threshold, p.invert);
	}
	const { passes, reached } = planClearing(grid, target, [0, p.depth], { ...p, distance });
	let shape = 0, missed = 0;
	for (let i = 0; i < target.length; i += 1) {
		if (!target[i]) continue;
		shape += 1;
		if (!reached[i]) missed += 1;
	}
	return { passes, width, height, empty: region ? region.length === 0 : shape === 0, missed: shape ? missed / shape : 0 };
};
