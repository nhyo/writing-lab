// Produces the English edition from the same sources. Every string and template that contains Chinese is
// cut into short pieces, each looked up in i18n/en.json. `{0}` stands for the first expression of a template.
import ts from 'typescript';

const han = /\p{Script=Han}/u;
const sql = /\b(?:SELECT|INSERT|UPDATE|DELETE|CREATE)\b/;

// Punctuation between translated pieces. Files that compare or repair Chinese punctuation are left alone.
const marks = { '、': ', ', '，': ', ', '。': '. ', '；': '; ', '：': ': ', '？': '? ', '（': ' (', '）': ')', '《': '“', '》': '”', '「': '“', '」': '”', '　': ' ', '＋': '+' };
const shown = /^client\/|\/(?:classifier|export|extraction|matching|suggestions)\.ts$/;

function pieces(text) {
  const out = [];
  const add = (start, raw) => {
    if (!han.test(raw)) return;
    const lead = raw.length - raw.trimStart().length;
    out.push({ start: start + lead, text: raw.trim() });
  };
  const re = sql.test(text) ? /'([^']*)'/g : /[^<>"\n]+/g;
  for (const m of text.matchAll(re)) m[1] === undefined ? add(m.index, m[0]) : add(m.index + 1, m[1]);
  return out;
}
const isTemplate = (n) => ts.isTemplateExpression(n) || ts.isNoSubstitutionTemplateLiteral(n);
function flat(n) {
  if (ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  return n.head.text + n.templateSpans.map((s, i) => `{${i}}` + s.literal.text).join('');
}

export function translate(file, source, dictionary, missing = new Map(), patches = []) {
  for (const p of patches) {
    if (p.file !== file) continue;
    if (!source.includes(p.from)) throw Error(`Patch no longer applies to ${file}: ${p.from}`);
    source = source.replaceAll(p.from, p.to);
  }
  const kind = file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const plain = (text) => (shown.test(file) ? text.replace(/[、，。；：？（）《》「」　＋]/g, (c) => marks[c]) : text);
  const foreign = (text) => han.test(text) || plain(text) !== text;
  const say = (text) => {
    let out = '', at = 0;
    for (const p of pieces(text)) {
      const found = dictionary[p.text];
      if (found === undefined) missing.set(p.text, file);
      out += plain(text.slice(at, p.start)) + (found ?? p.text);
      at = p.start + p.text.length;
    }
    return out + plain(text.slice(at));
  };
  const render = (n) => {
    if (ts.isStringLiteral(n) && foreign(n.text)) return JSON.stringify(say(n.text));
    if (ts.isIdentifier(n) && han.test(n.text) && ts.isPropertyAssignment(n.parent)) return JSON.stringify(say(n.text));
    if (isTemplate(n) && foreign(flat(n))) {
      const spans = n.templateSpans ?? [];
      return (
        '`' +
        say(flat(n))
          .split(/(\{\d+\})/)
          .map((x) => {
            const i = /^\{(\d+)\}$/.exec(x)?.[1];
            if (i !== undefined && spans[i]) return '${' + emit(spans[i].expression) + '}';
            return x.replace(/[\\`]|\$(?=\{)/g, '\\$&');
          })
          .join('') +
        '`'
      );
    }
  };
  const emit = (n) => {
    const own = render(n);
    if (own !== undefined) return own;
    let out = '', at = n.getStart(tree);
    n.forEachChild((c) => {
      const start = c.getStart(tree);
      out += source.slice(at, start) + emit(c);
      at = c.end;
    });
    return out + source.slice(at, n.end);
  };
  return source.slice(0, tree.getStart(tree)) + emit(tree) + source.slice(tree.end);
}
