/* Keep the original word diff and markup, but allow work outside the UI thread. */
(function (root) {
  const pause = () => new Promise(resolve => setTimeout(resolve, 0));
  const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  root.computeDiff = async function (oldText, newText, cancelled = () => false, cooperative = false) {
    if (cancelled()) throw new Error('Cancelled');
    const parts = cooperative
      ? await new Promise((resolve, reject) => root.Diff.diffWordsWithSpace(oldText, newText,
          (error, result) => error ? reject(error) : resolve(result)))
      : root.Diff.diffWordsWithSpace(oldText, newText);
    const rows = [];
    let fragments = [], lastYield = Date.now();
    for (const part of parts) {
      const cls = part.added ? 'added' : part.removed ? 'deleted' : '';
      const value = part.value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      for (let offset = 0; offset <= value.length;) {
        if (cancelled()) throw new Error('Cancelled');
        const newline = value.indexOf('\n', offset);
        const end = newline < 0 ? value.length : newline;
        const piece = value.slice(offset, end);
        if (piece) {
          const escaped = escape(piece);
          fragments.push(cls && !/^\s+$/.test(piece)
            ? `<span class="${cls}">${escaped}</span>` : escaped);
        }
        if (newline < 0) break;
        rows.push(fragments.join(''));
        fragments = [];
        offset = end + 1;
        if (cooperative && Date.now() - lastYield >= 12) {
          await pause(); lastYield = Date.now();
        }
      }
    }
    rows.push(fragments.join(''));
    return { rows: rows.map(row => `<div class="diff-line"><span class="diff-line-content">${row || '&nbsp;'}</span></div>`) };
  };
})(globalThis);
