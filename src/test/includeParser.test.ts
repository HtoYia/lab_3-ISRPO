import assert from 'node:assert/strict';
import test from 'node:test';
import { parseIncludes } from '../includeParser';

test('parses quoted and system includes with one-based line numbers', () => {
  const source = [
    '#include "local.hpp"',
    '# include <vector>',
    '  #include "nested/config.hpp"'
  ].join('\n');

  assert.deepEqual(parseIncludes(source), [
    { path: 'local.hpp', kind: 'quoted', line: 1 },
    { path: 'vector', kind: 'system', line: 2 },
    { path: 'nested/config.hpp', kind: 'quoted', line: 3 }
  ]);
});

test('ignores include-looking text inside line and block comments', () => {
  const source = [
    '// #include "line-comment.hpp"',
    '/*',
    '#include "block-comment.hpp"',
    '*/',
    '#include "real.hpp"'
  ].join('\n');

  assert.deepEqual(parseIncludes(source), [
    { path: 'real.hpp', kind: 'quoted', line: 5 }
  ]);
});

test('does not treat comment markers inside string literals as comments', () => {
  const source = [
    'const char* text = "// not a comment";',
    '#include "valid.hpp"'
  ].join('\n');

  assert.deepEqual(parseIncludes(source), [
    { path: 'valid.hpp', kind: 'quoted', line: 2 }
  ]);
});
