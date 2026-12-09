/** KiCad s-expression parser that keeps source offsets, so edits can splice text without reformatting. */

export interface SAtom {
  kind: 'atom';
  text: string; // raw source text, including quotes if quoted
  quoted: boolean;
  start: number;
  end: number;
}

export interface SList {
  kind: 'list';
  items: SNode[];
  start: number;
  end: number;
}

export type SNode = SList | SAtom;

const isSpace = (c: string): boolean => c === ' ' || c === '\t' || c === '\n' || c === '\r';

export function parse(text: string): SList {
  const stack: SList[] = [];
  let root: SList | undefined;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i]!;
    if (isSpace(c)) {
      i++;
    } else if (c === '(') {
      if (root && stack.length === 0) throw new Error(`unexpected second top-level list at offset ${i}`);
      const list: SList = { kind: 'list', items: [], start: i, end: -1 };
      stack[stack.length - 1]?.items.push(list);
      stack.push(list);
      if (!root) root = list;
      i++;
    } else if (c === ')') {
      const list = stack.pop();
      if (!list) throw new Error(`unbalanced ')' at offset ${i}`);
      list.end = i + 1;
      i++;
    } else {
      const parent = stack[stack.length - 1];
      if (!parent) throw new Error(`atom outside a list at offset ${i}`);
      const start = i;
      if (c === '"') {
        i++;
        while (i < n && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
        if (i >= n) throw new Error(`unterminated string starting at offset ${start}`);
        i++;
        parent.items.push({ kind: 'atom', text: text.slice(start, i), quoted: true, start, end: i });
      } else {
        while (i < n && !isSpace(text[i]!) && text[i] !== '(' && text[i] !== ')') i++;
        parent.items.push({ kind: 'atom', text: text.slice(start, i), quoted: false, start, end: i });
      }
    }
  }
  if (stack.length > 0) throw new Error(`unclosed '(' at offset ${stack[0]!.start}`);
  if (!root) throw new Error('empty input at offset 0');
  return root;
}

export function head(list: SList): string | undefined {
  const first = list.items[0];
  return first?.kind === 'atom' ? first.text : undefined;
}

export function children(list: SList, name: string): SList[] {
  return list.items.filter((x): x is SList => x.kind === 'list' && head(x) === name);
}

export function child(list: SList, name: string): SList | undefined {
  return list.items.find((x): x is SList => x.kind === 'list' && head(x) === name);
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\' };

export function atomValue(node: SNode): string {
  if (node.kind !== 'atom') throw new Error(`expected an atom at offset ${node.start}`);
  if (!node.quoted) return node.text;
  const body = node.text.slice(1, -1);
  return body.replace(/\\(.)/gs, (_, ch: string) => ESCAPES[ch] ?? ch);
}

export function quote(value: string): string {
  return '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"';
}

/** The value of the n-th item (1-based after the head) of a child list, e.g. arg(fp, 'layer') -> "F.Cu". */
export function arg(list: SList, name: string, index = 1): string | undefined {
  const c = child(list, name);
  const item = c?.items[index];
  return item ? atomValue(item) : undefined;
}
