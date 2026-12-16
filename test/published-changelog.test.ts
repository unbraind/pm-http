import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '..');
const current = readFileSync(resolve(root, 'CHANGELOG.md'));
const sources = [
  ['2026.12.15', 'v2026.12.15'],
  ['2026.12.14', 'v2026.12.14'],
  ['2026.12.12', 'v2026.12.12'],
  ['2026.12.11', 'v2026.12.11'],
  ['2026.12.10', 'v2026.12.10'],
  ['2026.12.8', 'v2026.12.08'],
  ['2026.12.4', 'v2026.12.04'],
  ['2026.12.3', 'v2026.12.03'],
  ['2026.11.26', 'v2026.11.26'],
  ['2026.11.24', 'v2026.11.24'],
  ['2026.11.20', 'v2026.11.20'],
  // Later tagged copies published the dependency bullets and consolidated the packet-cost reference.
  ['2026.11.19', 'v2026.12.15'],
] as const;

/** Slice the release section without changing its Markdown bytes or spacing. */
function section(markdown: Buffer, version: string): Buffer {
  const headings = [...markdown.toString('latin1').matchAll(/^## (\d+\.\d+\.\d+) - /gmu)];
  const index = headings.findIndex(heading => heading[1] === version);
  const heading = headings[index];
  assert.ok(heading, `missing release ${version}`);
  return markdown.subarray(heading.index, headings[index + 1]?.index);
}

for (const [version, tag] of sources) {
  test(`${version} matches the published section from ${tag} byte for byte`, () => {
    const published = execFileSync('git', ['show', `refs/tags/${tag}:CHANGELOG.md`], { cwd: root });
    assert.equal(section(current, version).compare(section(published, version)), 0, `release section differs from ${tag}`);
  });
}
