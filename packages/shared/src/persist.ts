/**
 * Keeps a plugin's settings (and its picture) when the user leaves the page and comes back.
 *
 * gSender drops the plugin's page when you go to the visualizer, so everything in React state is
 * lost. Two stores are written:
 *
 * - gSender's plugin storage (SDK `storage`, gSender 1.7 and later), which survives restarts too.
 *   It is reached through a namespace import: on an older gSender the host-served SDK has no
 *   `storage` export, and a named import of a missing export would stop the whole page loading.
 * - The browser's localStorage, read synchronously so the page opens straight on the last values,
 *   and the fallback where plugin storage isn't there.
 *
 * Saved values are merged over the defaults, so a setting added in a later version gets its default.
 */

import * as sdk from "@sienci/gsender-plugin-sdk";
import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";

type Store = {
	get: (key: string, defaultValue?: unknown) => Promise<unknown>;
	set: (key: string, value: unknown) => Promise<void>;
	delete: (key: string) => Promise<void>;
};

const hostStorage = (): Store | null => {
	const s = (sdk as unknown as { storage?: Store }).storage;
	return s && typeof s.get === "function" ? s : null;
};

const local = {
	get: (key: string): unknown => {
		try {
			const raw = window.localStorage.getItem(key);
			return raw === null ? undefined : JSON.parse(raw);
		} catch {
			return undefined;
		}
	},
	set: (key: string, value: unknown) => {
		try {
			if (value === undefined) window.localStorage.removeItem(key);
			else window.localStorage.setItem(key, JSON.stringify(value));
		} catch {
			// Full or blocked: plugin storage may still have it.
		}
	},
};

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | undefined> =>
	Promise.race([p, new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms))]).catch(() => undefined);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** `saved` over `defaults`, one level of nested objects deep; keys and types the defaults don't know are dropped. */
export const mergeSaved = <T,>(defaults: T, saved: unknown): T => {
	if (!isObject(defaults) || !isObject(saved)) return defaults;
	const out: Record<string, unknown> = { ...defaults };
	for (const [k, d] of Object.entries(defaults)) {
		const v = saved[k];
		if (v === undefined || v === null) continue;
		if (isObject(d)) out[k] = isObject(v) ? { ...d, ...Object.fromEntries(Object.entries(v).filter(([kk]) => kk in d)) } : d;
		else if (Array.isArray(d)) out[k] = Array.isArray(v) ? v : d;
		else if (typeof v === typeof d) out[k] = v;
	}
	return out as T;
};

/** Reads a saved value: localStorage straight away, then gSender's storage when it answers. */
export const loadSaved = async (key: string): Promise<unknown> => {
	const host = hostStorage();
	const fromHost = host ? await withTimeout(host.get(key, null), 1500) : undefined;
	return fromHost ?? local.get(key);
};

/** Writes a value to both stores (undefined deletes it). */
export const save = (key: string, value: unknown): void => {
	local.set(key, value);
	const host = hostStorage();
	if (!host) return;
	void withTimeout(value === undefined ? host.delete(key) : host.set(key, value), 3000);
};

/**
 * Like useState, but the value is saved (shortly after each change) and comes back the next time the
 * page opens. `key` must be unique per plugin and kind of value.
 */
export const usePersistentState = <T,>(key: string, defaults: () => T): [T, Dispatch<SetStateAction<T>>, () => void] => {
	const [value, setValue] = useState<T>(() => mergeSaved(defaults(), local.get(key)));
	const touched = useRef(false);
	// gSender's storage outlives localStorage (which a cleared cache wipes): prefer it if the user
	// hasn't changed anything yet.
	useEffect(() => {
		const host = hostStorage();
		if (!host) return;
		let cancelled = false;
		void withTimeout(host.get(key, null), 1500).then((saved) => {
			if (!cancelled && !touched.current && saved != null) setValue(mergeSaved(defaults(), saved));
		});
		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key]);
	const first = useRef(true);
	useEffect(() => {
		if (first.current) {
			first.current = false;
			return;
		}
		const t = setTimeout(() => save(key, value), 300);
		return () => clearTimeout(t);
	}, [key, value]);
	const set = useCallback<Dispatch<SetStateAction<T>>>((v) => {
		touched.current = true;
		setValue(v);
	}, []);
	const reset = useCallback(() => {
		touched.current = true;
		setValue(defaults());
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	return [value, set, reset];
};

/** Pictures above this aren't kept (localStorage holds about 5 MB in all). */
const MAX_SAVED_PICTURE = 3_000_000;

/** Keeps the chosen picture file, so it comes back with the settings. */
export const savePicture = async (key: string, file: File | null): Promise<void> => {
	if (!file) return save(key, undefined);
	if (file.size > MAX_SAVED_PICTURE) return save(key, undefined);
	const dataUrl = await new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});
	save(key, { name: file.name, type: file.type, dataUrl });
};

/** The picture file saved by savePicture, if any. */
export const loadPicture = async (key: string): Promise<File | null> => {
	const saved = await loadSaved(key);
	if (!isObject(saved) || typeof saved.dataUrl !== "string" || typeof saved.name !== "string") return null;
	try {
		const blob = await (await fetch(saved.dataUrl)).blob();
		return new File([blob], saved.name, { type: typeof saved.type === "string" ? saved.type : blob.type });
	} catch {
		return null;
	}
};

/** Runs `onFile` once with the saved picture, when the page opens. */
export const useSavedPicture = (key: string, onFile: (file: File) => void): void => {
	const done = useRef(false);
	useEffect(() => {
		if (done.current) return;
		done.current = true;
		void loadPicture(key).then((f) => {
			if (f) onFile(f);
		});
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key]);
};
