#!/usr/bin/env node
/**
 * Scaffold a blog post from a folder of photos.
 *
 *   node scripts/scaffold-post-from-photos.mjs <photos-dir> [options]
 *
 * Options:
 *   --slug <slug>        Post slug / folder name (default: slugified --title, or YYYY-MM-DD)
 *   --title <title>      Post title (default: the date, e.g. "4 July 2026")
 *   --description <text> Post description (default: "Photos from <title>")
 *   --author <id>        Author id from src/content/authors (default: first author)
 *   --location <place>   Optional post location
 *   --date <date>        Post date, e.g. 2026-07-04 (default: earliest photo EXIF date, else today)
 *   --tiles              Generate an .mdx post using the PhotoTiles component
 *
 * Writes src/content/blog/YYYY/MM/<slug>/index.{md,mdx} + .../<slug>/img/*.webp
 * Images are auto-oriented, capped at 2400px and converted to webp (q82; animated kept as webp).
 */
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import exifr from 'exifr';
import sharp from 'sharp';

const ROOT = process.cwd();
const BLOG_DIR = path.join(ROOT, 'src', 'content', 'blog');
const AUTHORS_DIR = path.join(ROOT, 'src', 'content', 'authors');
const IMAGE_EXTENSIONS = new Set([
	'.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif', '.tif', '.tiff', '.heic', '.heif',
]);
const MAX_DIMENSION = 2400;
const WEBP_QUALITY = 82;

const argv = process.argv.slice(2);
const options = { tiles: false };
let folder;

for (let i = 0; i < argv.length; i += 1) {
	const arg = argv[i];
	const next = () => argv[(i += 1)];
	if (arg === '--tiles') options.tiles = true;
	else if (arg === '--slug') options.slug = next();
	else if (arg === '--title') options.title = next();
	else if (arg === '--description') options.description = next();
	else if (arg === '--author') options.author = next();
	else if (arg === '--date') options.date = next();
	else if (arg === '--location') options.location = next();
	else if (arg === '--help' || arg === '-h') {
		const text = await import('node:fs/promises').then((fs) =>
			fs.readFile(new URL(import.meta.url), 'utf8'),
		);
		const body = text.slice(text.indexOf('/**') + 3, text.indexOf('*/'));
		console.log(body.replace(/^ \* ?/gm, '').trim());
		process.exit(0);
	} else if (arg.startsWith('--')) throw new Error(`Unknown option: ${arg}`);
	else if (!folder) folder = arg;
	else throw new Error(`Unexpected argument: ${arg}`);
}

if (!folder) {
	console.error('Usage: node scripts/scaffold-post-from-photos.mjs <photos-dir> [options]');
	process.exit(1);
}

function slugify(value) {
	return value
		.normalize('NFC')
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, '-')
		.replace(/^-+|-+$/g, '');
}

function humanise(value) {
	return value
		.replace(/\.[^.]+$/, '')
		.replace(/[-_]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

function isoDate(date) {
	const y = date.getFullYear();
	const m = String(date.getMonth() + 1).padStart(2, '0');
	const d = String(date.getDate()).padStart(2, '0');
	return `${y}-${m}-${d}`;
}

function firstString(value) {
	if (typeof value === 'string') return value.trim();
	if (Array.isArray(value)) {
		for (const entry of value) {
			const found = firstString(entry);
			if (found) return found;
		}
	}
	if (value && typeof value === 'object') {
		for (const key of ['value', '_', '#text', 'text']) {
			const found = firstString(value[key]);
			if (found) return found;
		}
	}
	return '';
}

/** Read photo date + caption (Apple Photos exports captions in IPTC/XMP/EXIF). */
async function readPhotoMeta(file) {
	try {
		const buffer = await readFile(file);
		const tags = await exifr.parse(buffer, { exif: true, ifd0: true, iptc: true, xmp: true });
		if (!tags) return {};
		const date = tags.DateTimeOriginal ?? tags.CreateDate;
		const caption = firstString(
			tags.Caption ??
				tags['Caption-Abstract'] ??
				tags.ImageDescription ??
				tags.dc?.description ??
				tags.Description,
		);
		return {
			date: date instanceof Date && !Number.isNaN(date.getTime()) ? date : undefined,
			caption: caption || undefined,
		};
	} catch {
		return {};
	}
}

async function convertPhoto(input, dir, taken) {
	const meta = await sharp(input, { animated: true, failOn: 'none' }).metadata();
	const animated = (meta.pages ?? 1) > 1;
	const pipeline = sharp(input, { animated, failOn: 'none' });
	if (animated) {
		await pipeline.webp({ quality: WEBP_QUALITY + 6 }).toFile(path.join(dir, taken.out));
	} else {
		await pipeline
			.rotate()
			.resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: 'inside', withoutEnlargement: true })
			.webp({ quality: WEBP_QUALITY })
			.toFile(path.join(dir, taken.out));
	}
}

const sourceDir = path.resolve(process.cwd(), folder);
const entries = await readdir(sourceDir, { withFileTypes: true });
const files = entries
	.filter((entry) => entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
	.map((entry) => entry.name)
	.sort((a, b) => a.localeCompare(b));

if (files.length === 0) {
	console.error(`No images found in ${sourceDir}`);
	process.exit(1);
}

const photos = [];
for (const name of files) {
	const file = path.join(sourceDir, name);
	const { date, caption } = await readPhotoMeta(file);
	photos.push({ name, file, date, caption, alt: caption ?? humanise(name) });
}
photos.sort(
	(a, b) =>
		(a.date?.getTime() ?? Number.POSITIVE_INFINITY) -
			(b.date?.getTime() ?? Number.POSITIVE_INFINITY) || a.name.localeCompare(b.name),
);

let date = options.date ? new Date(options.date) : photos.find((p) => p.date)?.date;
if (!date || Number.isNaN(date.getTime())) date = new Date();
if (Number.isNaN(date.getTime())) throw new Error(`Invalid --date: ${options.date}`);

const years = String(date.getFullYear());
const months = String(date.getMonth() + 1).padStart(2, '0');
const dateSlug = isoDate(date);
const monthNames = [
	'January', 'February', 'March', 'April', 'May', 'June',
	'July', 'August', 'September', 'October', 'November', 'December',
];
const dateLabel = `${date.getDate()} ${monthNames[date.getMonth()]} ${date.getFullYear()}`;

const title = options.title ?? dateLabel;
const baseSlug = options.slug ? slugify(options.slug) : options.title ? slugify(options.title) : dateSlug;
if (!baseSlug) throw new Error('Could not derive a slug; pass --slug');

const dir = path.join(BLOG_DIR, years, months, baseSlug);
if (await access(dir).then(() => true, () => false)) {
	throw new Error(`Post already exists: src/content/blog/${years}/${months}/${baseSlug}`);
}
const imgDir = path.join(dir, 'img');
await mkdir(imgDir, { recursive: true });

// Convert photos, de-duplicating output names.
const used = new Set();
const written = [];
for (const photo of photos) {
	const base = slugify(humanise(photo.name)) || 'photo';
	let out = `${base}.webp`;
	let n = 2;
	while (used.has(out)) out = `${base}-${n++}.webp`;
	used.add(out);
	try {
		await convertPhoto(photo.file, imgDir, { out });
		written.push({ ...photo, out });
	} catch (error) {
		console.warn(`Skipping ${photo.name}: ${error.message}`);
	}
}

if (written.length === 0) throw new Error('No images could be converted');

let author = options.author;
if (!author) {
	const authorFiles = (await readdir(AUTHORS_DIR, { withFileTypes: true }).catch(() => []))
		.filter((entry) => entry.isFile() && /\.mdx?$/.test(entry.name))
		.map((entry) => slugify(entry.name.replace(/\.mdx?$/, '')))
		.sort();
	author = authorFiles[0];
}
if (!author) throw new Error('No author found; pass --author <id>');
author = slugify(author);

const description = options.description ?? `Photos from ${title}`;
const frontmatter = [
	'---',
	`title: ${JSON.stringify(title)}`,
	`description: ${JSON.stringify(description)}`,
	`pubDate: ${isoDate(date)}`,
	`heroImage: "./img/${written[0].out}"`,
	...(options.location ? [`location: ${JSON.stringify(options.location)}`] : []),
	`author: ${author}`,
	'---',
	'',
].join('\n');

let body;
if (options.tiles) {
	const imports = written
		.map((photo, index) => `import photo${index + 1} from './img/${photo.out}';`)
		.join('\n');
	const items = written
		.map((photo, index) => {
			const caption = photo.caption ? `, caption: ${JSON.stringify(photo.caption)}` : '';
			return `\t{ src: photo${index + 1}, alt: ${JSON.stringify(photo.alt)}${caption} },`;
		})
		.join('\n');
	body = [
		`import PhotoTiles from '../../../../../components/PhotoTiles.astro';`,
		imports,
		'',
		'<PhotoTiles',
		'\tphotos={[',
		items,
		'\t]}',
		'/>',
		'',
	].join('\n');
} else {
	body = written
		.map((photo) => {
			const alt = photo.alt.replace(/"/g, '&quot;').replace(/[[\]]/g, '');
			if (!photo.caption) return `![${alt}](img/${photo.out})`;
			const caption = photo.caption.replace(/&/g, '&amp;').replace(/</g, '&lt;');
			return [
				'<figure>',
				`  <img src="img/${photo.out}" alt="${alt}" loading="lazy" />`,
				`  <figcaption>${caption}</figcaption>`,
				'</figure>',
			].join('\n');
		})
		.join('\n\n') + '\n';
}

const filename = options.tiles ? 'index.mdx' : 'index.md';
await writeFile(path.join(dir, filename), frontmatter + body);

console.log(`Created src/content/blog/${years}/${months}/${baseSlug}/${filename} (${written.length} photos, ${dateSlug})`);
