import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../src/model';
import { ANIMATED_SPREAD_CAP } from '../src/preview-motion';
import { motionEligible, previewGeometry, renderingSettings, type Geometry } from '../src/preview-geometry';
import { sameValue } from '../src/Preview';
import { composite, createCoverage, fitScale, presentationScale } from '../src/preview-renderer';
test('classic dynamic geometry preserves half-gap steps and symmetric negative gap values', () => {
  const arm = (gap: number) =>
    previewGeometry(
      renderingSettings({ ...defaults, cl_crosshairstyle: 2, cl_crosshair_gap: gap }),
      'crosshair',
    ).shapes[1];
  assert.equal(
    (
      arm(-1) as {
        x: number;
      }
    ).x,
    -0.5,
  );
  assert.equal(
    (
      arm(1) as {
        x: number;
      }
    ).x,
    0.5,
  );
});
test('scope scale remains responsive below one third and has no recoil', () => {
  const small = previewGeometry(
    renderingSettings({ ...defaults, cl_ironsight_dot_scale: 0.1, cl_crosshair_recoil: 1 }),
    'scope',
    1,
    500,
  );
  const larger = previewGeometry(renderingSettings({ ...defaults, cl_ironsight_dot_scale: 0.3 }), 'scope');
  assert.ok(
    Math.abs(
      (
        small.shapes[0] as {
          radius: number;
        }
      ).radius - 0.15,
    ) < 1e-12,
  );
  assert.ok(
    (
      larger.shapes[0] as {
        radius: number;
      }
    ).radius > 0.15,
  );
  assert.deepEqual(small.offset, [0, 0]);
});
test('split arms appear only once the spread passes the split distance', () => {
  const s = {
    ...defaults,
    cl_crosshairstyle: 2,
    cl_crosshair_dynamic_maxdist_splitratio: 0.5,
    cl_crosshair_dynamic_splitalpha_innermod: 1,
  };
  assert.equal(
    previewGeometry(renderingSettings({ ...s, cl_crosshair_dynamic_splitdist: 127 }), 'crosshair', 1).shapes
      .length,
    4,
  );
  assert.equal(
    previewGeometry(renderingSettings({ ...s, cl_crosshair_dynamic_splitdist: 3 }), 'crosshair', 1).shapes
      .length,
    8,
  );
  assert.equal(
    previewGeometry(renderingSettings({ ...s, cl_crosshair_dynamic_splitdist: 3 }), 'crosshair', 0).shapes
      .length,
    4,
  );
});
test('animation eligibility excludes unchanged modes and fit uses full bounds', () => {
  assert.equal(motionEligible({ ...defaults, cl_crosshairstyle: 4 }, 'crosshair'), false);
  assert.equal(motionEligible({ ...defaults, cl_crosshair_recoil: 1 }, 'scope'), false);
  assert.equal(motionEligible(defaults, 'crosshair'), true);
  const geometry = previewGeometry(renderingSettings(defaults), 'crosshair', 1),
    scale = fitScale(geometry.bounds, 850, 256, 1);
  assert.ok(scale < 0.5);
  assert.ok(Math.max(Math.abs(geometry.bounds[1]), Math.abs(geometry.bounds[3])) * scale < 128);
});
function raster(settings: Partial<typeof defaults>, scale: number, size = 121) {
  const s = { ...defaults, cl_crosshair_recoil: 0, ...settings };
  const coverage = createCoverage()(
    previewGeometry(renderingSettings(s), 'crosshair'),
    s.cl_crosshair_thickness,
    scale,
    size,
    size,
    1,
  );
  const data = new Uint8ClampedArray(coverage.width * coverage.height * 4);
  composite(coverage, s, 'crosshair', data);
  return { ...coverage, data, alpha: (x: number, y: number) => data[(y * coverage.width + x) * 4 + 3]! };
}
test('outlines are whole device pixels at fractional display scales', () => {
  for (const style of [4, 8, 6]) {
    const r = raster(
      {
        cl_crosshairstyle: style,
        cl_crosshair_thickness: 2,
        cl_crosshair_gap: 4,
        cl_crosshair_drawoutline: 1,
      },
      1440 / 1080,
    );
    const partial = [...r.data.filter((_, i) => i % 4 === 3)].filter((a) => a > 0 && a < 255);
    assert.equal(partial.length, 0, `style ${style} has a fractional outline fringe`);
  }
});
test('curved styles are mirror-symmetric around the raster center', () => {
  for (const [style, gap] of [
    [3, 6],
    [3, -6],
    [9, 4],
    [7, 4],
    [1, 0],
  ] as const)
    for (const scale of [1, 1440 / 1080, 2160 / 1080]) {
      const r = raster(
        {
          cl_crosshairstyle: style,
          cl_crosshair_gap: gap,
          cl_crosshair_thickness: 2,
          cl_crosshair_dynamic_spread_limit: 0,
          cl_crosshair_dynamic_maxdist_splitratio: 0.5,
          cl_crosshair_drawoutline: 1,
        },
        scale,
      );
      let left = r.width,
        right = -1,
        top = r.height,
        bottom = -1;
      for (let y = 0; y < r.height; y++)
        for (let x = 0; x < r.width; x++)
          if (r.alpha(x, y)) {
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
          }
      assert.ok(right >= left, `style ${style} drew nothing`);
      let mismatch = 0;
      for (let y = top; y <= bottom; y++)
        for (let x = left; x <= right; x++)
          for (let c = 0; c < 4; c++) {
            const value = r.data[(y * r.width + x) * 4 + c]!;
            if (Math.abs(value - r.data[(y * r.width + left + right - x) * 4 + c]!) > 1) mismatch++;
            if (Math.abs(value - r.data[((top + bottom - y) * r.width + x) * 4 + c]!) > 1) mismatch++;
          }
      assert.equal(mismatch, 0, `style ${style}, gap ${gap}, scale ${scale}`);
    }
});
// One arc drawn alone, with the exact center the rasterizer uses for this thickness and size.
function arcCoverage(start: number, end: number, radius: number, thickness: number, size = 96) {
  const reach = radius + thickness / 2;
  const g: Geometry = {
    shapes: [{ kind: 'arc', radius, start, end, thickness, alpha: 1 }],
    bounds: [-reach, -reach, reach, reach],
    offset: [0, 0],
    outline: 0,
  };
  const phase = (Math.max(1, Math.round(thickness)) % 2) / 2;
  return {
    ...createCoverage()(g, thickness, 1, size, size, 1),
    center: Math.round(size / 2 - phase) + phase,
  };
}
test('quadrant arcs match direct evaluation of all 16 samples in every pixel', () => {
  const offsets = [-0.375, -0.125, 0.125, 0.375],
    turn = Math.PI * 2;
  let edges = 0;
  for (const width of [0.01, 0.4, 1, Math.PI / 2, 3.1, Math.PI, 3.2, 5])
    for (const mid of [0, Math.PI / 4, 1.9, (5 * Math.PI) / 4, (7 * Math.PI) / 4])
      for (const [radius, thickness] of [
        [2, 5],
        [2.3, 1],
        [9, 2],
        [20.4, 7],
        [60, 12],
      ] as const) {
        const start = mid - width / 2,
          end = mid + width / 2,
          inner = Math.max(0, radius - thickness / 2),
          outer = radius + thickness / 2,
          c = arcCoverage(start, end, radius, thickness);
        let mismatch = 0;
        for (let y = 0; y < c.height; y++)
          for (let x = 0; x < c.width; x++) {
            let hits = 0;
            for (const sy of offsets)
              for (const sx of offsets) {
                const dx = c.left + x + 0.5 - c.center + sx,
                  dy = c.top + y + 0.5 - c.center + sy,
                  d = dx * dx + dy * dy,
                  angle = start + ((((Math.atan2(dy, dx) - start) % turn) + turn) % turn);
                if (d >= inner * inner && d <= outer * outer && angle <= end) hits++;
              }
            if (hits > 0 && hits < 16) edges++;
            if (c.fg[y * c.width + x] !== hits / 16) mismatch++;
          }
        assert.equal(mismatch, 0, `arc ${width} rad around ${mid}, radius ${radius}, thickness ${thickness}`);
      }
  assert.ok(edges > 1000, 'the arcs must exercise partially covered pixels');
});
test('quadrant arcs measure angles only along their two ends', (t) => {
  const atan2 = t.mock.method(Math, 'atan2');
  // About 1,500 covered pixels. Sampling the whole ring would take roughly 100,000 calls.
  arcCoverage(0, Math.PI / 2, 40, 24);
  assert.ok(atan2.mock.callCount() > 0);
  assert.ok(atan2.mock.callCount() < 3000, `${atan2.mock.callCount()} atan2 calls`);
});
test('a one-pixel dot stays one opaque pixel and translucent overlaps keep their alpha', () => {
  const dot = raster({ cl_crosshairstyle: 6, cl_crosshair_thickness: 1, cl_crosshair_drawoutline: 0 }, 1);
  assert.deepEqual([...dot.data.filter((_, i) => i % 4 === 3)].filter(Boolean), [255]);
  const cross = raster(
    {
      cl_crosshairstyle: 4,
      cl_crosshair_thickness: 2,
      cl_crosshair_gap: -4,
      cl_crosshair_drawoutline: 0,
      cl_crosshaircolor_a: 128,
    },
    1,
  );
  assert.equal(Math.max(...cross.data.filter((_, i) => i % 4 === 3)), 128);
});

test('zoomed views keep stretched game pixels whole; 1x keeps the true filtered size', () => {
  // 1280 × 960 stretched on a 1920 × 1080 monitor.
  const stretch: [number, number] = [1.5, 1.125];
  assert.deepEqual(presentationScale(1, stretch), [1.5, 1.125]);
  assert.deepEqual(presentationScale(2, stretch), [3, 2]);
  assert.deepEqual(presentationScale(4, stretch), [6, 5]);
  assert.deepEqual(presentationScale(8, stretch), [12, 9]);
  for (const zoom of [2, 4, 8])
    for (const value of presentationScale(zoom, [2, 1.5])) assert.ok(Number.isInteger(value));
  assert.deepEqual(presentationScale(4, [1, 1]), [4, 4]);
});

test('dynamic preview travels a capped distance below the full spread limit', () => {
  const s = renderingSettings({
    ...defaults,
    cl_crosshairstyle: 0,
    cl_crosshair_gap: 0,
    cl_crosshair_length: 8,
    cl_crosshair_dynamic_spread_limit: 255,
  });
  const reach = (g: ReturnType<typeof previewGeometry>) => Math.max(...g.bounds.map(Math.abs));
  assert.ok(reach(previewGeometry(s, 'crosshair', 1)) > 255);
  assert.ok(reach(previewGeometry(s, 'crosshair', 1, 0, ANIMATED_SPREAD_CAP)) <= ANIMATED_SPREAD_CAP + 8 + 1);
  const low = renderingSettings({ ...defaults, cl_crosshairstyle: 0, cl_crosshair_dynamic_spread_limit: 5 });
  assert.deepEqual(
    previewGeometry(low, 'crosshair', 1, 0, ANIMATED_SPREAD_CAP),
    previewGeometry(low, 'crosshair', 1),
  );
});
test('repeated motion geometry is recognized by value in every field', () => {
  const at = (elapsed: number, extra = {}) =>
    previewGeometry(
      renderingSettings({ ...defaults, cl_crosshairstyle: 7, cl_crosshair_recoil: 1, ...extra }),
      'crosshair',
      (1 - Math.cos(elapsed / 550)) / 2,
      elapsed,
      ANIMATED_SPREAD_CAP,
    );
  assert.ok(sameValue(at(1000), at(1001)));
  assert.ok(!sameValue(at(1000), at(1100)));
  assert.ok(!sameValue(at(1000), at(1000, { cl_crosshair_drawoutline: 2 })));
  // Changing any single field, at any depth, makes a different picture. So does a field only one side has.
  const change = (value: unknown): unknown[] => {
    if (typeof value === 'number') return [value + 1];
    if (typeof value === 'string') return [value + '!'];
    if (Array.isArray(value))
      return [
        value.slice(1),
        ...value.flatMap((item, i) => change(item).map((next) => value.map((v, j) => (i === j ? next : v)))),
      ];
    return [
      { ...(value as object), added: undefined },
      ...Object.entries(value as object).flatMap(([key, item]) =>
        change(item).map((next) => ({ ...(value as object), [key]: next })),
      ),
    ];
  };
  const geometry = at(1000),
    changed = change(geometry);
  assert.ok(changed.length > 40);
  for (const other of changed) {
    assert.ok(!sameValue(geometry, other));
    assert.ok(!sameValue(other, geometry));
  }
});
