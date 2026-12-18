/**
 * The finishing pass along the walls, shared by the clearing strategies. (Adaptive clearing itself is
 * in wavefront.ts.)
 */

import { fairRing, type Grid, pointInRing, type Pt, ringArea, ringsToMm, simplifyRing, traceContours } from "./picture";

type Stroke = Pt[];

/** The walls (where `field` crosses 0) as closed rings with the area on their right: climb milling. */
export const wallRings = (grid: Grid, field: Float32Array): Stroke[] => {
	const rings = ringsToMm(grid, traceContours(field, grid.w, grid.h))
		// Evened out first, so the pass doesn't zigzag over the grid's steps (see fairRing).
		.map((ring) => simplifyRing(fairRing(ring, grid.cell, { maxShift: grid.cell * 0.3 }), grid.cell * 0.15))
		.filter((ring) => ring.length >= 3);
	return rings.map((ring) => {
		const hole = rings.filter((o) => o !== ring && pointInRing(ring[0], o)).length % 2 === 1;
		const pts = hole !== ringArea(ring) > 0 ? [...ring].reverse() : ring;
		return [...pts, pts[0]];
	});
};
