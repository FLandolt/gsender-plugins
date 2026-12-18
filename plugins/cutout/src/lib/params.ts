/**
 * Cutout parameters. Everything is in millimetres regardless of the
 * display units; conversion happens only at the UI boundary and in the G-code
 * emitter.
 */

import type { Position } from "@shared/position";
import type { Units } from "@shared/units";

export type { Units };

/** `hole` keeps the material around the rectangle; `part` keeps the rectangle. */
/** `trapezoid` has sloped sides (easier on the bit); `rectangular` has vertical sides. */
export type TabShape = "trapezoid" | "rectangular";

export type CutMode = "hole" | "part";

export type Direction = "climb" | "conventional";

/** Where X0 Y0 sits relative to the finished rectangle: a corner or the centre. */
export type OriginMode = Position;

/** The outline that is cut: a rectangle (optionally rounded), a circle, or the outline of a shape in a picture. */
export type Shape = "rectangle" | "circle" | "picture";

export type Params = {
	units: Units;
	shape: Shape;
	/** Finished rectangle size. */
	width: number;
	height: number;
	/** Finished circle diameter. */
	diameter: number;
	/** Radius of all four corners; 0 gives sharp corners. */
	cornerRadius: number;
	/** Picture: grey level below which a pixel is shape (above it when inverted). */
	threshold: number;
	/** Picture: the light areas are the shape. */
	invert: boolean;
	/** Picture: its real size, set by one side; the other follows its shape. */
	sizeBy: "width" | "height";
	size: number;
	mode: CutMode;
	direction: Direction;
	origin: OriginMode;
	toolDiameter: number;
	/** Cut depth below the stock top — stock thickness plus a little. */
	depth: number;
	feedrate: number;
	plungeRate: number;
	spindleRpm: number;
	stepdown: number;
	safeZ: number;
	spindleDwell: number;
	/** Cut rounded corners with G2/G3 arcs; off writes short G1 chords instead. */
	useArcs: boolean;
	tabs: {
		enabled: boolean;
		shape: TabShape;
		/** Tabs on each straight side (the middle one if 1, evenly spread if more); on a circle, the total number of tabs. */
		perSide: number;
		/** Length along the cut, mm (at the base for trapezoid tabs). */
		length: number;
		/** Height of the tab above the bottom of the cut, mm. */
		height: number;
		/** `auto` spreads them (perSide); `manual` puts one at each of `points`. */
		placement: "auto" | "manual";
		/** Manual tabs: where they were put, mm around the shape's centre (each snaps to the nearest path). */
		points: { x: number; y: number }[];
	};
};

export const defaultParams = (): Params => ({
	units: "mm",
	shape: "rectangle",
	width: 60,
	height: 40,
	diameter: 50,
	cornerRadius: 0,
	threshold: 128,
	invert: false,
	sizeBy: "width",
	size: 100,
	mode: "hole",
	direction: "climb",
	origin: "center",
	toolDiameter: 4,
	// No depth until one is entered: it depends on the stock, so the job can't run on a guess.
	depth: 0,
	feedrate: 950,
	plungeRate: 300,
	spindleRpm: 14500,
	stepdown: 1.5,
	safeZ: 5,
	spindleDwell: 2,
	useArcs: true,
	tabs: { enabled: true, shape: "trapezoid", perSide: 1, length: 8, height: 3, placement: "auto", points: [] },
});

export type Problems = { errors: string[]; warnings: string[] };

export const check = (p: Params): Problems => {
	const errors: string[] = [];
	const warnings: string[] = [];
	const rt = p.toolDiameter / 2;

	if (!(p.toolDiameter > 0)) errors.push("Tool diameter must be greater than 0.");
	const round = p.shape === "circle";
	const picture = p.shape === "picture";
	if (picture) {
		if (!(p.size > 0)) errors.push(`The picture ${p.sizeBy} must be greater than 0.`);
	} else if (round) {
		if (!(p.diameter > 0)) errors.push("Diameter must be greater than 0.");
	} else if (!(p.width > 0) || !(p.height > 0)) errors.push("Width and height must be greater than 0.");
	if (!(p.depth > 0)) errors.push(p.depth === 0 ? "Set the cut depth: the thickness of your stock plus a little." : "Cut depth must be greater than 0.");
	if (!(p.stepdown > 0)) errors.push("Stepdown must be greater than 0.");
	if (!(p.feedrate > 0) || !(p.plungeRate > 0)) errors.push("Feed and plunge rates must be greater than 0.");
	if (!round && !picture) {
		if (p.cornerRadius < 0) errors.push("Corner radius cannot be negative.");
		if (p.cornerRadius > Math.min(p.width, p.height) / 2 + 1e-9)
			errors.push("Corner radius is larger than half the shorter side.");
	}
	if (!picture && p.mode === "hole" && (round ? p.diameter <= p.toolDiameter : p.width <= p.toolDiameter || p.height <= p.toolDiameter))
		errors.push("The inside cut is not wider than the tool.");

	if (!round && !picture && p.mode === "hole" && p.cornerRadius < rt - 1e-9)
		warnings.push(
			p.cornerRadius === 0
				? "A round bit can't cut sharp inside corners — they will have the tool's radius."
				: "Corner radius is smaller than the tool radius — corners will have the tool's radius.",
		);

	if (p.tabs.enabled) {
		if (p.tabs.placement === "manual") {
			if (p.tabs.points.length === 0) warnings.push("No tabs placed yet — click on the path in the Tabs view, or the piece will come loose.");
		} else if (p.tabs.perSide < 1 || !Number.isInteger(p.tabs.perSide)) errors.push(round || picture ? "The number of tabs must be a whole number of at least 1." : "Tabs per side must be a whole number of at least 1.");
		if (p.tabs.length <= 0 || p.tabs.height <= 0) errors.push("Tab length and height must be greater than 0.");
		if (p.depth > 0 && p.tabs.height >= p.depth) warnings.push("Tab height is as tall as the cut — nothing would be cut through.");
	}
	return { errors, warnings };
};
