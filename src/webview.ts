import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { CycleComponent, DependencyGraph, DependencyRank } from './model';

export interface GraphViewData {
  graph: DependencyGraph;
  cycles: CycleComponent[];
  ranking: DependencyRank[];
  title: string;
  modeLabel: string;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>\"']/g, (character) => {
    switch (character) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '\"': return '&quot;';
      case "'": return '&#39;';
      default: return character;
    }
  });
}

function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (character) => {
    switch (character) {
      case '<': return '\\u003c';
      case '>': return '\\u003e';
      case '&': return '\\u0026';
      case '\u2028': return '\\u2028';
      case '\u2029': return '\\u2029';
      default: return character;
    }
  });
}

/** Creates the graph panel and refreshes an already-open panel when possible. */
export function renderGraphPanel(
  panel: vscode.WebviewPanel,
  data: GraphViewData
): void {
  panel.title = data.title;
  panel.webview.html = getWebviewHtml(panel.webview, data);
}

/** Produces a self-contained, CSP-restricted webview for the dependency graph. */
function getWebviewHtml(webview: vscode.Webview, data: GraphViewData): string {
  const nonce = randomBytes(16).toString('hex');
  const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:;`;
  const payload = safeJson(data);
  const safeModeLabel = escapeHtml(data.modeLabel);

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <title>Dependency Visualizer</title>
  <style nonce="${nonce}">
    :root { color-scheme: light dark; }
    body { padding: 0 22px 28px; color: var(--vscode-foreground); background: var(--vscode-editor-background); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
    header { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin: 18px 0; }
    h1 { margin: 0; font-size: 20px; font-weight: 600; }
    h2 { margin: 22px 0 10px; font-size: 15px; }
    .muted { color: var(--vscode-descriptionForeground); }
    button, input { color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-widget-border)); border-radius: 4px; padding: 7px 10px; }
    button { cursor: pointer; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border-color: transparent; }
    button:hover { background: var(--vscode-button-hoverBackground); }
    input { min-width: 220px; }
    .toolbar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(125px, 1fr)); gap: 10px; margin: 14px 0 20px; }
    .card { border: 1px solid var(--vscode-panel-border); border-radius: 7px; padding: 12px; }
    .number { font-size: 23px; font-weight: 650; }
    .card-label { color: var(--vscode-descriptionForeground); font-size: 12px; }
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(230px, 300px); gap: 18px; align-items: start; }
    .graph-scroll { overflow: auto; max-height: 72vh; border: 1px solid var(--vscode-panel-border); border-radius: 7px; background: var(--vscode-sideBar-background); }
    svg { display: block; max-width: none; }
    .edge { fill: none; stroke: var(--vscode-graph-line, var(--vscode-descriptionForeground)); stroke-width: 1.6; opacity: .78; marker-end: url(#arrow); }
    .node { cursor: pointer; outline: none; }
    .node rect { fill: var(--vscode-editor-background); stroke: var(--vscode-button-border, var(--vscode-panel-border)); stroke-width: 1.5; rx: 8; }
    .node text { fill: var(--vscode-foreground); font-size: 12px; text-anchor: middle; dominant-baseline: middle; pointer-events: none; }
    .node:hover rect, .node:focus rect { stroke: var(--vscode-focusBorder); stroke-width: 3; }
    .node.cyclic rect { stroke: var(--vscode-editorWarning-foreground); stroke-width: 2.5; }
    .node.hidden, .edge.hidden { display: none; }
    aside { border: 1px solid var(--vscode-panel-border); border-radius: 7px; padding: 0 13px 13px; }
    .entry { padding: 7px 0; border-bottom: 1px solid var(--vscode-panel-border); overflow-wrap: anywhere; }
    .entry:last-child { border-bottom: 0; }
    .count { color: var(--vscode-descriptionForeground); }
    .warning { color: var(--vscode-editorWarning-foreground); }
    .empty { color: var(--vscode-descriptionForeground); font-style: italic; }
    .legend { margin: 8px 0 13px; font-size: 12px; color: var(--vscode-descriptionForeground); }
    @media (max-width: 850px) { .layout { grid-template-columns: 1fr; } aside { order: 2; } }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Dependency Visualizer</h1>
      <div class="muted">${safeModeLabel}</div>
    </div>
    <div class="toolbar">
      <input id="filter" type="search" placeholder="Фильтр файлов..." aria-label="Фильтр файлов">
      <button id="refresh" type="button">Обновить</button>
    </div>
  </header>

  <section class="cards" aria-label="Статистика графа">
    <div class="card"><div class="number" id="fileCount">0</div><div class="card-label">Файлов</div></div>
    <div class="card"><div class="number" id="edgeCount">0</div><div class="card-label">Связей</div></div>
    <div class="card"><div class="number" id="cycleCount">0</div><div class="card-label">Циклических групп</div></div>
    <div class="card"><div class="number" id="missingCount">0</div><div class="card-label">Не найдено include</div></div>
  </section>

  <div class="layout">
    <main>
      <div class="legend">Стрелка A → B означает, что файл A подключает файл B. Нажмите на узел, чтобы открыть файл.</div>
      <div class="graph-scroll"><svg id="graph" role="img" aria-label="Граф зависимостей"></svg></div>
    </main>
    <aside>
      <h2>Часто подключаемые файлы</h2>
      <div id="ranking"></div>
      <h2>Циклические зависимости</h2>
      <div id="cycles"></div>
      <h2>Не найденные локальные include</h2>
      <div id="unresolved"></div>
    </aside>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const data = ${payload};
    const svgNs = 'http://www.w3.org/2000/svg';
    const nodeById = new Map(data.graph.nodes.map(node => [node.id, node]));
    const cyclicIds = new Set(data.cycles.flatMap(component => component.nodeIds));

    document.getElementById('fileCount').textContent = String(data.graph.nodes.length);
    document.getElementById('edgeCount').textContent = String(data.graph.edges.length);
    document.getElementById('cycleCount').textContent = String(data.cycles.length);
    document.getElementById('missingCount').textContent = String(data.graph.unresolved.length);

    function addText(parent, text, className) {
      const element = document.createElement('div');
      element.className = className || 'entry';
      element.textContent = text;
      parent.appendChild(element);
    }

    const ranking = document.getElementById('ranking');
    const rankedNodes = data.ranking.filter(item => item.references > 0).slice(0, 10);
    if (rankedNodes.length === 0) {
      addText(ranking, 'В графе пока нет входящих зависимостей.', 'empty');
    } else {
      for (const item of rankedNodes) {
        const node = nodeById.get(item.nodeId);
        if (node) addText(ranking, node.label + ' — ' + item.references, 'entry');
      }
    }

    const cycles = document.getElementById('cycles');
    if (data.cycles.length === 0) {
      addText(cycles, 'Циклические зависимости не обнаружены.', 'empty');
    } else {
      for (const component of data.cycles) {
        const labels = component.nodeIds.map(id => nodeById.get(id)?.label || id);
        addText(cycles, labels.join(' ↔ '), 'entry warning');
      }
    }

    const unresolved = document.getElementById('unresolved');
    if (data.graph.unresolved.length === 0) {
      addText(unresolved, 'Не найденных локальных подключений нет.', 'empty');
    } else {
      for (const item of data.graph.unresolved.slice(0, 30)) {
        const source = nodeById.get(item.from);
        addText(unresolved, (source?.label || item.from) + ':' + item.line + ' → ' + item.includePath, 'entry warning');
      }
      if (data.graph.unresolved.length > 30) {
        addText(unresolved, 'И ещё ' + (data.graph.unresolved.length - 30) + '...', 'muted');
      }
    }

    const svg = document.getElementById('graph');
    const nodes = data.graph.nodes;
    const columns = Math.max(1, Math.ceil(Math.sqrt(nodes.length * 1.6)));
    const rows = Math.max(1, Math.ceil(nodes.length / columns));
    const cellWidth = 220;
    const cellHeight = 145;
    const width = Math.max(900, columns * cellWidth + 40);
    const height = Math.max(560, rows * cellHeight + 40);
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));

    const defs = document.createElementNS(svgNs, 'defs');
    const marker = document.createElementNS(svgNs, 'marker');
    marker.setAttribute('id', 'arrow');
    marker.setAttribute('markerWidth', '9');
    marker.setAttribute('markerHeight', '7');
    marker.setAttribute('refX', '8');
    marker.setAttribute('refY', '3.5');
    marker.setAttribute('orient', 'auto');
    const arrowPath = document.createElementNS(svgNs, 'path');
    arrowPath.setAttribute('d', 'M0,0 L9,3.5 L0,7 z');
    arrowPath.setAttribute('fill', 'var(--vscode-descriptionForeground)');
    marker.appendChild(arrowPath);
    defs.appendChild(marker);
    svg.appendChild(defs);

    const positions = new Map();
    nodes.forEach((node, index) => {
      const x = 110 + (index % columns) * cellWidth;
      const y = 65 + Math.floor(index / columns) * cellHeight;
      positions.set(node.id, { x, y });
    });

    const edgeElements = [];
    for (const edge of data.graph.edges) {
      const from = positions.get(edge.from);
      const to = positions.get(edge.to);
      if (!from || !to) continue;
      let edgeElement;
      if (edge.from === edge.to) {
        edgeElement = document.createElementNS(svgNs, 'path');
        edgeElement.setAttribute('d', 'M ' + (from.x - 30) + ' ' + (from.y - 20) + ' C ' + (from.x - 90) + ' ' + (from.y - 100) + ', ' + (from.x + 90) + ' ' + (from.y - 100) + ', ' + (from.x + 30) + ' ' + (from.y - 20));
      } else {
        edgeElement = document.createElementNS(svgNs, 'line');
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const distance = Math.max(1, Math.hypot(dx, dy));
        const ux = dx / distance;
        const uy = dy / distance;
        const sourceScale = Math.min(82 / Math.max(0.001, Math.abs(ux)), 25 / Math.max(0.001, Math.abs(uy)));
        const targetScale = Math.min(82 / Math.max(0.001, Math.abs(ux)), 25 / Math.max(0.001, Math.abs(uy)));
        edgeElement.setAttribute('x1', String(from.x + ux * sourceScale));
        edgeElement.setAttribute('y1', String(from.y + uy * sourceScale));
        edgeElement.setAttribute('x2', String(to.x - ux * targetScale));
        edgeElement.setAttribute('y2', String(to.y - uy * targetScale));
      }
      edgeElement.setAttribute('class', 'edge');
      edgeElement.dataset.from = edge.from;
      edgeElement.dataset.to = edge.to;
      svg.appendChild(edgeElement);
      edgeElements.push(edgeElement);
    }

    const nodeElements = [];
    for (const node of nodes) {
      const point = positions.get(node.id);
      const group = document.createElementNS(svgNs, 'g');
      group.setAttribute('class', 'node' + (cyclicIds.has(node.id) ? ' cyclic' : ''));
      group.setAttribute('tabindex', '0');
      group.setAttribute('role', 'button');
      group.setAttribute('aria-label', 'Открыть ' + node.label);
      group.dataset.label = node.label.toLowerCase();
      group.dataset.id = node.id;

      const rect = document.createElementNS(svgNs, 'rect');
      rect.setAttribute('x', String(point.x - 82));
      rect.setAttribute('y', String(point.y - 25));
      rect.setAttribute('width', '164');
      rect.setAttribute('height', '50');
      group.appendChild(rect);

      const text = document.createElementNS(svgNs, 'text');
      text.setAttribute('x', String(point.x));
      text.setAttribute('y', String(point.y));
      const label = node.label.length > 23 ? '…' + node.label.slice(-22) : node.label;
      text.textContent = label;
      group.appendChild(text);

      const title = document.createElementNS(svgNs, 'title');
      title.textContent = node.label;
      group.appendChild(title);

      const open = () => vscode.postMessage({ type: 'openFile', uri: node.uri });
      group.addEventListener('click', open);
      group.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open();
        }
      });
      svg.appendChild(group);
      nodeElements.push(group);
    }

    document.getElementById('filter').addEventListener('input', event => {
      const query = event.target.value.trim().toLowerCase();
      for (const element of nodeElements) {
        element.classList.toggle('hidden', !element.dataset.label.includes(query));
      }
      const visibleIds = new Set(nodeElements
        .filter(node => !node.classList.contains('hidden'))
        .map(node => node.dataset.id));
      for (const edge of edgeElements) {
        const hidden = !visibleIds.has(edge.dataset.from) || !visibleIds.has(edge.dataset.to);
        edge.classList.toggle('hidden', hidden);
      }
    });

    document.getElementById('refresh').addEventListener('click', () => {
      vscode.postMessage({ type: 'refresh' });
    });
  </script>
</body>
</html>`;
}
