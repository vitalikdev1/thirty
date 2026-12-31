import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const frontend = new URL('../packages/twenty-front/', import.meta.url);

test('the installed app and its icons use the Thirty identity', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('public/manifest.json', frontend), 'utf8'),
  );
  assert.equal(manifest.name, 'Thirty CRM');
  assert.ok(manifest.icons.some((icon) => icon.purpose === 'maskable'));
  for (const { src, sizes } of manifest.icons) {
    const png = readFileSync(new URL('public/' + src, frontend));
    assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), sizes);
  }
  const html = readFileSync(new URL('index.html', frontend), 'utf8');
  assert.ok(html.includes('<title>' + manifest.name + '</title>'));
  for (const [, asset] of html.matchAll(
    /(?:href|content)="(\/images\/[^"]+)"/g,
  )) {
    assert.ok(readFileSync(new URL('public' + asset, frontend)).length);
  }
});

function luminance(hex) {
  const [red, green, blue] = hex.match(/../g).map((part) => {
    const value = Number.parseInt(part, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first, second) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const palette = readFileSync(
  new URL('src/modules/ui/theme/thirty.css', frontend),
  'utf8',
);
for (const scheme of ['light', 'dark']) {
  test(scheme + ' theme keeps text and action labels legible', () => {
    const rules = palette.split('.' + scheme + ' {')[1].split('}')[0];
    const colors = Object.fromEntries(
      Array.from(
        rules.matchAll(/--t-([\w-]+): #([\da-f]{6});/g),
        ([, key, value]) => [key, value],
      ),
    );
    for (const surface of ['primary', 'secondary', 'tertiary']) {
      const background = colors['background-' + surface];
      for (const text of [
        'font-color-primary',
        'font-color-secondary',
        'color-blue11',
      ]) {
        assert.ok(
          contrast(colors[text], background) >= 4.5,
          text + ' on ' + surface,
        );
      }
    }
    for (const action of ['color-blue9', 'color-blue10']) {
      assert.ok(contrast('ffffff', colors[action]) >= 4.5, action);
    }
  });
}
