/**
 * SVG files as vector shapes, for the Picture shape of Cutout and Pocket Cutout.
 *
 * A pixel picture has stair-stepped edges, and the cut follows them. An SVG holds the true curves,
 * so it is read as geometry instead: every filled element (path, rect, circle, ellipse, polygon,
 * polyline, and <use> copies of them) is flattened into closed rings, finely enough that the chords
 * stay within 1/20 000 of the picture's size of the curve, with all transforms applied.
 *
 * Only filled areas count, like the black of a picture: strokes and text are skipped (with a note
 * saying so). Each filled element gets the grey of its fill colour, so the same threshold and invert
 * as for a picture decide what is shape; later elements paint over earlier ones.
 *
 * Pure functions on strings (a small XML reader is included), so they run the same in the browser
 * and in tests. Coordinates are the SVG's user units, Y down, with (0, 0) at the viewBox's corner.
 */

import type { Pt } from "./picture";

/** One filled element: its rings (closed, last point not repeated) and how they fill. */
export type SvgPath = { rings: Pt[][]; fillRule: "nonzero" | "evenodd"; gray: number };

export type SvgShape = {
	/** The viewBox's size in user units: the frame of the picture. */
	w: number;
	h: number;
	/** Filled elements in painting order. */
	paths: SvgPath[];
	/** The real width in mm, when the file states one in mm, cm, in, pt or pc. */
	widthMm?: number;
	/** Things in the file that were left out. */
	notes: string[];
};

// ---------------------------------------------------------------------------------------------
// A small XML reader: elements, attributes and text. Enough for SVG files from drawing programs.

export type XmlNode = { name: string; attrs: Record<string, string>; children: XmlNode[]; text: string };

const decode = (s: string): string =>
	s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
		const l = e.toLowerCase();
		if (l[0] === "#") return String.fromCodePoint(l[1] === "x" ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10));
		return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[l] ?? "";
	});

export const parseXml = (src: string): XmlNode => {
	const root: XmlNode = { name: "#root", attrs: {}, children: [], text: "" };
	const stack = [root];
	const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^[>]|\[[\s\S]*?\])*>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/gi;
	let m: RegExpExecArray | null;
	while ((m = re.exec(src))) {
		const top = stack[stack.length - 1];
		if (m[1] !== undefined) top.text += m[1];
		else if (m[6] !== undefined) top.text += decode(m[6]);
		else if (m[3]) {
			if (m[2]) {
				// Closing tag: pop back to the matching element (tolerates small mistakes).
				for (let k = stack.length - 1; k > 0; k -= 1)
					if (stack[k].name === m[3]) {
						stack.length = k;
						break;
					}
				continue;
			}
			const attrs: Record<string, string> = {};
			const ar = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
			let a: RegExpExecArray | null;
			while ((a = ar.exec(m[4] ?? ""))) attrs[a[1]] = decode(a[2] ?? a[3] ?? "");
			const node: XmlNode = { name: m[3].replace(/^svg:/, ""), attrs, children: [], text: "" };
			top.children.push(node);
			if (!m[5]) stack.push(node);
		}
	}
	return root;
};

// ---------------------------------------------------------------------------------------------
// Transforms: [a, b, c, d, e, f] maps (x, y) to (a·x + c·y + e, b·x + d·y + f).

export type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export const multiply = (m: Matrix, n: Matrix): Matrix => [
	m[0] * n[0] + m[2] * n[1],
	m[1] * n[0] + m[3] * n[1],
	m[0] * n[2] + m[2] * n[3],
	m[1] * n[2] + m[3] * n[3],
	m[0] * n[4] + m[2] * n[5] + m[4],
	m[1] * n[4] + m[3] * n[5] + m[5],
];

const apply = (m: Matrix, x: number, y: number): Pt => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi;

const numbers = (s: string): number[] => (s.match(NUMBER) ?? []).map(Number);

export const parseTransform = (s: string | undefined): Matrix => {
	let m = IDENTITY;
	if (!s) return m;
	const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/gi;
	let t: RegExpExecArray | null;
	while ((t = re.exec(s))) {
		const v = numbers(t[2]);
		const rad = ((v[0] ?? 0) * Math.PI) / 180;
		let n: Matrix = IDENTITY;
		switch (t[1].toLowerCase()) {
			case "matrix":
				if (v.length >= 6) n = [v[0], v[1], v[2], v[3], v[4], v[5]];
				break;
			case "translate":
				n = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0];
				break;
			case "scale":
				n = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0];
				break;
			case "rotate": {
				const r: Matrix = [Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), 0, 0];
				n = v.length >= 3 ? multiply(multiply([1, 0, 0, 1, v[1], v[2]], r), [1, 0, 0, 1, -v[1], -v[2]]) : r;
				break;
			}
			case "skewx":
				n = [1, 0, Math.tan(rad), 1, 0, 0];
				break;
			case "skewy":
				n = [1, Math.tan(rad), 0, 1, 0, 0];
				break;
		}
		m = multiply(m, n);
	}
	return m;
};

/** How much the matrix can stretch a length, at most. */
const stretch = (m: Matrix): number => Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3]), 1e-12);

// ---------------------------------------------------------------------------------------------
// Path data → rings.

/**
 * Flattens SVG path data into closed rings, through the matrix `m`, with chords within `tol`
 * (in the units after the transform) of the true curve. Open subpaths are closed, as a fill does.
 */
export const flattenPath = (d: string, m: Matrix, tol: number): Pt[][] => {
	const rings: Pt[][] = [];
	let ring: Pt[] = [];
	const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) ?? [];
	let k = 0;
	let cx = 0, cy = 0, sx = 0, sy = 0;
	// The last control point, for the smooth curve commands.
	let qx = 0, qy = 0, lastCmd = "";
	const close = () => {
		if (ring.length >= 3) rings.push(ring);
		ring = [];
	};
	const add = (x: number, y: number) => {
		const p = apply(m, x, y);
		const last = ring[ring.length - 1];
		if (!last || Math.abs(last.x - p.x) > 1e-12 || Math.abs(last.y - p.y) > 1e-12) ring.push(p);
	};
	const sc = stretch(m);
	const cubic = (x1: number, y1: number, x2: number, y2: number, x: number, y: number) => {
		const dd = Math.max(Math.hypot(cx - 2 * x1 + x2, cy - 2 * y1 + y2), Math.hypot(x1 - 2 * x2 + x, y1 - 2 * y2 + y)) * sc;
		const n = Math.min(2000, Math.max(1, Math.ceil(Math.sqrt((0.75 * dd) / tol))));
		for (let i = 1; i <= n; i += 1) {
			const t = i / n, u = 1 - t;
			add(u * u * u * cx + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x, u * u * u * cy + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y);
		}
	};
	const quad = (x1: number, y1: number, x: number, y: number) => {
		const dd = Math.hypot(cx - 2 * x1 + x, cy - 2 * y1 + y) * sc;
		const n = Math.min(2000, Math.max(1, Math.ceil(Math.sqrt(dd / (4 * tol)))));
		for (let i = 1; i <= n; i += 1) {
			const t = i / n, u = 1 - t;
			add(u * u * cx + 2 * u * t * x1 + t * t * x, u * u * cy + 2 * u * t * y1 + t * t * y);
		}
	};
	const arc = (rx: number, ry: number, phiDeg: number, large: boolean, sweep: boolean, x: number, y: number) => {
		// SVG arc implementation notes (F.6): endpoint to centre parametrisation.
		rx = Math.abs(rx);
		ry = Math.abs(ry);
		if (rx < 1e-12 || ry < 1e-12) {
			add(x, y);
			return;
		}
		const phi = (phiDeg * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
		const dx = (cx - x) / 2, dy = (cy - y) / 2;
		const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
		const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
		if (lambda > 1) {
			rx *= Math.sqrt(lambda);
			ry *= Math.sqrt(lambda);
		}
		const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
		const co = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / (rx * rx * y1 * y1 + ry * ry * x1 * x1)));
		const ccx = (co * rx * y1) / ry, ccy = (-co * ry * x1) / rx;
		const ox = cos * ccx - sin * ccy + (cx + x) / 2, oy = sin * ccx + cos * ccy + (cy + y) / 2;
		const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
		const t1 = ang(1, 0, (x1 - ccx) / rx, (y1 - ccy) / ry);
		let dt = ang((x1 - ccx) / rx, (y1 - ccy) / ry, (-x1 - ccx) / rx, (-y1 - ccy) / ry);
		if (!sweep && dt > 0) dt -= 2 * Math.PI;
		if (sweep && dt < 0) dt += 2 * Math.PI;
		const r = Math.max(rx, ry) * sc;
		const step = r > tol ? 2 * Math.acos(Math.max(-1, 1 - tol / r)) : Math.PI / 2;
		const n = Math.min(4000, Math.max(1, Math.ceil(Math.abs(dt) / step)));
		for (let i = 1; i < n; i += 1) {
			const t = t1 + (dt * i) / n;
			const ex = rx * Math.cos(t), ey = ry * Math.sin(t);
			add(ox + cos * ex - sin * ey, oy + sin * ex + cos * ey);
		}
		add(x, y);
	};
	const isNum = (i: number) => i < tokens.length && !/^[a-z]$/i.test(tokens[i]);
	const num = () => Number(tokens[k++]);
	// Arc flags may be written without separators ("a1 1 0 011 1"): split them off one digit at a time.
	const flag = () => {
		const t = tokens[k];
		if (t.length > 1 && (t[0] === "0" || t[0] === "1")) {
			tokens[k] = t.slice(1);
			return t[0] === "1";
		}
		k += 1;
		return Number(t) !== 0;
	};
	let cmd = "";
	while (k < tokens.length) {
		if (!isNum(k)) cmd = tokens[k++];
		else if (!cmd) {
			k += 1;
			continue;
		}
		const rel = cmd === cmd.toLowerCase();
		const ox = rel ? cx : 0, oy = rel ? cy : 0;
		const C = cmd.toUpperCase();
		if (C === "Z") {
			close();
			cx = sx;
			cy = sy;
			lastCmd = "Z";
			// Z takes no numbers: stray ones after it are skipped.
			cmd = "";
			continue;
		}
		if (!isNum(k)) break;
		switch (C) {
			case "M": {
				close();
				cx = ox + num();
				cy = oy + num();
				sx = cx;
				sy = cy;
				add(cx, cy);
				// Further pairs are linetos.
				cmd = rel ? "l" : "L";
				break;
			}
			case "L":
				if (!ring.length) add(cx, cy);
				cx = ox + num();
				cy = oy + num();
				add(cx, cy);
				break;
			case "H":
				if (!ring.length) add(cx, cy);
				cx = ox + num();
				add(cx, cy);
				break;
			case "V":
				if (!ring.length) add(cx, cy);
				cy = oy + num();
				add(cx, cy);
				break;
			case "C": {
				if (!ring.length) add(cx, cy);
				const x1 = ox + num(), y1 = oy + num(), x2 = ox + num(), y2 = oy + num(), x = ox + num(), y = oy + num();
				cubic(x1, y1, x2, y2, x, y);
				qx = x2;
				qy = y2;
				cx = x;
				cy = y;
				break;
			}
			case "S": {
				if (!ring.length) add(cx, cy);
				const smooth = /[CS]/i.test(lastCmd);
				const x1 = smooth ? 2 * cx - qx : cx, y1 = smooth ? 2 * cy - qy : cy;
				const x2 = ox + num(), y2 = oy + num(), x = ox + num(), y = oy + num();
				cubic(x1, y1, x2, y2, x, y);
				qx = x2;
				qy = y2;
				cx = x;
				cy = y;
				break;
			}
			case "Q": {
				if (!ring.length) add(cx, cy);
				const x1 = ox + num(), y1 = oy + num(), x = ox + num(), y = oy + num();
				quad(x1, y1, x, y);
				qx = x1;
				qy = y1;
				cx = x;
				cy = y;
				break;
			}
			case "T": {
				if (!ring.length) add(cx, cy);
				const smooth = /[QT]/i.test(lastCmd);
				const x1 = smooth ? 2 * cx - qx : cx, y1 = smooth ? 2 * cy - qy : cy;
				const x = ox + num(), y = oy + num();
				quad(x1, y1, x, y);
				qx = x1;
				qy = y1;
				cx = x;
				cy = y;
				break;
			}
			case "A": {
				if (!ring.length) add(cx, cy);
				const rx = num(), ry = num(), phi = num();
				const large = flag(), sweep = flag();
				const x = ox + num(), y = oy + num();
				arc(rx, ry, phi, large, sweep, x, y);
				cx = x;
				cy = y;
				break;
			}
			default:
				k += 1;
		}
		lastCmd = C;
	}
	close();
	// A ring that ends on its start point doesn't repeat it.
	for (const r of rings) {
		const a = r[0], b = r[r.length - 1];
		if (r.length > 1 && Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9) r.pop();
	}
	return rings.filter((r) => r.length >= 3);
};

// ---------------------------------------------------------------------------------------------
// Colours and styles.

const NAMED: Record<string, [number, number, number]> = {
	black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0], green: [0, 128, 0], blue: [0, 0, 255],
	yellow: [255, 255, 0], cyan: [0, 255, 255], aqua: [0, 255, 255], magenta: [255, 0, 255], fuchsia: [255, 0, 255],
	gray: [128, 128, 128], grey: [128, 128, 128], silver: [192, 192, 192], maroon: [128, 0, 0], olive: [128, 128, 0],
	lime: [0, 255, 0], teal: [0, 128, 128], navy: [0, 0, 128], purple: [128, 0, 128], orange: [255, 165, 0],
	darkgray: [169, 169, 169], darkgrey: [169, 169, 169], lightgray: [211, 211, 211], lightgrey: [211, 211, 211],
	dimgray: [105, 105, 105], dimgrey: [105, 105, 105], brown: [165, 42, 42], pink: [255, 192, 203],
};

/** A fill colour as a grey level 0 to 255 (over white), or null for no fill. */
export const fillGray = (fill: string, opacity = 1): number | null => {
	const f = fill.trim().toLowerCase();
	if (!f || f === "none" || f === "transparent" || opacity <= 0) return null;
	let rgb: [number, number, number] | null = null;
	let alpha = 1;
	const hex = /^#([0-9a-f]{3,8})$/.exec(f);
	if (hex) {
		let h = hex[1];
		if (h.length === 3 || h.length === 4) h = [...h].map((ch) => ch + ch).join("");
		rgb = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
		if (h.length === 8) alpha = parseInt(h.slice(6, 8), 16) / 255;
	} else if (/^rgba?\(/.test(f)) {
		const parts = f.slice(f.indexOf("(") + 1, f.lastIndexOf(")")).split(/[\s,/]+/).filter(Boolean);
		const ch = (s: string) => (s.endsWith("%") ? (parseFloat(s) * 255) / 100 : parseFloat(s));
		rgb = [ch(parts[0] ?? "0"), ch(parts[1] ?? "0"), ch(parts[2] ?? "0")];
		if (parts[3] !== undefined) alpha = parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
	} else if (NAMED[f]) rgb = NAMED[f];
	// currentColor, gradients and patterns, and colours we don't know: solid, so they count as dark.
	else rgb = [0, 0, 0];
	const a = Math.max(0, Math.min(1, alpha * opacity));
	if (a <= 0) return null;
	return (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) * a + 255 * (1 - a);
};

type Style = Record<string, string>;

const parseDecls = (s: string): Style => {
	const out: Style = {};
	for (const decl of s.split(";")) {
		const i = decl.indexOf(":");
		if (i > 0) out[decl.slice(0, i).trim().toLowerCase()] = decl.slice(i + 1).replace(/!important/i, "").trim();
	}
	return out;
};

type Rule = { sel: string; style: Style; weight: number };

/** Simple CSS: rules whose selectors are a tag, .class, #id, tag.class or *. Others are skipped. */
const parseCss = (css: string): Rule[] => {
	const rules: Rule[] = [];
	const re = /([^{}]+)\{([^}]*)\}/g;
	let m: RegExpExecArray | null;
	const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
	while ((m = re.exec(clean))) {
		const style = parseDecls(m[2]);
		for (const raw of m[1].split(",")) {
			const sel = raw.trim();
			if (!/^(\*|[\w-]+)?(\.[\w-]+|#[\w-]+)*$/.test(sel) || !sel) continue;
			const weight = (sel.match(/#/g)?.length ?? 0) * 100 + (sel.match(/\./g)?.length ?? 0) * 10 + (/^[\w-]/.test(sel) ? 1 : 0);
			rules.push({ sel, style, weight });
		}
	}
	return rules.sort((a, b) => a.weight - b.weight);
};

const matches = (sel: string, node: XmlNode): boolean => {
	const tag = /^(\*|[\w-]+)/.exec(sel)?.[1];
	if (tag && tag !== "*" && tag !== node.name) return false;
	const classes = (node.attrs.class ?? "").split(/\s+/);
	for (const part of sel.match(/[.#][\w-]+/g) ?? []) {
		if (part[0] === "." && !classes.includes(part.slice(1))) return false;
		if (part[0] === "#" && node.attrs.id !== part.slice(1)) return false;
	}
	return true;
};

const INHERITED = ["fill", "fill-rule", "fill-opacity", "opacity", "stroke", "visibility"];

// ---------------------------------------------------------------------------------------------
// Lengths and the document's frame.

const UNIT_MM: Record<string, number> = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, "": 25.4 / 96 };

const length = (s: string | undefined): { v: number; unit: string } | null => {
	const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z%]*)\s*$/i.exec(s ?? "");
	return m ? { v: Number(m[1]), unit: m[2].toLowerCase() } : null;
};

const shapeToPath = (n: XmlNode): string | null => {
	const a = (k: string) => Number(length(n.attrs[k])?.v ?? 0);
	switch (n.name) {
		case "path":
			return n.attrs.d ?? null;
		case "rect": {
			const x = a("x"), y = a("y"), w = a("width"), h = a("height");
			if (!(w > 0 && h > 0)) return null;
			let rx = n.attrs.rx !== undefined ? a("rx") : NaN, ry = n.attrs.ry !== undefined ? a("ry") : NaN;
			if (Number.isNaN(rx)) rx = Number.isNaN(ry) ? 0 : ry;
			if (Number.isNaN(ry)) ry = rx;
			rx = Math.min(Math.abs(rx), w / 2);
			ry = Math.min(Math.abs(ry), h / 2);
			if (!(rx > 0 && ry > 0)) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
			return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
		}
		case "circle":
		case "ellipse": {
			const cx = a("cx"), cy = a("cy");
			const rx = n.name === "circle" ? a("r") : a("rx"), ry = n.name === "circle" ? a("r") : a("ry");
			if (!(rx > 0 && ry > 0)) return null;
			return `M${cx + rx} ${cy}A${rx} ${ry} 0 0 1 ${cx - rx} ${cy}A${rx} ${ry} 0 0 1 ${cx + rx} ${cy}Z`;
		}
		case "polygon":
		case "polyline": {
			const v = numbers(n.attrs.points ?? "");
			if (v.length < 6) return null;
			let d = `M${v[0]} ${v[1]}`;
			for (let i = 2; i + 1 < v.length; i += 2) d += `L${v[i]} ${v[i + 1]}`;
			return `${d}Z`;
		}
		default:
			return null;
	}
};

const SKIP = new Set(["defs", "symbol", "clipPath", "mask", "pattern", "marker", "linearGradient", "radialGradient", "filter", "metadata", "title", "desc", "style", "script", "foreignObject"]);

/** Reads an SVG document into filled vector paths. Throws when it isn't an SVG. */
export const parseSvg = (src: string): SvgShape => {
	const doc = parseXml(src);
	const svg = doc.children.find((n) => n.name === "svg");
	if (!svg) throw new Error("Not an SVG file.");

	const ids = new Map<string, XmlNode>();
	const css: string[] = [];
	const index = (n: XmlNode) => {
		if (n.attrs.id) ids.set(n.attrs.id, n);
		if (n.name === "style") css.push(n.text);
		n.children.forEach(index);
	};
	index(svg);
	const rules = parseCss(css.join("\n"));

	// The frame: the viewBox, else the width and height.
	const W = length(svg.attrs.width), H = length(svg.attrs.height);
	const vb = numbers(svg.attrs.viewBox ?? svg.attrs.viewbox ?? "");
	let frame: [number, number, number, number];
	if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) frame = [vb[0], vb[1], vb[2], vb[3]];
	else {
		const toPx = (l: { v: number; unit: string } | null) => (l && l.unit !== "%" && l.v > 0 ? (l.v * (UNIT_MM[l.unit] ?? UNIT_MM.px)) / UNIT_MM.px : 0);
		frame = [0, 0, toPx(W) || 100, toPx(H) || 100];
	}
	const physical = W && W.v > 0 && ["mm", "cm", "in", "pt", "pc"].includes(W.unit) ? W.v * UNIT_MM[W.unit] : undefined;

	const tol = Math.max(frame[2], frame[3]) / 20000;
	const paths: SvgPath[] = [];
	const notes = new Set<string>();

	const walk = (n: XmlNode, parentM: Matrix, inherited: Style, depth: number) => {
		if (depth > 64 || SKIP.has(n.name)) return;
		// Cascade: presentation attributes, then CSS rules, then the style attribute.
		const own: Style = {};
		for (const k of [...INHERITED, "display"]) if (n.attrs[k] !== undefined) own[k] = n.attrs[k].trim();
		for (const r of rules) if (matches(r.sel, n)) Object.assign(own, r.style);
		if (n.attrs.style) Object.assign(own, parseDecls(n.attrs.style));
		if (own.display === "none") return;
		const style: Style = { ...inherited };
		for (const k of INHERITED) {
			if (k === "opacity") continue;
			if (own[k] !== undefined && own[k] !== "inherit") style[k] = own[k];
		}
		// Opacity isn't inherited but multiplies down the tree.
		const op = own.opacity !== undefined ? Number(own.opacity) : 1;
		style.opacity = String(Number(inherited.opacity ?? 1) * (Number.isFinite(op) ? op : 1));

		let m = multiply(parentM, parseTransform(n.attrs.transform));
		if (n.name === "svg" && depth > 0) m = multiply(m, [1, 0, 0, 1, Number(length(n.attrs.x)?.v ?? 0), Number(length(n.attrs.y)?.v ?? 0)]);

		if (n.name === "use") {
			const ref = ids.get((n.attrs.href ?? n.attrs["xlink:href"] ?? "").replace(/^#/, ""));
			if (!ref) return;
			const at = multiply(m, [1, 0, 0, 1, Number(length(n.attrs.x)?.v ?? 0), Number(length(n.attrs.y)?.v ?? 0)]);
			// A <use> of a symbol draws the symbol's children.
			if (ref.name === "symbol") ref.children.forEach((c) => walk(c, at, style, depth + 1));
			else walk({ ...ref, name: ref.name === "svg" ? "g" : ref.name }, at, style, depth + 1);
			return;
		}
		if (n.name === "text" || n.name === "tspan" || n.name === "textPath") {
			notes.add("Text is left out: convert it to paths in your drawing program first.");
			return;
		}
		if (n.name === "image") {
			notes.add("Pictures inside the SVG are left out.");
			return;
		}
		if (n.name === "line") {
			notes.add("Lines (strokes) are left out: only filled areas are cut.");
			return;
		}
		const d = shapeToPath(n);
		if (d !== null) {
			if (style.visibility === "hidden" || style.visibility === "collapse") return;
			const gray = fillGray(style.fill ?? "black", Number(style["fill-opacity"] ?? 1) * Number(style.opacity ?? 1));
			if (gray === null) {
				if (style.stroke && style.stroke !== "none") notes.add("Lines (strokes) are left out: only filled areas are cut.");
				return;
			}
			const toFrame = multiply([1, 0, 0, 1, -frame[0], -frame[1]], m);
			const rings = flattenPath(d, toFrame, tol);
			if (rings.length) paths.push({ rings, gray, fillRule: style["fill-rule"] === "evenodd" ? "evenodd" : "nonzero" });
			return;
		}
		n.children.forEach((c) => walk(c, m, style, depth + 1));
	};
	walk(svg, IDENTITY, {}, 0);

	return { w: frame[2], h: frame[3], paths, widthMm: physical, notes: [...notes] };
};
