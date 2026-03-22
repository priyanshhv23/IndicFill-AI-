/**
 * ghost_ui.js (Content Script)
 * ----------------------------
 * Handles visual UI injection for IndicFill AI:
 *   1. Ghost Text Preview: Light-gray italicized suggestion text.
 *   2. Glassmorphism "Accept" Button: Blurred translucent tick button per field.
 *
 * Now triggered by the "Auto Fill" button in the Side Panel (bulk injection),
 * not by individual focus events.
 *
 * Uses Shadow DOM to prevent CSS bleeding from host pages.
 */

// ============================================================
// State
// ============================================================

// Map of field selectors to their Ghost UI containers
const ghostContainers = new Map();

// ============================================================
// Shadow DOM Styles
// ============================================================

const GHOST_STYLES = `
  .indicfill-ghost-wrapper {
    position: relative;
    display: inline-flex;
    align-items: center;
    pointer-events: none;
    z-index: 2147483646;
  }

  .indicfill-ghost-text {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    padding: 2px 8px;
    font-style: italic;
    color: rgba(100, 100, 100, 0.5);
    font-size: inherit;
    font-family: inherit;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    pointer-events: none;
    box-sizing: border-box;
  }

  .indicfill-accept-btn {
    position: absolute;
    right: 4px;
    top: 50%;
    transform: translateY(-50%);
    width: 26px;
    height: 26px;
    border: none;
    border-radius: 8px;
    cursor: pointer;
    pointer-events: all;
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 2147483647;

    /* Glassmorphism */
    background: rgba(76, 175, 80, 0.15);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    border: 1px solid rgba(76, 175, 80, 0.3);
    box-shadow: 0 2px 8px rgba(76, 175, 80, 0.15);
    transition: all 0.2s ease;
  }

  .indicfill-accept-btn:hover {
    background: rgba(76, 175, 80, 0.35);
    box-shadow: 0 4px 16px rgba(76, 175, 80, 0.3);
    transform: translateY(-50%) scale(1.1);
  }

  .indicfill-accept-btn svg {
    width: 16px;
    height: 16px;
    stroke: rgba(56, 142, 60, 0.8);
    stroke-width: 2.5;
    fill: none;
  }

  .indicfill-accept-btn:hover svg {
    stroke: rgba(46, 125, 50, 1);
  }

  .indicfill-tooltip {
    position: absolute;
    bottom: calc(100% + 6px);
    right: 0;
    background: rgba(33, 33, 33, 0.9);
    backdrop-filter: blur(8px);
    color: #fff;
    padding: 4px 10px;
    border-radius: 6px;
    font-size: 11px;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    white-space: nowrap;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.2s ease;
  }

  .indicfill-accept-btn:hover .indicfill-tooltip {
    opacity: 1;
  }

  .indicfill-reject-btn {
    position: absolute;
    right: 36px;
    top: 50%;
    transform: translateY(-50%);
    width: 26px;
    height: 26px;
    border: none;
    border-radius: 8px;
    cursor: pointer;
    pointer-events: all;
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 2147483647;

    /* Glassmorphism Red */
    background: rgba(244, 67, 54, 0.15);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    border: 1px solid rgba(244, 67, 54, 0.3);
    box-shadow: 0 2px 8px rgba(244, 67, 54, 0.15);
    transition: all 0.2s ease;
  }

  .indicfill-reject-btn:hover {
    background: rgba(244, 67, 54, 0.35);
    box-shadow: 0 4px 16px rgba(244, 67, 54, 0.3);
    transform: translateY(-50%) scale(1.1);
  }

  .indicfill-reject-btn svg {
    width: 14px;
    height: 14px;
    stroke: rgba(198, 40, 40, 0.8);
    stroke-width: 2.5;
    fill: none;
  }

  .indicfill-reject-btn:hover svg {
    stroke: rgba(183, 28, 28, 1);
  }

  .indicfill-reject-btn:hover .indicfill-tooltip {
    opacity: 1;
  }
`;

// ============================================================
// Ghost Text & Accept Button
// ============================================================

/**
 * Shows Ghost Text + Accept button on a form field.
 * @param {Element} field - The actual form field element.
 * @param {string} suggestionValue - The suggested value to display.
 * @param {number} confidence - Confidence score 0-1.
 */
function showGhostText(field, suggestionValue, confidence) {
  // Remove any existing ghost on this field
  removeGhostText(field);

  // Create a Shadow DOM host container
  const host = document.createElement('div');
  host.className = 'indicfill-shadow-host';
  host.style.cssText = `
    position: absolute;
    pointer-events: none;
    z-index: 2147483646;
  `;

  // Ensure the field's parent is positioned
  const parent = field.parentElement;
  if (parent) {
    const parentPosition = getComputedStyle(parent).position;
    if (parentPosition === 'static') {
      parent.style.position = 'relative';
    }
  }

  // Position over the field
  host.style.top = `${field.offsetTop}px`;
  host.style.left = `${field.offsetLeft}px`;
  host.style.width = `${field.offsetWidth}px`;
  host.style.height = `${field.offsetHeight}px`;

  // Attach Shadow DOM
  const shadow = host.attachShadow({ mode: 'closed' });

  // Inject styles
  const styleEl = document.createElement('style');
  styleEl.textContent = GHOST_STYLES;
  shadow.appendChild(styleEl);

  // Ghost text
  const ghostWrapper = document.createElement('div');
  ghostWrapper.className = 'indicfill-ghost-wrapper';
  ghostWrapper.style.width = '100%';
  ghostWrapper.style.height = '100%';

  const ghostText = document.createElement('div');
  ghostText.className = 'indicfill-ghost-text';
  ghostText.textContent = suggestionValue;
  ghostWrapper.appendChild(ghostText);

  const acceptBtn = document.createElement('button');
  acceptBtn.className = 'indicfill-accept-btn';
  acceptBtn.innerHTML = `
    <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <polyline points="20 6 9 17 4 12"></polyline>
    </svg>
    <span class="indicfill-tooltip">Accept (click to fill)</span>
  `;
  acceptBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    acceptSuggestion(field, suggestionValue);
  });
  ghostWrapper.appendChild(acceptBtn);

  // Reject button (Cross)
  const rejectBtn = document.createElement('button');
  rejectBtn.className = 'indicfill-reject-btn';
  rejectBtn.innerHTML = `
    <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <line x1="18" y1="6" x2="6" y2="18"></line>
      <line x1="6" y1="6" x2="18" y2="18"></line>
    </svg>
    <span class="indicfill-tooltip">Dismiss (ignore field)</span>
  `;
  rejectBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    rejectSuggestion(field);
  });
  ghostWrapper.appendChild(rejectBtn);

  shadow.appendChild(ghostWrapper);

  // Insert the host into the parent
  if (parent) {
    parent.appendChild(host);
  }

  // Store reference for cleanup
  const selectorKey = getFieldKey(field);
  ghostContainers.set(selectorKey, { host, field });

  // Store the suggestion value on the field for reference
  field.dataset.indicfillSuggestion = suggestionValue;
}

/**
 * Accepts a suggestion: fills the field and removes the ghost UI.
 * @param {Element} field
 * @param {string} value
 */
function acceptSuggestion(field, value) {
  field.value = value;
  delete field.dataset.indicfillSuggestion;

  // Dispatch events so the page's own scripts detect the change
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new Event('change', { bubbles: true }));
  field.dispatchEvent(new Event('blur', { bubbles: true }));

  // Remove the Ghost UI
  removeGhostText(field);
}

/**
 * Rejects a suggestion: marks field as ignored and removes the ghost UI.
 * @param {Element} field
 */
function rejectSuggestion(field) {
  field.dataset.indicfillIgnored = 'true';
  removeGhostText(field);
}

/**
 * Removes the ghost text UI from a field.
 * @param {Element} field
 */
function removeGhostText(field) {
  const selectorKey = getFieldKey(field);
  const entry = ghostContainers.get(selectorKey);
  if (entry && entry.host && entry.host.parentElement) {
    entry.host.parentElement.removeChild(entry.host);
  }
  ghostContainers.delete(selectorKey);
  delete field.dataset.indicfillSuggestion;
}

/**
 * Removes ALL ghost text overlays from the page.
 */
function removeAllGhosts() {
  for (const [key, entry] of ghostContainers) {
    if (entry.host && entry.host.parentElement) {
      entry.host.parentElement.removeChild(entry.host);
    }
    if (entry.field) {
      delete entry.field.dataset.indicfillSuggestion;
    }
  }
  ghostContainers.clear();
}

// ============================================================
// Expose API globally for form_monitor.js to call
// ============================================================

window.__indicfill_showGhost = showGhostText;
window.__indicfill_removeGhost = removeGhostText;
window.__indicfill_removeAllGhosts = removeAllGhosts;

// ============================================================
// Utility
// ============================================================

function getFieldKey(field) {
  if (field.id) return `id:${field.id}`;
  if (field.name) return `name:${field.name}`;
  return `pos:${field.tagName}:${Array.from(field.parentElement?.children || []).indexOf(field)}`;
}
