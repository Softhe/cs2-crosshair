import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import placeholders from '../src/map-placeholders.json';

const directory = new URL('../public/maps/', import.meta.url);
const maps = readdirSync(directory)
  .filter((file) => file.endsWith('.webp'))
  .map((file) => file.replace('.webp', ''));
const pixels = (image: Buffer) => sharp(image).resize(16, 9, { fit: 'fill' }).removeAlpha().raw().toBuffer();
const difference = (a: Buffer, b: Buffer) =>
  a.reduce((sum, value, i) => sum + Math.abs(value - b[i]!), 0) / a.length;

test('every map has a 1440 px copy that shows the same picture', async () => {
  for (const map of maps) {
    const full = readFileSync(new URL(`${map}.webp`, directory)),
      copy = readFileSync(new URL(`1440/${map}.webp`, directory));
    const { width, height } = await sharp(copy).metadata(),
      original = await sharp(full).metadata();
    // src/map-image.ts relies on this width, and on one shape so both files are cropped alike.
    assert.equal(width, 1440, map);
    assert.equal(width * original.height, height * original.width, `${map} has another aspect ratio`);
    assert.ok(copy.length < full.length / 2, `${map} copy is ${copy.length} bytes`);
    assert.ok(
      difference(await pixels(copy), await pixels(full)) < 1,
      `${map} copy is outdated: run node scripts/optimize-maps.mjs`,
    );
  }
});

test('every map has a small built-in placeholder that shows the same picture', async () => {
  assert.ok(maps.length > 0);
  assert.deepEqual(Object.keys(placeholders).sort(), [...maps].sort());
  const real = new Map<string, Buffer>();
  for (const map of maps) real.set(map, await pixels(readFileSync(new URL(`${map}.webp`, directory))));
  for (const [map, source] of Object.entries(placeholders)) {
    const [type, data] = source.split(',') as [string, string];
    assert.equal(type, 'data:image/webp;base64', map);
    const image = Buffer.from(data, 'base64');
    // They are part of the main bundle, so every byte delays the first visit.
    assert.ok(image.length < 600, `${map} placeholder is ${image.length} bytes`);
    // The same shape as the real image: both are cropped by one "cover" rule, so another shape would shift.
    const { width, height } = await sharp(image).metadata();
    const full = await sharp(readFileSync(new URL(`${map}.webp`, directory))).metadata();
    assert.equal(width * full.height, height * full.width, `${map} has another aspect ratio`);
    const small = await pixels(image);
    assert.ok(
      difference(small, real.get(map)!) < 8,
      `${map} placeholder is outdated: run node scripts/optimize-maps.mjs`,
    );
  }
});
