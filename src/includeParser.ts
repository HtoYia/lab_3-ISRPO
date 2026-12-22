import type { IncludeDirective } from './model';

type LexicalState = 'normal' | 'line-comment' | 'block-comment' | 'string' | 'character';

/**
 * Removes C/C++ comments while preserving string/character literals and line breaks.
 * This is intentionally a lightweight scanner, not a complete C++ lexer.
 */
function removeComments(source: string): string {
  let result = '';
  let state: LexicalState = 'normal';
  let escaped = false;

  for (let index = 0; index < source.length; index += 1) {
    const current = source[index];
    const next = source[index + 1];

    if (state === 'line-comment') {
      if (current === '\n') {
        result += '\n';
        state = 'normal';
      } else {
        result += ' ';
      }
      continue;
    }

    if (state === 'block-comment') {
      if (current === '*' && next === '/') {
        result += '  ';
        index += 1;
        state = 'normal';
      } else {
        result += current === '\n' ? '\n' : ' ';
      }
      continue;
    }

    if (state === 'string' || state === 'character') {
      result += current;
      if (escaped) {
        escaped = false;
      } else if (current === '\\') {
        escaped = true;
      } else if ((state === 'string' && current === '"') ||
                 (state === 'character' && current === "'")) {
        state = 'normal';
      }
      continue;
    }

    if (current === '/' && next === '/') {
      result += '  ';
      index += 1;
      state = 'line-comment';
    } else if (current === '/' && next === '*') {
      result += '  ';
      index += 1;
      state = 'block-comment';
    } else if (current === '"') {
      result += current;
      state = 'string';
    } else if (current === "'") {
      result += current;
      state = 'character';
    } else {
      result += current;
    }
  }

  return result;
}

/**
 * Extracts literal #include directives from C/C++ source text.
 * Macro includes and backslash-continued directives are outside the first version's scope.
 */
export function parseIncludes(source: string): IncludeDirective[] {
  const uncommented = removeComments(source);
  const includes: IncludeDirective[] = [];
  const lines = uncommented.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const quoted = line.match(/^\s*#\s*include\s*"([^"\r\n]+)"/);
    const system = line.match(/^\s*#\s*include\s*<([^>\r\n]+)>/);

    if (quoted?.[1]) {
      includes.push({ path: quoted[1].trim(), kind: 'quoted', line: index + 1 });
    } else if (system?.[1]) {
      includes.push({ path: system[1].trim(), kind: 'system', line: index + 1 });
    }
  }

  return includes;
}
