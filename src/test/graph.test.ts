import assert from 'node:assert/strict';
import * as path from 'node:path';
import test from 'node:test';
import { buildDependencyGraph, findCycles, getReachableSubgraph, rankDependencies } from '../graph';
import type { SourceFile } from '../model';

const root = path.resolve('/demo-project');

function source(relativePath: string, text: string): SourceFile {
  const absolutePath = path.resolve(root, relativePath);
  return {
    id: absolutePath,
    absolutePath,
    relativePath,
    rootPath: root,
    uri: `file://${absolutePath}`,
    text
  };
}

test('builds include edges and resolves configured include directories', () => {
  const graph = buildDependencyGraph([
    source('src/main.cpp', '#include "../include/engine.hpp"\n#include <vector>'),
    source('include/engine.hpp', '#include "config.hpp"'),
    source('include/config.hpp', '')
  ], ['include']);

  assert.equal(graph.nodes.length, 3);
  assert.equal(graph.edges.length, 2);
  assert.equal(graph.unresolved.length, 0);
  assert.ok(graph.edges.some(edge => edge.from.endsWith('main.cpp') && edge.to.endsWith('engine.hpp')));
});

test('reports unresolved quoted includes but ignores unresolved system headers', () => {
  const graph = buildDependencyGraph([
    source('main.cpp', '#include "missing-local.hpp"\n#include <vector>')
  ]);

  assert.deepEqual(graph.unresolved, [
    {
      from: path.resolve(root, 'main.cpp'),
      includePath: 'missing-local.hpp',
      line: 1
    }
  ]);
});

test('finds multi-file cycles and self-including files', () => {
  const graph = buildDependencyGraph([
    source('a.hpp', '#include "b.hpp"'),
    source('b.hpp', '#include "a.hpp"\n#include "self.hpp"'),
    source('self.hpp', '#include "self.hpp"'),
    source('free.hpp', '')
  ]);

  const cycles = findCycles(graph).map(component => component.nodeIds.map(id => path.basename(id)).sort())
    .sort((left, right) => left[0].localeCompare(right[0]));
  assert.deepEqual(cycles, [['a.hpp', 'b.hpp'], ['self.hpp']]);
});

test('ranks headers by distinct including files', () => {
  const graph = buildDependencyGraph([
    source('main.cpp', '#include "common.hpp"\n#include "engine.hpp"'),
    source('engine.hpp', '#include "common.hpp"'),
    source('other.cpp', '#include "common.hpp"'),
    source('common.hpp', '')
  ]);

  const common = rankDependencies(graph).find(item => item.nodeId.endsWith('common.hpp'));
  assert.equal(common?.references, 3);
});

test('returns only transitive dependencies reachable from the selected file', () => {
  const graph = buildDependencyGraph([
    source('main.cpp', '#include "a.hpp"'),
    source('a.hpp', '#include "b.hpp"'),
    source('b.hpp', ''),
    source('unused.hpp', '')
  ]);

  const subset = getReachableSubgraph(graph, path.resolve(root, 'main.cpp'));
  assert.deepEqual(subset.nodes.map(node => path.basename(node.id)).sort(), ['a.hpp', 'b.hpp', 'main.cpp']);
  assert.equal(subset.edges.length, 2);
});

test('finds headers beside bin even when the parent workspace is open', () => {
  for (const prefix of ['', 'lab/']) {
    const graph = buildDependencyGraph([
      source(prefix + 'bin/main.cpp', '#include "cli.hpp"'),
      source(prefix + 'include/cli.hpp', '')
    ]);
    assert.equal(graph.edges.length, 1);
    assert.equal(graph.unresolved.length, 0);
  }
});
