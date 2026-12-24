// Bracket-based fold regions for multi-line text (JSON bodies inside log messages).
// Text-based on purpose: works on JSON mixed with plain text or truncated JSON.

/**
 * Returns a map startLine -> endLine (0-based) for every `{`/`[` whose matching
 * close bracket is on a later line. If several blocks open on one line, the
 * outermost (latest-closing) one wins. Brackets inside "strings" are ignored.
 */
export function computeFoldRegions(lines: string[]): Map<number, number> {
  const regions = new Map<number, number>();
  const stack: Array<{ char: string; line: number }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let inString = false; // strings never span lines in JSON; reset per line
    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      if (inString) {
        if (ch === '\\') c++;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{' || ch === '[') stack.push({ char: ch, line: i });
      else if (ch === '}' || ch === ']') {
        const top = stack[stack.length - 1];
        if (!top || top.char !== (ch === '}' ? '{' : '[')) continue; // stray close
        stack.pop();
        if (top.line < i) regions.set(top.line, Math.max(regions.get(top.line) ?? 0, i));
      }
    }
  }
  return regions;
}

export interface VisibleLine {
  index: number;          // line index in the original text
  foldEnd?: number;       // set when this line starts a fold region
  collapsed?: boolean;    // region is collapsed: lines index+1..foldEnd are hidden
}

/** Lines to render given the collapsed set (collapsed regions inside collapsed regions stay hidden). */
export function visibleLines(lineCount: number, regions: Map<number, number>, collapsed: Set<number>): VisibleLine[] {
  const out: VisibleLine[] = [];
  for (let i = 0; i < lineCount; i++) {
    const end = regions.get(i);
    if (end !== undefined && collapsed.has(i)) {
      out.push({ index: i, foldEnd: end, collapsed: true });
      i = end; // skip hidden lines including the closing line (shown inline)
    } else {
      out.push(end !== undefined ? { index: i, foldEnd: end, collapsed: false } : { index: i });
    }
  }
  return out;
}
