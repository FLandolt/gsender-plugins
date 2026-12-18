/**
 * The job seen from above, for putting tabs where you want them.
 *
 * - Click (or tap) on or near the path: a tab goes there.
 * - Drag a tab: it slides along the path (and can hop to another outline).
 * - Hold a tab for a moment, or right-click it: it goes.
 *
 * Points are kept in mm around the shape's centre, like the outlines, and snap to the nearest path
 * when the G-code is made, so they stay put when the bit or the threshold changes a little.
 */

import { type PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from "react";

import { type Gray, maskPreview } from "@shared/picture";

import type { Outline } from "./lib/outline";
import { nearestOnOutline, pointOnOutline, type TabSpan } from "./lib/tabs";

type Pt = { x: number; y: number };

const HOLD_MS = 550;

/** The black-and-white picture as an image URL, for the backdrop. */
const usePictureUrl = (picture: { gray: Gray; threshold: number; invert: boolean } | undefined): string | null => {
	const [url, setUrl] = useState<string | null>(null);
	useEffect(() => {
		if (!picture) {
			setUrl(null);
			return;
		}
		const m = maskPreview(picture.gray, picture.threshold, picture.invert, 360);
		// The shape faint, the rest transparent, so the path stands out on top.
		for (let i = 0; i < m.w * m.h; i += 1) {
			const shape = m.data[4 * i] < 128;
			m.data[4 * i] = m.data[4 * i + 1] = m.data[4 * i + 2] = 120;
			m.data[4 * i + 3] = shape ? 70 : 0;
		}
		const canvas = document.createElement("canvas");
		canvas.width = m.w;
		canvas.height = m.h;
		canvas.getContext("2d")?.putImageData(new ImageData(m.data as unknown as Uint8ClampedArray<ArrayBuffer>, m.w, m.h), 0, 0);
		setUrl(canvas.toDataURL());
	}, [picture?.gray, picture?.threshold, picture?.invert]);
	return url;
};

/** The stretch of path a tab covers, as SVG points (Y flipped). */
const spanPath = (o: Outline, t: TabSpan): string => {
	const n = Math.max(2, Math.ceil((t.end - t.start) / 0.5));
	const pts: string[] = [];
	for (let k = 0; k <= n; k += 1) {
		const p = pointOnOutline(o, t.start + ((t.end - t.start) * k) / n);
		pts.push(`${p.x.toFixed(3)},${(-p.y).toFixed(3)}`);
	}
	return pts.join(" ");
};

const TabEditor = ({
	outlines,
	spans,
	points,
	onChange,
	picture,
}: {
	/** Tool paths, mm around the shape's centre. */
	outlines: Outline[];
	/** The tabs as they will be cut, per outline. */
	spans: TabSpan[][];
	points: Pt[];
	onChange: (points: Pt[]) => void;
	/** For a picture shape: its size and the mask drawn faintly behind the path. */
	picture?: { gray: Gray; threshold: number; invert: boolean; width: number; height: number };
}) => {
	const svgRef = useRef<SVGSVGElement>(null);
	const pictureUrl = usePictureUrl(picture);
	const drag = useRef<{ index: number; startX: number; startY: number; moved: boolean; timer: number | null; pointerId: number } | null>(null);
	const [active, setActive] = useState<number | null>(null);

	const box = useMemo(() => {
		let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
		const add = (x: number, y: number) => {
			x0 = Math.min(x0, x);
			y0 = Math.min(y0, y);
			x1 = Math.max(x1, x);
			y1 = Math.max(y1, y);
		};
		for (const o of outlines) for (const v of o.vertices) add(v.x, v.y);
		if (picture) {
			add(-picture.width / 2, -picture.height / 2);
			add(picture.width / 2, picture.height / 2);
		}
		if (!Number.isFinite(x0)) return { x: -50, y: -50, w: 100, h: 100 };
		const m = Math.max(x1 - x0, y1 - y0) * 0.06 + 1;
		return { x: x0 - m, y: -y1 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + 2 * m };
	}, [outlines, picture]);
	// mm per screen pixel, for hit sizes that feel the same at any zoom.
	const [mmPerPx, setMmPerPx] = useState(1);
	useEffect(() => {
		const el = svgRef.current;
		if (!el) return;
		const measure = () => {
			const r = el.getBoundingClientRect();
			if (r.width > 0 && r.height > 0) setMmPerPx(Math.max(box.w / r.width, box.h / r.height));
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, [box]);

	const toMm = (e: { clientX: number; clientY: number }): Pt | null => {
		const el = svgRef.current;
		const m = el?.getScreenCTM();
		if (!el || !m) return null;
		const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
		return { x: p.x, y: -p.y };
	};
	const snap = (pt: Pt): { pt: Pt; dist: number } | null => {
		let best: { pt: Pt; dist: number } | null = null;
		for (const o of outlines) {
			const n = nearestOnOutline(o, pt);
			if (!best || n.dist < best.dist) best = { pt: { x: n.x, y: n.y }, dist: n.dist };
		}
		return best;
	};
	const remove = (index: number) => onChange(points.filter((_, i) => i !== index));
	const clearHold = () => {
		if (drag.current?.timer != null) window.clearTimeout(drag.current.timer);
		if (drag.current) drag.current.timer = null;
	};

	const startDrag = (index: number, e: ReactPointerEvent) => {
		svgRef.current?.setPointerCapture(e.pointerId);
		const timer = window.setTimeout(() => {
			// Held still: delete.
			if (drag.current && !drag.current.moved) {
				remove(drag.current.index);
				drag.current = null;
				setActive(null);
			}
		}, HOLD_MS);
		drag.current = { index, startX: e.clientX, startY: e.clientY, moved: false, timer, pointerId: e.pointerId };
		setActive(index);
	};

	const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
		if (e.button !== 0) return;
		const pt = toMm(e);
		if (!pt) return;
		// On a tab? Grab it.
		const hit = points.findIndex((p) => Math.hypot(p.x - pt.x, p.y - pt.y) < 12 * mmPerPx);
		if (hit >= 0) {
			startDrag(hit, e);
			return;
		}
		// Near the path? Put a new tab there, and let it be dragged straight away.
		const s = snap(pt);
		if (s && s.dist < 18 * mmPerPx) {
			const next = [...points, s.pt];
			onChange(next);
			startDrag(next.length - 1, e);
			if (drag.current) {
				// A new tab: holding it shouldn't delete it.
				clearHold();
				drag.current.moved = true;
			}
		}
	};
	const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
		const d = drag.current;
		if (!d || d.pointerId !== e.pointerId) return;
		if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 5) return;
		d.moved = true;
		clearHold();
		const pt = toMm(e);
		const s = pt && snap(pt);
		if (!s) return;
		onChange(points.map((p, i) => (i === d.index ? s.pt : p)));
	};
	const onPointerUp = () => {
		clearHold();
		drag.current = null;
		setActive(null);
	};
	const onContext = (e: React.MouseEvent<SVGSVGElement>) => {
		const pt = toMm(e);
		if (!pt) return;
		const hit = points.findIndex((p) => Math.hypot(p.x - pt.x, p.y - pt.y) < 12 * mmPerPx);
		if (hit >= 0) {
			e.preventDefault();
			remove(hit);
		}
	};
	const stroke = 2 * mmPerPx;
	return (
		<svg
			ref={svgRef}
			viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
			className="block h-64 w-full cursor-crosshair touch-none select-none rounded-xl border border-gray-200 bg-gray-50 dark:border-slate-800 dark:bg-slate-950"
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			onContextMenu={onContext}
			role="application"
			aria-label="Top view of the cut. Click the path to add a tab, drag a tab to move it, hold or right-click a tab to remove it."
		>
			{picture && pictureUrl && <image href={pictureUrl} x={-picture.width / 2} y={-picture.height / 2} width={picture.width} height={picture.height} preserveAspectRatio="none" style={{ imageRendering: "pixelated" }} />}
			{outlines.map((o, k) => (
				<polyline
					key={k}
					points={o.vertices.map((v) => `${v.x.toFixed(3)},${(-v.y).toFixed(3)}`).join(" ")}
					fill="none"
					className="stroke-gray-500 dark:stroke-slate-400"
					strokeWidth={stroke}
					strokeLinejoin="round"
				/>
			))}
			{outlines.map((o, k) =>
				(spans[k] ?? []).map((t, i) => (
					<polyline key={`${k}-${i}`} points={spanPath(o, t)} fill="none" stroke="#b08855" strokeWidth={stroke * 4} strokeLinecap="round" strokeLinejoin="round" opacity={0.9} />
				)),
			)}
			{points.map((p, i) => (
				<circle
					key={i}
					cx={p.x}
					cy={-p.y}
					r={(active === i ? 8 : 6) * mmPerPx}
					fill="#d4602a"
					stroke="white"
					strokeWidth={1.5 * mmPerPx}
					style={{ cursor: "grab" }}
				/>
			))}
		</svg>
	);
};

export default TabEditor;
