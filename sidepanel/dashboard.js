/**
 * dashboard.js (Side Panel)
 * -------------------------
 * Interactive logic for the IndicFill AI side panel.
 * Two main buttons at the top:
 *   1. "Learn Now" — Scans all filled fields on the page and categorizes them.
 *   2. "Auto Fill" — Fills all empty fields with Ghost Text + Accept buttons.
 *
 * Also handles: Vault onboarding/unlock, Profile CRUD, Settings.
 */

// ============================================================
// DOM References
// ============================================================

// Tabs
const tabButtons = document.querySelectorAll('.tab');
const tabContents = document.querySelectorAll('.tab-content');

// Action Buttons
const btnLearnNow = document.getElementById('btnLearnNow');
const btnAutoFill = document.getElementById('btnAutoFill');

// Status Bar
const statusBar = document.getElementById('statusBar');
const statusText = document.getElementById('statusText');

// Learn Results
const learnResults = document.getElementById('learnResults');
const learnResultsList = document.getElementById('learnResultsList');
const btnAcceptAllLearned = document.getElementById('btnAcceptAllLearned');

// Vault
const vaultStatusEl = document.getElementById('vaultStatus');
const vaultLabel = vaultStatusEl.querySelector('.vault-label');
const vaultOnboarding = document.getElementById('vaultOnboarding');
const vaultUnlock = document.getElementById('vaultUnlock');
const vaultUnlocked = document.getElementById('vaultUnlocked');
const onboardApiKey = document.getElementById('onboardApiKey');
const onboardPassword = document.getElementById('onboardPassword');
const onboardPasswordConfirm = document.getElementById('onboardPasswordConfirm');
const btnSaveVault = document.getElementById('btnSaveVault');
const onboardMessage = document.getElementById('onboardMessage');
const unlockPassword = document.getElementById('unlockPassword');
const btnUnlock = document.getElementById('btnUnlock');
const unlockMessage = document.getElementById('unlockMessage');
const btnResetVault = document.getElementById('btnResetVault');

// Profile
const profileList = document.getElementById('profileList');
const btnAddField = document.getElementById('btnAddField');
const addFieldForm = document.getElementById('addFieldForm');
const newFieldDomain = document.getElementById('newFieldDomain');
const newFieldKey = document.getElementById('newFieldKey');
const newFieldValue = document.getElementById('newFieldValue');
const btnSaveNewField = document.getElementById('btnSaveNewField');
const btnCancelNewField = document.getElementById('btnCancelNewField');

// Settings
const settingEnabled = document.getElementById('settingEnabled');
const settingHighTrust = document.getElementById('settingHighTrust');
const btnClearProfile = document.getElementById('btnClearProfile');

// ============================================================
// State: pending learn results for accept/dismiss
// ============================================================

let pendingLearnResults = [];

// ============================================================
// Tab Navigation
// ============================================================

tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab;
    tabButtons.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    tabContents.forEach((c) => c.classList.remove('active'));
    const el = document.getElementById(`content${capitalize(target)}`);
    if (el) el.classList.add('active');
  });
});

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

// ============================================================
// Helper: Send message to content script on the active tab
// ============================================================

async function sendToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error('No active tab found.');
  
  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch (error) {
    if (error.message.includes('Receiving end does not exist') || error.message.includes('Could not establish connection')) {
      throw new Error('Please fresh this webpage. (Extensions cannot run on special Chrome pages or without a reload)');
    }
    throw error;
  }
}

// ============================================================
// Status Bar Helpers
// ============================================================

function showStatus(text) {
  statusText.textContent = text;
  statusBar.classList.remove('hidden');
}

function hideStatus() {
  statusBar.classList.add('hidden');
}

// ============================================================
// "Learn Now" Button
// ============================================================

btnLearnNow.addEventListener('click', async () => {
  // 1. Tell the content script to scan all filled fields
  showStatus('Scanning filled fields...');
  btnLearnNow.disabled = true;

  try {
    // Ask content script for all filled fields
    const scanResponse = await sendToActiveTab({ action: 'SCAN_FIELDS' });

    if (!scanResponse || !scanResponse.success || !scanResponse.fields || scanResponse.fields.length === 0) {
      showStatus('No filled fields found on this page.');
      setTimeout(hideStatus, 3000);
      return;
    }

    showStatus(`Found ${scanResponse.fields.length} fields. Analyzing with AI...`);

    // 2. Send the filled fields to the background for AI categorization
    const learnResponse = await chrome.runtime.sendMessage({
      action: 'LEARN_FROM_FIELDS',
      fields: scanResponse.fields,
    });

    if (!learnResponse.success) {
      if (learnResponse.error === 'VAULT_LOCKED') {
        showStatus('⚠️ Vault is locked! Please unlock first.');
        setTimeout(hideStatus, 3000);
        // Switch to vault tab
        tabButtons.forEach((b) => b.classList.remove('active'));
        tabContents.forEach((c) => c.classList.remove('active'));
        document.querySelector('[data-tab="vault"]').classList.add('active');
        document.getElementById('contentVault').classList.add('active');
        return;
      }
      showStatus(`❌ Error: ${learnResponse.error}`);
      setTimeout(hideStatus, 4000);
      return;
    }

    const results = learnResponse.results;

    if (!results || results.length === 0) {
      showStatus('✅ All data is already in your profile!');
      setTimeout(hideStatus, 3000);
      return;
    }

    // 3. Show results for user to accept/dismiss
    hideStatus();
    showLearnResults(results);

  } catch (error) {
    console.error('[IndicFill] Learn Now error:', error);
    showStatus(`❌ ${error.message}`);
    setTimeout(hideStatus, 4000);
  } finally {
    btnLearnNow.disabled = false;
  }
});

// ============================================================
// Learn Results UI
// ============================================================

function showLearnResults(results) {
  pendingLearnResults = results;
  learnResults.classList.remove('hidden');

  learnResultsList.innerHTML = results.map((r, i) => {
    const domainLabel = r.domain ? r.domain.charAt(0).toUpperCase() + r.domain.slice(1) : 'Unknown';
    const isUpdate = r.action === 'UPDATE' && r.old_value;

    return `
    <div class="learn-item" data-index="${i}">
      <div class="learn-item-info">
        <div class="learn-item-header">
          <span class="learn-item-action ${r.action.toLowerCase()}">${r.action}</span>
          <span class="learn-item-domain">${escapeHtml(domainLabel)}</span>
        </div>
        <span class="learn-item-label">${escapeHtml(r.display_label || r.category_key)}</span>
        ${isUpdate ? `
        <div class="learn-item-diff">
          <span class="diff-old" title="Current value">${escapeHtml(String(r.old_value))}</span>
          <span class="diff-arrow">→</span>
          <span class="diff-new" title="New value">${escapeHtml(r.value)}</span>
        </div>` : `
        <span class="learn-item-value">"${escapeHtml(r.value)}"</span>`}
      </div>
      <div class="learn-item-actions">
        <button class="icon-btn accept" title="Accept" data-action="accept-learn" data-index="${i}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
        </button>
        <button class="icon-btn delete" title="Dismiss" data-action="dismiss-learn" data-index="${i}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
    </div>`;
  }).join('');

  // Attach listeners
  learnResultsList.querySelectorAll('.icon-btn').forEach((btn) => {
    btn.addEventListener('click', handleLearnItemAction);
  });
}

async function handleLearnItemAction(e) {
  const btn = e.currentTarget;
  const action = btn.dataset.action;
  const index = parseInt(btn.dataset.index);
  const item = btn.closest('.learn-item');

  if (action === 'accept-learn') {
    const result = pendingLearnResults[index];
    if (result) {
      await saveSingleLearnResult(result);
    }
  }

  // Remove the item from the UI
  if (item) item.remove();

  // If no items left, hide the panel
  if (learnResultsList.children.length === 0) {
    learnResults.classList.add('hidden');
    pendingLearnResults = [];
    loadProfile();
  }
}

// Accept All
btnAcceptAllLearned.addEventListener('click', async () => {
  for (const result of pendingLearnResults) {
    await saveSingleLearnResult(result);
  }
  learnResults.classList.add('hidden');
  learnResultsList.innerHTML = '';
  pendingLearnResults = [];
  loadProfile();
});

async function saveSingleLearnResult(result) {
  try {
    // Use the new domain-aware save
    const oldPath = result.action === 'UPDATE' && result.old_key ? result.old_key : null;
    await chrome.runtime.sendMessage({
      action: 'SAVE_LEARNED_FIELD',
      domain: result.domain || 'custom',
      key: result.category_key,
      value: result.value,
      oldPath: oldPath,
    });
  } catch (error) {
    console.error('[IndicFill] Error saving learn result:', error);
  }
}

// ============================================================
// "Auto Fill" Button
// ============================================================

btnAutoFill.addEventListener('click', async () => {
  showStatus('Scanning empty fields...');
  btnAutoFill.disabled = true;

  try {
    // 1. Ask content script for all empty fields
    const fieldsResponse = await sendToActiveTab({ action: 'GET_ALL_FIELDS' });

    if (!fieldsResponse || !fieldsResponse.success || !fieldsResponse.fields || fieldsResponse.fields.length === 0) {
      showStatus('No empty fields found on this page.');
      setTimeout(hideStatus, 3000);
      return;
    }

    showStatus(`Found ${fieldsResponse.fields.length} empty fields. Matching with AI...`);

    // 2. Send fields to background for AI matching
    const fillResponse = await chrome.runtime.sendMessage({
      action: 'AUTO_FILL_FIELDS',
      fields: fieldsResponse.fields,
    });

    if (!fillResponse.success) {
      if (fillResponse.error === 'VAULT_LOCKED') {
        showStatus('⚠️ Vault is locked! Please unlock first.');
        setTimeout(hideStatus, 3000);
        return;
      }
      showStatus(`❌ ${fillResponse.error || fillResponse.message}`);
      setTimeout(hideStatus, 4000);
      return;
    }

    const matches = fillResponse.matches;

    if (!matches || matches.length === 0) {
      showStatus(fillResponse.message || '🤷 No matches found. Add more profile data.');
      setTimeout(hideStatus, 4000);
      return;
    }

    showStatus(`✨ Matched ${matches.length} fields! Showing suggestions...`);

    // 3. Inject ghost text on each matched field via content script
    let injected = 0;
    for (const match of matches) {
      try {
        const result = await sendToActiveTab({
          action: 'INJECT_GHOST',
          selector: match.selector,
          value: match.value,
          confidence: match.confidence,
        });
        if (result && result.success) injected++;
      } catch (err) {
        console.error('[IndicFill] Failed to inject ghost for:', match.selector, err);
      }
    }

    showStatus(`✅ ${injected} suggestions shown. Click the ✔ to accept each one.`);
    setTimeout(hideStatus, 5000);

  } catch (error) {
    console.error('[IndicFill] Auto Fill error:', error);
    showStatus(`❌ ${error.message}`);
    setTimeout(hideStatus, 4000);
  } finally {
    btnAutoFill.disabled = false;
  }
});

// ============================================================
// Vault Logic
// ============================================================

async function checkVaultStatus() {
  try {
    const response = await chrome.runtime.sendMessage({ action: 'CHECK_VAULT_STATUS' });
    if (!response.success) { updateVaultUI('error'); return; }

    if (!response.hasApiKey) {
      updateVaultUI('no-key');
      showVaultSection('onboarding');
    } else if (!response.isUnlocked) {
      updateVaultUI('locked');
      showVaultSection('unlock');
    } else {
      updateVaultUI('unlocked');
      showVaultSection('unlocked');
    }
  } catch (error) {
    console.error('[IndicFill] Vault status error:', error);
    updateVaultUI('error');
  }
}

function updateVaultUI(status) {
  vaultStatusEl.className = `vault-status ${status}`;
  const labels = { 'no-key': 'No API Key', 'locked': 'Locked', 'unlocked': 'Unlocked', 'error': 'Error' };
  vaultLabel.textContent = labels[status] || 'Checking...';
}

function showVaultSection(section) {
  vaultOnboarding.classList.add('hidden');
  vaultUnlock.classList.add('hidden');
  vaultUnlocked.classList.add('hidden');
  const map = { onboarding: vaultOnboarding, unlock: vaultUnlock, unlocked: vaultUnlocked };
  if (map[section]) map[section].classList.remove('hidden');
}

function showMessage(el, text, type) {
  el.textContent = text;
  el.className = `message ${type}`;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 5000);
}

// Save Vault
btnSaveVault.addEventListener('click', async () => {
  const apiKey = onboardApiKey.value.trim();
  const password = onboardPassword.value;
  const confirmPassword = onboardPasswordConfirm.value;

  if (!apiKey) { showMessage(onboardMessage, 'Please enter your API Key.', 'error'); return; }
  if (!password || password.length < 6) { showMessage(onboardMessage, 'Password must be at least 6 characters.', 'error'); return; }
  if (password !== confirmPassword) { showMessage(onboardMessage, 'Passwords do not match.', 'error'); return; }

  btnSaveVault.disabled = true;
  btnSaveVault.textContent = 'Encrypting...';

  try {
    const response = await chrome.runtime.sendMessage({ action: 'SAVE_API_KEY', apiKey, masterPassword: password });
    if (response.success) {
      showMessage(onboardMessage, '✅ Vault created!', 'success');
      setTimeout(checkVaultStatus, 1000);
    } else {
      showMessage(onboardMessage, `❌ ${response.error}`, 'error');
    }
  } catch (error) {
    showMessage(onboardMessage, `❌ ${error.message}`, 'error');
  } finally {
    btnSaveVault.disabled = false;
    btnSaveVault.textContent = 'Encrypt & Save';
  }
});

// Unlock Vault
btnUnlock.addEventListener('click', async () => {
  const password = unlockPassword.value;
  if (!password) { showMessage(unlockMessage, 'Enter your password.', 'error'); return; }

  btnUnlock.disabled = true;
  btnUnlock.textContent = 'Unlocking...';

  try {
    const response = await chrome.runtime.sendMessage({ action: 'UNLOCK_VAULT', masterPassword: password });
    if (response.success) {
      showMessage(unlockMessage, '✅ Unlocked!', 'success');
      setTimeout(checkVaultStatus, 500);
    } else {
      showMessage(unlockMessage, '❌ Wrong password.', 'error');
    }
  } catch (error) {
    showMessage(unlockMessage, `❌ ${error.message}`, 'error');
  } finally {
    btnUnlock.disabled = false;
    btnUnlock.textContent = 'Unlock';
    unlockPassword.value = '';
  }
});

// Reset Vault
btnResetVault.addEventListener('click', async () => {
  if (!confirm("Delete your encrypted API Key? You'll need to set up again.")) return;
  await chrome.storage.local.remove(['indicfill_encrypted_api_key', 'indicfill_api_key_salt', 'indicfill_api_key_iv']);
  await chrome.storage.session.remove('indicfill_session_api_key');
  checkVaultStatus();
});

// ============================================================
// Profile CRUD
// ============================================================

async function loadProfile() {
  try {
    const response = await chrome.runtime.sendMessage({ action: 'GET_PROFILE' });
    if (response.success) renderProfile(response.profile);
  } catch (error) {
    console.error('[IndicFill] Load profile error:', error);
  }
}

function renderProfile(profile) {
  const domains = Object.keys(profile);

  const emptyHtml = `
      <div class="empty-state">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" class="empty-icon">
          <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
          <line x1="16" y1="13" x2="8" y2="13"/>
          <line x1="16" y1="17" x2="8" y2="17"/>
        </svg>
        <p>No profile data yet.</p>
        <p class="empty-hint">Use "Learn Now" on a filled form, or add fields manually!</p>
      </div>`;

  if (domains.length === 0) {
    profileList.innerHTML = emptyHtml;
    return;
  }

  let html = '';
  for (const domain of domains) {
    const domainData = profile[domain];
    if (!domainData || typeof domainData !== 'object' || Object.keys(domainData).length === 0) continue;
    
    html += `
      <div class="profile-domain-group">
        <h3 class="domain-header">${escapeHtml(capitalize(domain))}</h3>
        <div class="domain-fields">
          ${renderDomainFields(domain, domainData)}
        </div>
      </div>
    `;
  }

  if (!html) {
    profileList.innerHTML = emptyHtml;
    return;
  }

  profileList.innerHTML = html;

  profileList.querySelectorAll('.icon-btn').forEach((btn) => btn.addEventListener('click', handleProfileAction));

  profileList.querySelectorAll('.edit-input, .edit-key-input').forEach((input) => {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') saveEdit(input);
      if (e.key === 'Escape') cancelEdit(input);
    });
    input.addEventListener('focusout', (e) => {
      const entry = input.closest('.profile-entry');
      // Only save if the focus has moved entirely outside the current profile entry (not just switching between key and value inputs)
      if (entry && !entry.contains(e.relatedTarget)) {
        saveEdit(input);
      }
    });
  });
}

function renderDomainFields(domain, obj, prefix = '') {
  let html = '';
  for (const [key, val] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      html += renderDomainFields(domain, val, fullKey);
    } else {
      html += `
    <div class="profile-entry" data-domain="${escapeHtml(domain)}" data-key="${escapeHtml(fullKey)}">
      <div class="profile-entry-info">
        <div class="profile-entry-key">${escapeHtml(formatKey(key))}</div>
        <input class="edit-key-input input" type="text" value="${escapeHtml(formatKey(key))}" placeholder="Field Label">
        <div class="profile-entry-value">${escapeHtml(String(val))}</div>
        <input class="edit-input input" type="text" value="${escapeHtml(String(val))}" placeholder="Value">
      </div>
      <div class="profile-entry-actions">
        <button class="icon-btn" title="Edit" data-action="edit">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/>
            <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/>
          </svg>
        </button>
        <button class="icon-btn delete" title="Delete" data-action="delete">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6"/>
            <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/>
          </svg>
        </button>
      </div>
    </div>`;
    }
  }
  return html;
}

function handleProfileAction(e) {
  const btn = e.currentTarget;
  const action = btn.dataset.action;
  const entry = btn.closest('.profile-entry');
  const domain = entry.dataset.domain;
  const key = entry.dataset.key;

  if (action === 'edit') {
    entry.classList.toggle('editing');
    if (entry.classList.contains('editing')) {
      const valInput = entry.querySelector('.edit-input');
      valInput.focus();
      // Don't select, just place cursor
    }
  } else if (action === 'delete') {
    deleteField(domain, key);
  }
}

async function saveEdit(triggerInput) {
  const entry = triggerInput.closest('.profile-entry');
  if (!entry || !entry.classList.contains('editing')) return;
  
  const domain = entry.dataset.domain;
  const oldKeyPath = entry.dataset.key; // e.g., "contact.email_primary" or just "email_primary"
  
  const valInput = entry.querySelector('.edit-input');
  const keyInput = entry.querySelector('.edit-key-input');
  
  const val = valInput.value.trim();
  const rawKeyText = keyInput.value.trim();
  
  if (!val || !rawKeyText) {
    cancelEdit(triggerInput);
    return;
  }
  
  // Format visual key back into snake_case "Email Primary" -> "email_primary"
  const newKeyLeaf = rawKeyText.toLowerCase().replace(/\s+/g, '_');
  
  // Reconstruct the full path
  const pathParts = oldKeyPath.split('.');
  pathParts[pathParts.length - 1] = newKeyLeaf;
  const newKeyPath = pathParts.join('.');

  await chrome.runtime.sendMessage({
    action: 'SAVE_LEARNED_FIELD',
    domain: domain,
    key: newKeyPath,
    value: val,
    oldPath: `${domain}.${oldKeyPath}`
  });

  entry.classList.remove('editing');
  loadProfile();
}

function cancelEdit(input) {
  const entry = input.closest('.profile-entry');
  if (entry) { entry.classList.remove('editing'); loadProfile(); }
}

async function deleteField(domain, key) {
  if (!confirm(`Delete "${formatKey(key)}"?`)) return;
  await chrome.runtime.sendMessage({
    action: 'DELETE_PROFILE_BY_PATH',
    path: `${domain}.${key}`
  });
  loadProfile();
}

// Add Field
btnAddField.addEventListener('click', () => {
  addFieldForm.classList.toggle('hidden');
  if (!addFieldForm.classList.contains('hidden')) newFieldKey.focus();
});

btnCancelNewField.addEventListener('click', () => {
  addFieldForm.classList.add('hidden');
  newFieldKey.value = '';
  newFieldValue.value = '';
});

btnSaveNewField.addEventListener('click', async () => {
  const domain = newFieldDomain ? newFieldDomain.value : 'custom';
  const key = newFieldKey.value.trim().toLowerCase().replace(/\s+/g, '_');
  const value = newFieldValue.value.trim();
  if (!key || !value) { alert('Both field name and value are required.'); return; }

  await chrome.runtime.sendMessage({
    action: 'SAVE_LEARNED_FIELD',
    domain: domain,
    key: key,
    value: value,
    oldPath: null
  });
  newFieldKey.value = '';
  newFieldValue.value = '';
  addFieldForm.classList.add('hidden');
  loadProfile();
});

// ============================================================
// Settings
// ============================================================

async function loadSettings() {
  try {
    const response = await chrome.runtime.sendMessage({ action: 'GET_SETTINGS' });
    if (response.success) {
      settingEnabled.checked = response.settings.enabled !== false;
      settingHighTrust.checked = response.settings.highTrustMode === true;
    }
  } catch (error) {
    console.error('[IndicFill] Settings error:', error);
  }
}

settingEnabled.addEventListener('change', saveCurrentSettings);
settingHighTrust.addEventListener('change', saveCurrentSettings);

async function saveCurrentSettings() {
  await chrome.runtime.sendMessage({
    action: 'SAVE_SETTINGS',
    settings: { enabled: settingEnabled.checked, highTrustMode: settingHighTrust.checked },
  });
}

btnClearProfile.addEventListener('click', async () => {
  if (!confirm('⚠️ Delete ALL profile data permanently?')) return;
  await chrome.runtime.sendMessage({ action: 'CLEAR_PROFILE' });
  loadProfile();
});

// ============================================================
// Utility
// ============================================================

function formatKey(key) {
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ============================================================
// Init
// ============================================================

document.addEventListener('DOMContentLoaded', () => {
  checkVaultStatus();
  loadProfile();
  loadSettings();
});
