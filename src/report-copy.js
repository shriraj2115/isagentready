import { createHash } from 'node:crypto';

export const copyScript = `const copyTimers = new WeakMap();
document.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-copy-text]');
  if (!button || button.dataset.copyState === 'pending') return;
  clearTimeout(copyTimers.get(button));
  button.dataset.copyState = 'pending';
  const action = button.parentElement;
  const status = action.querySelector('[role="status"]');
  action.querySelector('textarea')?.remove();
  status.textContent = '';
  const text = button.dataset.copyText;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const field = document.createElement('textarea');
    field.readOnly = true;
    field.value = text;
    field.setAttribute('aria-label', 'Text to copy');
    action.append(field);
    field.focus();
    field.select();
    try {
      if (!document.execCommand('copy')) throw new Error('Clipboard unavailable');
    } catch {
      button.dataset.copyState = 'manual';
      status.textContent = 'Text selected. Use your browser’s Copy command.';
      return;
    }
    field.remove();
    button.focus();
  }
  button.dataset.copyState = 'success';
  status.textContent = 'Copied to clipboard.';
  copyTimers.set(button, setTimeout(() => {
    delete button.dataset.copyState;
    status.textContent = '';
    copyTimers.delete(button);
  }, 1800));
});`;

export const copyScriptPolicy = "script-src 'sha256-" +
  createHash('sha256').update(copyScript).digest('base64') + "'";
