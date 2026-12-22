import * as path from 'node:path';
import type {
  CycleComponent,
  DependencyGraph,
  DependencyRank,
  GraphEdge,
  GraphNode,
  SourceFile,
  UnresolvedInclude
} from './model';
import { parseIncludes } from './includeParser';

function normalizePath(filePath: string): string {
  return path.resolve(filePath);
}

/** Builds a directed graph: A -> B means file A includes file B. */
export function buildDependencyGraph(
  files: SourceFile[],
  configuredIncludePaths: string[] = ["include"]
): DependencyGraph {
  const fileIndex = new Map<string, SourceFile>();
  const nodes: GraphNode[] = files.map((file) => {
    fileIndex.set(normalizePath(file.absolutePath), file);
    return {
      id: normalizePath(file.absolutePath),
      label: file.relativePath.replace(/\\/g, '/'),
      uri: file.uri,
      extension: path.extname(file.absolutePath).toLowerCase()
    };
  });

  const edgeIndex = new Map<string, Map<string, number[]>>();
  const unresolved: UnresolvedInclude[] = [];

  for (const file of files) {
    const from = normalizePath(file.absolutePath);
    const directives = parseIncludes(file.text);

    for (const directive of directives) {
      const searchDirectories: string[] = [];
      if (directive.kind === 'quoted') {
        searchDirectories.push(path.dirname(file.absolutePath));
      }
      for (const includePath of configuredIncludePaths) {
        searchDirectories.push(path.resolve(file.rootPath, includePath));
      }
      searchDirectories.push(file.rootPath);
      // A workspace may contain several projects with their own include folders.
      if (configuredIncludePaths.includes('include')) {
        let dir = path.dirname(from);
        while (dir !== file.rootPath && dir !== path.dirname(dir)) {
          searchDirectories.push(path.join(dir, 'include'));
          dir = path.dirname(dir);
        }
      }

      let target: SourceFile | undefined;
      for (const directory of searchDirectories) {
        const candidate = normalizePath(path.resolve(directory, directive.path));
        target = fileIndex.get(candidate);
        if (target) {
          break;
        }
      }

      if (!target) {
        if (directive.kind === 'quoted') {
          unresolved.push({ from, includePath: directive.path, line: directive.line });
        }
        continue;
      }

      const to = normalizePath(target.absolutePath);
      let outgoing = edgeIndex.get(from);
      if (!outgoing) {
        outgoing = new Map<string, number[]>();
        edgeIndex.set(from, outgoing);
      }
      const lineNumbers = outgoing.get(to) ?? [];
      lineNumbers.push(directive.line);
      outgoing.set(to, lineNumbers);
    }
  }

  const edges: GraphEdge[] = [];
  for (const [from, outgoing] of edgeIndex) {
    for (const [to, lines] of outgoing) {
      edges.push({ from, to, lines });
    }
  }

  return { nodes, edges, unresolved };
}

/** Finds cyclic strongly connected components using Tarjan's DFS algorithm. */
export function findCycles(graph: DependencyGraph): CycleComponent[] {
  const adjacency = new Map<string, string[]>();
  for (const node of graph.nodes) {
    adjacency.set(node.id, []);
  }
  for (const edge of graph.edges) {
    adjacency.get(edge.from)?.push(edge.to);
  }

  let nextIndex = 0;
  const indices = new Map<string, number>();
  const lowLinks = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cycles: CycleComponent[] = [];

  const visit = (nodeId: string): void => {
    indices.set(nodeId, nextIndex);
    lowLinks.set(nodeId, nextIndex);
    nextIndex += 1;
    stack.push(nodeId);
    onStack.add(nodeId);

    for (const neighbour of adjacency.get(nodeId) ?? []) {
      if (!indices.has(neighbour)) {
        visit(neighbour);
        lowLinks.set(nodeId, Math.min(lowLinks.get(nodeId)!, lowLinks.get(neighbour)!));
      } else if (onStack.has(neighbour)) {
        lowLinks.set(nodeId, Math.min(lowLinks.get(nodeId)!, indices.get(neighbour)!));
      }
    }

    if (lowLinks.get(nodeId) !== indices.get(nodeId)) {
      return;
    }

    const component: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      onStack.delete(member);
      component.push(member);
    } while (member !== nodeId);

    const isSelfLoop = component.length === 1 &&
      (adjacency.get(component[0]) ?? []).includes(component[0]);
    if (component.length > 1 || isSelfLoop) {
      cycles.push({ nodeIds: component.sort() });
    }
  };

  for (const node of graph.nodes) {
    if (!indices.has(node.id)) {
      visit(node.id);
    }
  }

  return cycles.sort((left, right) => left.nodeIds[0].localeCompare(right.nodeIds[0]));
}

/** Ranks files by the number of distinct files that include them. */
export function rankDependencies(graph: DependencyGraph): DependencyRank[] {
  const incoming = new Map<string, Set<string>>();
  for (const node of graph.nodes) {
    incoming.set(node.id, new Set<string>());
  }
  for (const edge of graph.edges) {
    incoming.get(edge.to)?.add(edge.from);
  }

  return graph.nodes
    .map((node) => ({ nodeId: node.id, references: incoming.get(node.id)?.size ?? 0 }))
    .sort((left, right) => right.references - left.references || left.nodeId.localeCompare(right.nodeId));
}

/** Returns the selected file and all files reachable through its include edges. */
export function getReachableSubgraph(graph: DependencyGraph, startId: string): DependencyGraph {
  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const targets = adjacency.get(edge.from) ?? [];
    targets.push(edge.to);
    adjacency.set(edge.from, targets);
  }

  const visited = new Set<string>();
  const stack = [normalizePath(startId)];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);
    for (const target of adjacency.get(current) ?? []) {
      if (!visited.has(target)) {
        stack.push(target);
      }
    }
  }

  return {
    nodes: graph.nodes.filter((node) => visited.has(node.id)),
    edges: graph.edges.filter((edge) => visited.has(edge.from) && visited.has(edge.to)),
    unresolved: graph.unresolved.filter((item) => visited.has(item.from))
  };
}
