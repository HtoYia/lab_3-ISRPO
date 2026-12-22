import * as path from 'node:path';
import * as vscode from 'vscode';
import { buildDependencyGraph, findCycles, getReachableSubgraph, rankDependencies } from './graph';
import { DependencyGraph, SourceFile } from './model';
import { GraphViewData, renderGraphPanel } from './webview';

const SOURCE_GLOB = '**/*.{c,cc,cpp,cxx,h,hh,hpp,hxx}';
const DEFAULT_EXCLUDES = [
  '**/.git/**',
  '**/node_modules/**',
  '**/build/**',
  '**/dist/**',
  '**/out/**',
  '**/obj/**'
];

type AnalysisMode = 'workspace' | 'current-file';

let currentPanel: vscode.WebviewPanel | undefined;
let lastMode: AnalysisMode = 'workspace';
let activeGraph: DependencyGraph | undefined;
let output: vscode.OutputChannel;

/**
 * Activates the extension and registers commands in the VS Code Command Palette.
 * @param context VS Code extension context used to manage subscriptions.
 */
export function activate(context: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel('Dependency Visualizer');
  context.subscriptions.push(output);

  context.subscriptions.push(
    vscode.commands.registerCommand('dependencyVisualizer.analyzeWorkspace', async () => {
      await analyze('workspace');
    }),
    vscode.commands.registerCommand('dependencyVisualizer.analyzeCurrentFile', async () => {
      await analyze('current-file');
    }),
    vscode.commands.registerCommand('dependencyVisualizer.refreshGraph', async () => {
      await analyze(lastMode);
    })
  );
}

/** Called by VS Code when the extension host is shutting down. */
export function deactivate(): void {
  currentPanel?.dispose();
}

/** Scans the workspace, builds the graph and displays its visualization. */
async function analyze(mode: AnalysisMode): Promise<void> {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    void vscode.window.showWarningMessage('Dependency Visualizer: сначала откройте папку или workspace.');
    return;
  }

  lastMode = mode;
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Dependency Visualizer: анализ C/C++ файлов',
      cancellable: false
    },
    async () => {
      try {
        const scan = await scanWorkspace();
        if (scan.files.length === 0) {
          void vscode.window.showInformationMessage('Dependency Visualizer: в workspace не найдены файлы C/C++.');
          return;
        }

        const includePaths = vscode.workspace
          .getConfiguration('dependencyVisualizer')
          .get<string[]>('includePaths', ['include']);
        const completeGraph = buildDependencyGraph(scan.files, includePaths);
        let graph = completeGraph;
        let modeLabel = 'Все найденные C/C++ файлы workspace';

        if (mode === 'current-file') {
          const editor = vscode.window.activeTextEditor;
          if (!editor) {
            void vscode.window.showWarningMessage('Откройте C/C++ файл и повторите анализ.');
            return;
          }
          const currentPath = path.resolve(editor.document.uri.fsPath);
          const currentNode = completeGraph.nodes.find((node) => node.id === currentPath);
          if (!currentNode) {
            void vscode.window.showWarningMessage('Текущий файл не входит в индексируемую часть workspace. Сохраните его в папке проекта.');
            return;
          }
          graph = getReachableSubgraph(completeGraph, currentNode.id);
          modeLabel = `Зависимости текущего файла: ${currentNode.label}`;
        }

        displayGraph(graph, modeLabel);
        output.appendLine(`Анализ завершён: ${graph.nodes.length} файлов, ${graph.edges.length} связей, ${findCycles(graph).length} циклических групп.`);
        void vscode.window.setStatusBarMessage(
          `Dependency Visualizer: ${graph.nodes.length} файлов, ${graph.edges.length} связей`,
          5000
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        output.appendLine(`Ошибка анализа: ${message}`);
        void vscode.window.showErrorMessage(`Dependency Visualizer: ${message}`);
      }
    }
  );
}

/** Finds source files, reads their text and preserves unsaved editor contents. */
async function scanWorkspace(): Promise<{ files: SourceFile[]; unreadable: number }> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const configuration = vscode.workspace.getConfiguration('dependencyVisualizer');
  const configuredExcludes = configuration.get<string[]>('exclude', DEFAULT_EXCLUDES);
  const excludePattern = configuredExcludes.length > 0
    ? `{${configuredExcludes.join(',')}}`
    : undefined;
  const uris = await vscode.workspace.findFiles(SOURCE_GLOB, excludePattern);
  const openDocuments = new Map(
    vscode.workspace.textDocuments.map((document) => [document.uri.toString(), document])
  );

  const files: SourceFile[] = [];
  let unreadable = 0;

  for (const uri of uris) {
    if (uri.scheme !== 'file') {
      continue;
    }

    const absolutePath = path.resolve(uri.fsPath);
    const root = folders
      .filter((folder) => isInsideFolder(folder.uri.fsPath, absolutePath))
      .sort((left, right) => right.uri.fsPath.length - left.uri.fsPath.length)[0];
    if (!root) {
      continue;
    }

    try {
      const openDocument = openDocuments.get(uri.toString());
      const text = openDocument
        ? openDocument.getText()
        : new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(uri));
      let relativePath = path.relative(root.uri.fsPath, absolutePath).split(path.sep).join('/');
      if (folders.length > 1) {
        relativePath = `${root.name}/${relativePath}`;
      }
      files.push({
        id: absolutePath,
        absolutePath,
        relativePath,
        rootPath: path.resolve(root.uri.fsPath),
        uri: uri.toString(),
        text
      });
    } catch (error) {
      unreadable += 1;
      output.appendLine(`Не удалось прочитать ${uri.fsPath}: ${String(error)}`);
    }
  }

  files.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
  if (unreadable > 0) {
    output.appendLine(`Пропущено нечитаемых файлов: ${unreadable}`);
  }
  return { files, unreadable };
}

/** Returns true when filePath is inside folderPath (or is the folder itself). */
function isInsideFolder(folderPath: string, filePath: string): boolean {
  const relative = path.relative(path.resolve(folderPath), path.resolve(filePath));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

/** Computes metadata and updates the singleton graph panel. */
function displayGraph(graph: DependencyGraph, modeLabel: string): void {
  activeGraph = graph;
  if (!currentPanel) {
    currentPanel = vscode.window.createWebviewPanel(
      'dependencyVisualizer.graph',
      'Dependency Visualizer',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: []
      }
    );

    currentPanel.onDidDispose(() => {
      currentPanel = undefined;
    });
    currentPanel.webview.onDidReceiveMessage(async (message: unknown) => {
      if (!isWebviewMessage(message)) {
        return;
      }
      if (message.type === 'refresh') {
        await analyze(lastMode);
      } else if (message.type === 'openFile') {
        try {
          const allowed = activeGraph?.nodes.some((node) => node.uri === message.uri) ?? false;
          if (!allowed) {
            return;
          }
          const targetUri = vscode.Uri.parse(message.uri);
          if (targetUri.scheme !== 'file') {
            return;
          }
          const document = await vscode.workspace.openTextDocument(targetUri);
          await vscode.window.showTextDocument(document, { preview: true });
        } catch (error) {
          const details = error instanceof Error ? error.message : String(error);
          void vscode.window.showErrorMessage(`Не удалось открыть файл: ${details}`);
        }
      }
    });
  } else {
    currentPanel.reveal(vscode.ViewColumn.One);
  }

  const data: GraphViewData = {
    graph,
    cycles: findCycles(graph),
    ranking: rankDependencies(graph),
    title: 'Dependency Visualizer',
    modeLabel
  };
  renderGraphPanel(currentPanel, data);
}

/** Validates messages received from the untrusted webview boundary. */
function isWebviewMessage(value: unknown): value is { type: 'refresh' } | { type: 'openFile'; uri: string } {
  if (typeof value !== 'object' || value === null || !('type' in value)) {
    return false;
  }
  const message = value as { type?: unknown; uri?: unknown };
  return message.type === 'refresh' || (message.type === 'openFile' && typeof message.uri === 'string');
}
