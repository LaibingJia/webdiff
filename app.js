const oldTa = document.getElementById('oldText');
const newTa = document.getElementById('newText');
const resultDiv = document.getElementById('result');
let activeJob, generation = 0;
// The vendored library shares options; serialize jobs in the file:// fallback.
let fallback = Promise.resolve();
const yieldToUI = () => new Promise(resolve => setTimeout(resolve, 0));

function cancel() {
  generation++;
  if (activeJob) {
    activeJob.worker.terminate();
    activeJob.reject(new Error('Cancelled'));
    activeJob = null;
  }
}

async function renderDiff(oldText, newText) {
  cancel();
  const job = generation;
  try {
    let output;
    try {
      output = await new Promise((resolve, reject) => {
        const worker = new Worker('diff-worker.js');
        activeJob = { worker, reject };
        worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data);
        worker.onerror = event => { event.preventDefault(); reject(new Error('Worker unavailable')); };
        worker.postMessage({ oldText, newText });
      });
    } catch {
      if (job !== generation) return;
      if (activeJob) activeJob.worker.terminate();
      activeJob = null;
      fallback = fallback.catch(() => {}).then(() => {
        if (job !== generation) throw new Error('Cancelled');
        return computeDiff(oldText, newText, () => job !== generation, true);
      });
      output = await fallback;
    }
    if (job !== generation) return;
    // Insert complete original lines in batches; no pagination or truncation.
    resultDiv.innerHTML = '';
    let batch = [], size = 0, lastYield = Date.now();
    for (let i = 0; i < output.rows.length; i++) {
      batch.push(output.rows[i]); size += output.rows[i].length;
      if (batch.length >= 200 || size >= 100000 || i === output.rows.length - 1) {
        resultDiv.insertAdjacentHTML('beforeend', batch.join(''));
        batch = []; size = 0;
        if (Date.now() - lastYield >= 8 || i === output.rows.length - 1) {
          await yieldToUI();
          if (job !== generation) return;
          lastYield = Date.now();
        }
      }
    }
    // Preserve the original cache and refresh behavior, without a text-size cutoff.
    // Yield between synchronous storage writes so rendering can make progress.
    const saved = [['diff_old', oldText], ['diff_new', newText], ['diff_html', output.rows.join('')]];
    for (const [key, value] of saved) {
      if (job !== generation) return;
      try { localStorage.setItem(key, value); }
      catch (error) { console.warn('Unable to save comparison in browser storage.', error); break; }
      await yieldToUI();
    }
  } catch (error) {
    if (job === generation) console.error('Comparison failed.', error);
  } finally {
    if (job === generation && activeJob) {
      activeJob.worker.terminate(); activeJob = null;
    }
  }
}

document.getElementById('compareBtn').addEventListener('click', () => renderDiff(oldTa.value, newTa.value));
document.getElementById('clearBtn').addEventListener('click', () => {
  cancel(); oldTa.value = ''; newTa.value = ''; resultDiv.innerHTML = '';
  try { ['diff_old', 'diff_new', 'diff_html', 'diff_inputs'].forEach(key => localStorage.removeItem(key)); }
  catch (error) { console.warn('Unable to clear browser storage.', error); }
});
try {
  oldTa.value = localStorage.getItem('diff_old') || '';
  newTa.value = localStorage.getItem('diff_new') || '';
  resultDiv.innerHTML = localStorage.getItem('diff_html') || '';
  // Accept inputs saved by the intermediate implementation as well.
  if (!oldTa.value && !newTa.value) {
    const saved = JSON.parse(localStorage.getItem('diff_inputs') || 'null');
    if (saved) {
      oldTa.value = saved.oldText; newTa.value = saved.newText;
      renderDiff(oldTa.value, newTa.value);
    }
  }
} catch (error) { console.warn('Unable to restore browser storage.', error); }
