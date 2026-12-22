/** A C/C++ source file discovered inside a workspace folder. */
export interface SourceFile {
  /** Normalized absolute path; used as the graph node identifier. */
  id: string;
  /** Absolute path of the source file. */
  absolutePath: string;
  /** Path relative to its workspace folder (display label). */
  relativePath: string;
  /** Absolute path of the workspace folder containing this file. */
  rootPath: string;
  /** URI string retained so VS Code can open the file later. */
  uri: string;
  /** File contents. */
  text: string;
}

/** One #include directive found in a source file. */
export interface IncludeDirective {
  path: string;
  kind: 'quoted' | 'system';
  line: number;
}

/** A vertex in the include dependency graph. */
export interface GraphNode {
  id: string;
  label: string;
  uri: string;
  extension: string;
}

/** A directed edge from an including file to an included project file. */
export interface GraphEdge {
  from: string;
  to: string;
  /** All line numbers where this include relationship appears. */
  lines: number[];
}

/** A quoted include that could not be resolved to a workspace file. */
export interface UnresolvedInclude {
  from: string;
  includePath: string;
  line: number;
}

/** Complete graph and unresolved local include information. */
export interface DependencyGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  unresolved: UnresolvedInclude[];
}

/** A strongly connected component containing a dependency cycle. */
export interface CycleComponent {
  nodeIds: string[];
}

/** A node and the number of distinct files that include it. */
export interface DependencyRank {
  nodeId: string;
  references: number;
}
