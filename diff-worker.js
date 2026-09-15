importScripts('vendor/diff.min.js', 'diff-engine.js');
self.onmessage = async ({ data }) => {
  try {
    self.postMessage(await computeDiff(data.oldText, data.newText));
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
