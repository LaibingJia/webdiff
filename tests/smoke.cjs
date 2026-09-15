const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
function makeContext(storage = new Map()) {
  const nodes = {};
  const context = vm.createContext({ setTimeout, console,
    document: { getElementById(id) {
      return nodes[id] ||= { value: '', innerHTML: '', handlers: {},
        addEventListener(event, fn) { this.handlers[event] = fn; },
        insertAdjacentHTML(position, html) { this.innerHTML += html; } };
    } },
    localStorage: { getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
  });
  for (const file of ['vendor/diff.min.js', 'diff-engine.js', 'app.js'])
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  return { context, nodes, storage };
}
// Independent reference: the original word diff and line renderer.
function original(Diff, oldText, newText) {
  const lines = [''];
  Diff.diffWordsWithSpace(oldText, newText).forEach(part => {
    const cls = part.added ? 'added' : part.removed ? 'deleted' : null;
    part.value.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').forEach((piece, index) => {
      if (index > 0) lines.push('');
      if (!piece) return;
      const escaped = piece.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      lines[lines.length - 1] += cls && !/^\s+$/.test(piece)
        ? `<span class="${cls}">${escaped}</span>` : escaped;
    });
  });
  return lines.map(line => `<div class="diff-line"><span class="diff-line-content">${line || '&nbsp;'}</span></div>`).join('');
}
(async () => {
  const { context, nodes, storage } = makeContext();
  const samples = [
    ['', ''], ['one\ntwo old', 'one\ntwo new'], ['<script>&\r\nhello\r', '<script>&\nhello\n'],
    ['中文标点，测试', '中文标点。测试'], ['a  b\t\n', 'a b\n\n'],
    ['a\nb\na\nb\n', 'b\na\nb\na\n'], ['x'.repeat(30000), 'x'.repeat(30000) + ' changed'],
    ['one\ntwo\nthree', 'one two\nthree'],
  ];
  for (const [before, after] of samples) {
    const expected = original(context.Diff, before, after);
    const result = await context.computeDiff(before, after);
    assert.equal(result.rows.join(''), expected, 'Exact original markup');
    await context.renderDiff(before, after);
    assert.equal(nodes.result.innerHTML, expected, 'Fallback matches original');
    assert.equal(storage.get('diff_html'), expected);
    assert.equal(storage.get('diff_old'), before);
    assert.equal(storage.get('diff_new'), after);
  }
  let seed = 12345;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed; };
  const tokens = ['word', ' ', '\n', '\r\n', '\r', '<', '&', '中', '\t'];
  for (let i = 0; i < 100; i++) {
    const a = Array.from({length: 25}, () => tokens[random() % tokens.length]).join('');
    const b = Array.from({length: 25}, () => tokens[random() % tokens.length]).join('');
    assert.equal((await context.computeDiff(a, b)).rows.join(''), original(context.Diff, a, b));
  }
  const large = Array.from({length: 50000}, (_, i) => `line ${i}\n`).join('');
  const changed = large.replace('line 25000', 'updated 25000');
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  const start = performance.now();
  await context.renderDiff(large, changed);
  clearInterval(timer);
  assert.equal(nodes.result.innerHTML, original(context.Diff, large, changed));
  assert.equal((nodes.result.innerHTML.match(/class="diff-line"/g) || []).length, 50001);
  assert.equal(storage.get('diff_old'), large, 'Inputs over 500,000 combined characters remain saved');
  assert.equal(storage.get('diff_html'), nodes.result.innerHTML);
  assert.ok(ticks > 0);
  console.log(`50,000 lines, full exact output: ${(performance.now() - start).toFixed(0)}ms, ${ticks} event loop yields (Node, no browser layout)`);
  const restored = makeContext(storage);
  assert.equal(restored.nodes.oldText.value, large);
  assert.equal(restored.nodes.newText.value, changed);
  assert.equal(restored.nodes.result.innerHTML, nodes.result.innerHTML);
  const pending = context.renderDiff('a\nb', 'a\nc');
  nodes.clearBtn.handlers.click();
  await pending;
  assert.equal(nodes.result.innerHTML, '');
  assert.equal(storage.size, 0);
  const first = context.renderDiff('first old', 'first new');
  const latest = context.renderDiff('latest old', 'latest new');
  await Promise.all([first, latest]);
  assert.equal(nodes.result.innerHTML, original(context.Diff, 'latest old', 'latest new'));
  let workerOutput;
  const wc = vm.createContext({ setTimeout, postMessage: value => { workerOutput = value; } });
  wc.self = wc;
  wc.importScripts = (...files) => files.forEach(file => vm.runInContext(fs.readFileSync(file, 'utf8'), wc));
  vm.runInContext(fs.readFileSync('diff-worker.js', 'utf8'), wc);
  await wc.onmessage({data: {oldText: 'old', newText: 'new'}});
  assert.equal(workerOutput.rows.join(''), original(context.Diff, 'old', 'new'));
  context.Worker = class {
    postMessage() { this.timer = setTimeout(() => this.onmessage({data: workerOutput}), 5); }
    terminate() { clearTimeout(this.timer); }
  };
  const cancelled = context.renderDiff('a', 'b');
  nodes.clearBtn.handlers.click();
  await cancelled;
  assert.equal(nodes.result.innerHTML, '');
  await context.renderDiff('old', 'new');
  assert.equal(nodes.result.innerHTML, original(context.Diff, 'old', 'new'));
  console.log('Exact-output, full rendering, storage, refresh, worker and cancellation tests passed.');
})().catch(error => {console.error(error); process.exitCode = 1;});
