/**
 * form_monitor.js (Content Script)
 * ---------------------------------
 * Simplified form monitor for IndicFill AI.
 * This script does NOT auto-call Gemini on focus/blur.
 * Instead, it:
 *   1. Tracks all form fields on the page using MutationObserver.
 *   2. Responds to messages from the Side Panel for bulk operations:
 *      - SCAN_FIELDS: Returns all filled fields for "Learn Now".
 *      - AUTO_FILL: Receives matched values and shows Ghost Text on each field.
 *      - GET_ALL_FIELDS: Returns all empty fields for the Matcher.
 *
 * Communicates with the background script via chrome.runtime.onMessage.
 */

// ============================================================
// State
// ============================================================

// Track all discovered form fields
const allFields = new Set();

// ============================================================
// Initialization
// ============================================================

function initFormMonitor() {
  // Scan existing fields
  scanAndTrack(document.body);

  // Watch for dynamically added fields (SPAs)
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          scanAndTrack(node);
        }
      }
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
  });

  console.log('[IndicFill] Form monitor initialized (passive mode).');
}

// ============================================================
// Field Scanning
// ============================================================

/**
 * Scans a DOM subtree for form elements and adds them to the tracked set.
 * @param {Element} root
 */
function scanAndTrack(root) {
  if (isFormElement(root)) {
    addFieldTrack(root);
  }

  const fields = root.querySelectorAll
    ? root.querySelectorAll('input, select, textarea, [role="combobox"]')
    : [];

  for (const field of fields) {
    addFieldTrack(field);
  }
}

/**
 * Tracks a field and attaches the passive auto-suggest focus listener.
 */
function addFieldTrack(field) {
  if (allFields.has(field)) return;
  allFields.add(field);

  // Bind passive auto-suggest trigger
  field.addEventListener('focus', handleFieldFocus);
}

/**
 * Handles focus events on empty fields to proactively suggest data.
 */
function handleFieldFocus(e) {
  const field = e.target;
  
  if (shouldSkipField(field)) return;
  if (field.dataset.indicfillIgnored === 'true') return;
  if (field.dataset.indicfillSuggestion) return; // Ghost UI already showing
  
  // Check if it's actually empty
  const tag = field.tagName.toLowerCase();
  const role = (field.getAttribute('role') || '').toLowerCase();
  
  let value = '';
  if (tag === 'select') {
    value = field.options[field.selectedIndex]?.textContent || field.value || '';
    // If the default option says 'Select', 'Choose', etc., treat as empty
    const valLower = value.toLowerCase().trim();
    if (['', 'select', 'choose', 'none', '--select--'].some(kw => valLower.includes(kw))) {
      value = ''; 
    }
  } else if (role === 'combobox') {
    value = field.value || field.textContent || '';
  } else {
    value = (field.value || '').trim();
  }

  if (value) return; // Field is not empty, don't trigger passive suggest

  const context = extractFieldContext(field);
  
  chrome.runtime.sendMessage({
    action: 'MATCH_FIELD',
    fieldContext: {
      htmlSnippet: context.htmlSnippet,
      fieldType: context.fieldType,
      fieldName: context.fieldName,
      fieldId: context.fieldId,
      placeholder: context.placeholder,
      options: context.options,
      selector: getFieldSelector(field),
    }
  }, (response) => {
    // Suppress port closed errors if background worker is busy/restarting
    if (chrome.runtime.lastError) {
      console.warn('[IndicFill] Passive match msg error:', chrome.runtime.lastError.message);
      return;
    }
    
    // Ghost inject
    if (response && response.success && response.match && response.match.matched_value && response.match.confidence >= 0.4) {
      if (window.__indicfill_showGhost) {
        window.__indicfill_showGhost(field, response.match.matched_value, response.match.confidence);
      }
    }
  });
}

/**
 * Checks if an element is a form input element.
 * @param {Element} el
 * @returns {boolean}
 */
function isFormElement(el) {
  if (!el || !el.tagName) return false;
  const tag = el.tagName.toLowerCase();
  const role = (el.getAttribute('role') || '').toLowerCase();
  return tag === 'input' || tag === 'select' || tag === 'textarea' || role === 'combobox';
}

/**
 * Checks if a field should be skipped (hidden, submit, button, file, password types).
 * @param {Element} field
 * @returns {boolean}
 */
function shouldSkipField(field) {
  const type = (field.getAttribute('type') || '').toLowerCase();
  return ['hidden', 'submit', 'button', 'reset', 'image', 'file', 'password', 'checkbox', 'radio'].includes(type);
}

// ============================================================
// Message Handler: Respond to Side Panel / Background requests
// ============================================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.action) return false;

  switch (message.action) {

    // ---- SCAN_FIELDS: Return all filled fields for "Learn Now" ----
    case 'SCAN_FIELDS': {
      const filledFields = [];

      for (const field of allFields) {
        if (shouldSkipField(field)) continue;

        const value = (field.value || '').trim();
        if (value) {
          filledFields.push({
            value: value,
            htmlSnippet: extractFieldContext(field).htmlSnippet,
            fieldName: field.getAttribute('name') || '',
            fieldId: field.getAttribute('id') || '',
            fieldType: field.tagName.toLowerCase() === 'select'
              ? 'select'
              : (field.getAttribute('type') || 'text').toLowerCase(),
          });
        }
      }

      sendResponse({ success: true, fields: filledFields });
      return false;
    }

    // ---- GET_ALL_FIELDS: Return all empty fields for "Auto Fill" ----
    case 'GET_ALL_FIELDS': {
      const emptyFields = [];

      for (const field of allFields) {
        if (shouldSkipField(field)) continue;

        const value = (field.value || '').trim();
        if (!value) {
          const context = extractFieldContext(field);
          emptyFields.push({
            htmlSnippet: context.htmlSnippet,
            fieldType: context.fieldType,
            fieldName: context.fieldName,
            fieldId: context.fieldId,
            placeholder: context.placeholder,
            options: context.options,
            // A selector to find this field later
            selector: getFieldSelector(field),
          });
        }
      }

      sendResponse({ success: true, fields: emptyFields });
      return false;
    }

    // ---- INJECT_GHOST: Show ghost text on a specific field ----
    case 'INJECT_GHOST': {
      const { selector, value, confidence } = message;
      let fieldEl = null;

      try {
        fieldEl = document.querySelector(selector);
      } catch (e) { /* invalid selector */ }

      if (fieldEl && window.__indicfill_showGhost) {
        window.__indicfill_showGhost(fieldEl, value, confidence);
        sendResponse({ success: true });
      } else {
        sendResponse({ success: false, error: 'Field not found' });
      }
      return false;
    }

    // ---- SHOW_LEARN_RESULTS: Show the "Update Profile?" badges ----
    case 'SHOW_LEARN_RESULTS': {
      // This is just an acknowledgment; the actual UI is handled by ghost_ui.js
      sendResponse({ success: true });
      return false;
    }

    default:
      return false;
  }
});

// ============================================================
// DOM Context Extraction (Legacy HTML Aware)
// ============================================================

/**
 * Extracts contextual information about a form field for the AI to understand.
 * Handles legacy HTML structures common on Indian govt portals.
 * @param {Element} field
 * @returns {Object}
 */
function extractFieldContext(field) {
  const context = {
    fieldType: field.tagName.toLowerCase() === 'select'
      ? 'select'
      : (field.getAttribute('type') || 'text').toLowerCase(),
    fieldName: field.getAttribute('name') || '',
    fieldId: field.getAttribute('id') || '',
    placeholder: field.getAttribute('placeholder') || '',
    htmlSnippet: '',
    options: [],
  };

  // For select fields, extract all options
  if (field.tagName.toLowerCase() === 'select') {
    context.options = Array.from(field.options).map((opt) => ({
      value: opt.value,
      text: opt.textContent.trim(),
    }));
  }

  // ---- Build HTML snippet with surrounding context ----
  const parts = [];

  // Strategy 1: Explicit <label> via "for" attribute
  if (field.id) {
    const label = document.querySelector(`label[for="${field.id}"]`);
    if (label) parts.push(`Label: "${label.textContent.trim()}"`);
  }

  // Strategy 2: Parent <label> wrapping the input
  if (parts.length === 0) {
    const parentLabel = field.closest('label');
    if (parentLabel) parts.push(`Label: "${parentLabel.textContent.trim()}"`);
  }

  // Strategy 3: Table-based layout (legacy govt portals)
  const parentTd = field.closest('td');
  if (parentTd) {
    const parentTr = parentTd.closest('tr');
    if (parentTr) {
      const cells = parentTr.querySelectorAll('td, th');
      const cellTexts = [];
      for (const cell of cells) {
        const text = cell.textContent.trim();
        if (text && text.length < 200) cellTexts.push(text);
      }
      if (cellTexts.length > 0) parts.push(`Table Row: "${cellTexts.join(' | ')}"`);
    }
  }

  // Strategy 4: Preceding sibling element text
  const prevSibling = field.previousElementSibling;
  if (prevSibling) {
    const text = prevSibling.textContent.trim();
    if (text && text.length < 200) parts.push(`Previous Element: "${text}"`);
  }

  // Strategy 5: aria-label
  const ariaLabel = field.getAttribute('aria-label') || '';
  if (ariaLabel) parts.push(`Aria-Label: "${ariaLabel}"`);

  // Strategy 6: Fieldset/legend for section context
  const fieldset = field.closest('fieldset');
  if (fieldset) {
    const legend = fieldset.querySelector('legend');
    if (legend) parts.push(`Section: ${legend.textContent.trim()}`);
  }

  // Strategy 7: Placeholder
  if (context.placeholder) parts.push(`Placeholder: "${context.placeholder}"`);

  // Fallback: parent text
  if (parts.length === 0) {
    const parent = field.parentElement;
    if (parent) parts.push(`Parent Text: "${parent.textContent.trim().substring(0, 300)}"`);
  }

  context.htmlSnippet = parts.join(' | ');
  return context;
}

/**
 * Generates a CSS selector that uniquely identifies a field on the page.
 * @param {Element} field
 * @returns {string}
 */
function getFieldSelector(field) {
  if (field.id) return `#${CSS.escape(field.id)}`;
  if (field.name) {
    const selector = `${field.tagName.toLowerCase()}[name="${CSS.escape(field.name)}"]`;
    // Verify it uniquely matches
    if (document.querySelectorAll(selector).length === 1) return selector;
  }

  // Path-based fallback
  const path = [];
  let el = field;
  while (el && el !== document.body) {
    let selector = el.tagName.toLowerCase();
    if (el.id) {
      path.unshift(`#${CSS.escape(el.id)}`);
      break;
    }
    const parent = el.parentElement;
    if (parent) {
      const siblings = Array.from(parent.children).filter((c) => c.tagName === el.tagName);
      if (siblings.length > 1) {
        const index = siblings.indexOf(el) + 1;
        selector += `:nth-of-type(${index})`;
      }
    }
    path.unshift(selector);
    el = el.parentElement;
  }
  return path.join(' > ');
}

// ============================================================
// Initialize
// ============================================================

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initFormMonitor);
} else {
  initFormMonitor();
}
