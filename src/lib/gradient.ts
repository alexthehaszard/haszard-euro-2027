function seededUnit(seed: string, salt: string): number {
	const input = `${seed}:${salt}`;
	let hash = 2166136261;
	for (let i = 0; i < input.length; i += 1) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0) / 4294967296;
}

/** Deterministic 2-hue gradient derived from a seed string (e.g. post id). */
export function gradientFromSeed(seed: string): string {
	const angle = Math.round(seededUnit(seed, 'angle') * 72) * 5;
	const hue1 = Math.floor(seededUnit(seed, 'hue1') * 360);
	const hue2 = (hue1 + 40 + Math.floor(seededUnit(seed, 'hue2') * 80)) % 360;
	const sat = 38 + Math.floor(seededUnit(seed, 'sat') * 22);
	const light = 58 + Math.floor(seededUnit(seed, 'light') * 16);
	return `linear-gradient(${angle}deg, hsl(${hue1} ${sat}% ${light}%), hsl(${hue2} ${sat}% ${light - 10}%))`;
}
