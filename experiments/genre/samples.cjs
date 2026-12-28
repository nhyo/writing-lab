const fs = require('node:fs');
const path = require('node:path');
function read(file) {
  const raw = fs.readFileSync(path.join(__dirname, file), 'utf8').replace(/\r\n/g, '\n');
  return raw
    .split(/^=== /m)
    .slice(1)
    .map((block) => {
      const [header, ...lines] = block.split('\n');
      const [id, group, split, label, title] = header.split('|').map((s) => s.trim());
      const accept = label.split(',').map((s) => (s === '未分类' ? null : s));
      return { id, group, split, accept, title, body: lines.join('\n').trim() };
    });
}
exports.samples = () => read('samples.txt');
exports.edges = () => read('edge-cases.txt');
// 规则冻结之后才编写的样本，只用于最终核对。
exports.fresh = () => read('fresh.txt');
exports.holdout = () => read('holdout.txt');
