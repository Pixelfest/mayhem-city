import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('GitHub Actions runs every browser test group', () => {
  const { groups } = JSON.parse(readFileSync('tests/e2e/groups.json', 'utf8')) as { groups: Record<string, unknown> };
  const listed = readFileSync('.github/workflows/test.yml', 'utf8').match(/^\s+group: \[(.+)\]/m)![1].split(',').map((g) => g.trim());
  expect(listed.sort()).toEqual(Object.keys(groups).sort());
});
