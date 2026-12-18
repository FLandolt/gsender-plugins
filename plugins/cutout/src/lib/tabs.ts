import { arcPoint, type Outline, type Side } from "./outline";

export type TabSpan = { start: number; end: number };

/**
 * Tabs sit on the straight sides: one per side is centred, more are spread
 * evenly. A side too short to hold a tab with some margin is skipped, and
 * reported so the UI can say so.
 */
export const placeTabs = (
	sides: Side[],
	perSide: number,
	length: number,
): { spans: TabSpan[]; skippedSides: number } => {
	const spans: TabSpan[] = [];
	let skippedSides = 0;
	for (const side of sides) {
		const room = side.end - side.start;
		// Keep a tab clear of the corners by at least half its own length.
		if (room < length * (perSide + 1)) {
			skippedSides += 1;
			continue;
		}
		for (let i = 1; i <= perSide; i += 1) {
			const centre = side.start + (room * i) / (perSide + 1);
			spans.push({ start: centre - length / 2, end: centre + length / 2 });
		}
	}
	return { spans: spans.sort((a, b) => a.start - b.start), skippedSides };
};

/**
 * Tabs on a closed path with no straight sides (a circle): `count` of them spread
 * evenly, half a gap in from the start so none straddles it. If they would be too
 * close together (each needs half its own length of cut between it and the next),
 * none are placed and all are reported as skipped.
 */
export const placeTabsEvenly = (
	pathLength: number,
	count: number,
	length: number,
): { spans: TabSpan[]; skippedSides: number } => {
	const gap = pathLength / count;
	if (gap < length * 1.5) return { spans: [], skippedSides: count };
	const spans: TabSpan[] = [];
	for (let i = 0; i < count; i += 1) {
		const centre = gap * (i + 0.5);
		spans.push({ start: centre - length / 2, end: centre + length / 2 });
	}
	return { spans, skippedSides: 0 };
};

/** The point at path position `s` (on a corner or circle, exactly on its arc). */
export const pointOnOutline = (outline: Outline, s: number): { x: number; y: number } => {
	const arc = outline.arcs.find((a) => s > a.s0 && s < a.s1);
	if (arc) return arcPoint(arc, s);
	const vs = outline.vertices;
	let i = 1;
	while (i < vs.length - 1 && vs[i].s < s) i += 1;
	const a = vs[i - 1], b = vs[i];
	const t = b.s === a.s ? 0 : (s - a.s) / (b.s - a.s);
	return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
};

/** The nearest place on the path to `pt`: its path position and how far away it is. */
export const nearestOnOutline = (outline: Outline, pt: { x: number; y: number }): { s: number; x: number; y: number; dist: number } => {
	let best = { s: 0, x: outline.vertices[0]?.x ?? 0, y: outline.vertices[0]?.y ?? 0, dist: Infinity };
	const vs = outline.vertices;
	for (let i = 1; i < vs.length; i += 1) {
		const a = vs[i - 1], b = vs[i];
		const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
		const t = l2 > 0 ? Math.min(1, Math.max(0, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / l2)) : 0;
		const x = a.x + dx * t, y = a.y + dy * t, d = Math.hypot(pt.x - x, pt.y - y);
		if (d < best.dist) best = { s: a.s + (b.s - a.s) * t, x, y, dist: d };
	}
	return best;
};

/**
 * Tabs where the user put them: each point goes to the nearest path, and a tab of `length` is
 * centred on the nearest place on it. A tab is kept clear of the path's start (it is moved along
 * a little) so it doesn't straddle the lap change; tabs that would overlap are merged.
 */
export const placeTabsAt = (outlines: Outline[], points: { x: number; y: number }[], length: number): { spans: TabSpan[]; skippedSides: number }[] => {
	const centres: number[][] = outlines.map(() => []);
	for (const pt of points) {
		let best = -1, bestD = Infinity, bestS = 0;
		outlines.forEach((o, k) => {
			const n = nearestOnOutline(o, pt);
			if (n.dist < bestD) {
				bestD = n.dist;
				best = k;
				bestS = n.s;
			}
		});
		if (best >= 0) centres[best].push(bestS);
	}
	return outlines.map((o, k) => {
		if (o.length < length * 1.5) return { spans: [], skippedSides: centres[k].length };
		const spans = centres[k]
			.map((c) => Math.min(o.length - length / 2 - 1e-6, Math.max(length / 2 + 1e-6, c)))
			.sort((a, b) => a - b)
			.map((c) => ({ start: c - length / 2, end: c + length / 2 }));
		const merged: TabSpan[] = [];
		for (const t of spans) {
			const last = merged[merged.length - 1];
			if (last && t.start <= last.end + 1e-6) last.end = Math.max(last.end, t.end);
			else merged.push({ ...t });
		}
		return { spans: merged, skippedSides: 0 };
	});
};
