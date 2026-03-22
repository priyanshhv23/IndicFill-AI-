/**
 * service_worker.js (Background Script)
 * --------------------------------------
 * Central message hub for IndicFill AI.
 * Handles:
 *   - API key vault operations (encrypt, decrypt, check status).
 *   - Gemini Flash API calls (Matcher + Wise Learner).
 *   - Profile CRUD operations.
 *   - Settings management.
 *   - BULK operations: LEARN_FROM_FIELDS and AUTO_FILL_FIELDS for the two Side Panel buttons.
 *   - Side Panel registration (opens on extension icon click).
 *
 * All chrome.storage access and external API calls are routed through this script.
 */

import {
  encryptAndSaveApiKey,
  decryptApiKey,
  getSessionApiKey,
  hasEncryptedApiKey,
  isVaultUnlocked,
  getUserProfile,
  saveUserProfile,
  updateUserProfile,
  deleteProfileField,
  clearUserProfile,
  updateProfileByPath,
  deleteProfileByPath,
  getSettings,
  saveSettings,
  isExcludedInputType,
  isSensitiveValue,
} from '../logic/storage_manager.js';

import {
  matchFieldToProfile,
  categorizeNewData,
  PROFILE_DOMAINS,
} from '../logic/gemini_api.js';

// ============================================================
// Side Panel: Open on extension icon click
// ============================================================

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => console.error('[IndicFill] Failed to set side panel behavior:', error));

// ============================================================
// Message Handler
// ============================================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.action) {
    sendResponse({ success: false, error: 'No action specified.' });
    return false;
  }

  handleMessage(message, sender)
    .then((result) => sendResponse(result))
    .catch((error) => {
      console.error(`[IndicFill BG] Error handling "${message.action}":`, error);
      sendResponse({ success: false, error: error.message });
    });

  return true; // Async response
});

/**
 * Routes incoming messages to the appropriate handler.
 */
async function handleMessage(message, sender) {
  switch (message.action) {
    // ---- Vault Operations ----
    case 'SAVE_API_KEY':
      return handleSaveApiKey(message);
    case 'UNLOCK_VAULT':
      return handleUnlockVault(message);
    case 'CHECK_VAULT_STATUS':
      return handleCheckVaultStatus();

    // ---- Profile Operations ----
    case 'GET_PROFILE':
      return handleGetProfile();
    case 'UPDATE_PROFILE':
      return handleUpdateProfile(message);
    case 'DELETE_PROFILE_FIELD':
      return handleDeleteProfileField(message);
    case 'SAVE_FULL_PROFILE':
      return handleSaveFullProfile(message);
    case 'CLEAR_PROFILE':
      return handleClearProfile();

    // ---- Domain-Aware Profile Operations ----
    case 'SAVE_LEARNED_FIELD':
      return handleSaveLearnedField(message);
    case 'DELETE_PROFILE_BY_PATH':
      return handleDeleteProfileByPath(message);
    case 'GET_PROFILE_DOMAINS':
      return { success: true, domains: PROFILE_DOMAINS };

    // ---- Settings ----
    case 'GET_SETTINGS':
      return handleGetSettings();
    case 'SAVE_SETTINGS':
      return handleSaveSettings(message);

    // ---- BULK AI Operations (Side Panel Buttons) ----
    case 'LEARN_FROM_FIELDS':
      return handleLearnFromFields(message);
    case 'AUTO_FILL_FIELDS':
      return handleAutoFillFields(message);

    // ---- Single AI Operations (kept for flexibility) ----
    case 'MATCH_FIELD':
      return handleMatchField(message);
    case 'CATEGORIZE_DATA':
      return handleCategorizeData(message);

    default:
      return { success: false, error: `Unknown action: ${message.action}` };
  }
}

// ============================================================
// Vault Handlers
// ============================================================

async function handleSaveApiKey({ apiKey, masterPassword }) {
  if (!apiKey || !masterPassword) {
    return { success: false, error: 'API Key and Master Password are required.' };
  }
  const saved = await encryptAndSaveApiKey(apiKey, masterPassword);
  return { success: saved };
}

async function handleUnlockVault({ masterPassword }) {
  if (!masterPassword) {
    return { success: false, error: 'Master Password is required.' };
  }
  const apiKey = await decryptApiKey(masterPassword);
  return apiKey
    ? { success: true }
    : { success: false, error: 'Incorrect password or corrupted data.' };
}

async function handleCheckVaultStatus() {
  const hasKey = await hasEncryptedApiKey();
  const unlocked = await isVaultUnlocked();
  return { success: true, hasApiKey: hasKey, isUnlocked: unlocked };
}

// ============================================================
// Profile Handlers
// ============================================================

async function handleGetProfile() {
  return { success: true, profile: await getUserProfile() };
}

async function handleUpdateProfile({ updates }) {
  if (!updates || typeof updates !== 'object') {
    return { success: false, error: 'Updates must be an object.' };
  }
  const profile = await updateUserProfile(updates);
  return { success: true, profile };
}

async function handleDeleteProfileField({ fieldKey }) {
  if (!fieldKey) return { success: false, error: 'Field key is required.' };
  const profile = await deleteProfileField(fieldKey);
  return { success: true, profile };
}

async function handleSaveFullProfile({ profile }) {
  if (!profile || typeof profile !== 'object') {
    return { success: false, error: 'Profile must be an object.' };
  }
  await saveUserProfile(profile);
  return { success: true };
}

async function handleClearProfile() {
  await clearUserProfile();
  return { success: true };
}

// ============================================================
// Domain-Aware Profile Handlers
// ============================================================

/**
 * Saves a single learned field into the hierarchical profile.
 * Called by the dashboard after user approves a learn result.
 */
async function handleSaveLearnedField({ domain, key, value, oldPath }) {
  if (!domain || !key || value === undefined) {
    return { success: false, error: 'Domain, key, and value are required.' };
  }

  // If this is an UPDATE, delete the old key first
  if (oldPath) {
    await deleteProfileByPath(oldPath);
  }

  const profile = await updateProfileByPath(domain, key, value);
  return { success: true, profile };
}

/**
 * Deletes a profile field by its full dot-path.
 */
async function handleDeleteProfileByPath({ path }) {
  if (!path) return { success: false, error: 'Path is required.' };
  const profile = await deleteProfileByPath(path);
  return { success: true, profile };
}

// ============================================================
// Settings Handlers
// ============================================================

async function handleGetSettings() {
  return { success: true, settings: await getSettings() };
}

async function handleSaveSettings({ settings }) {
  if (!settings || typeof settings !== 'object') {
    return { success: false, error: 'Settings must be an object.' };
  }
  await saveSettings(settings);
  return { success: true };
}

// ============================================================
// BULK AI: "Learn Now" Button Handler
// ============================================================

/**
 * Takes an array of filled fields from the content script,
 * sends each to the Wise Learner, and returns categorized results.
 */
async function handleLearnFromFields({ fields }) {
  const apiKey = await getSessionApiKey();
  if (!apiKey) {
    return { success: false, error: 'VAULT_LOCKED', message: 'Please unlock the vault first.' };
  }

  if (!fields || fields.length === 0) {
    return { success: true, results: [], message: 'No filled fields found.' };
  }

  const profile = await getUserProfile();
  const settings = await getSettings();
  const results = [];

  for (const field of fields) {
    // Skip excluded types
    if (isExcludedInputType(field.fieldType)) continue;

    // Skip sensitive values
    if (isSensitiveValue(field.value, settings.highTrustMode)) continue;

    try {
      const result = await categorizeNewData(apiKey, profile, field);
      if (result.action && result.action !== 'SKIP') {
        results.push(result);
      }
    } catch (error) {
      console.error('[IndicFill BG] Error categorizing field:', error);
      // Continue with other fields even if one fails
    }
  }

  return { success: true, results };
}

// ============================================================
// BULK AI: "Auto Fill" Button Handler
// ============================================================

/**
 * Takes an array of empty fields from the content script,
 * sends each to the Matcher, and returns matched values.
 */
async function handleAutoFillFields({ fields }) {
  const apiKey = await getSessionApiKey();
  if (!apiKey) {
    return { success: false, error: 'VAULT_LOCKED', message: 'Please unlock the vault first.' };
  }

  if (!fields || fields.length === 0) {
    return { success: true, matches: [], message: 'No empty fields found.' };
  }

  const profile = await getUserProfile();
  if (!profile || Object.keys(profile).length === 0) {
    return { success: true, matches: [], message: 'Profile is empty. Add data first or use Learn Now.' };
  }

  const matches = [];

  for (const field of fields) {
    if (isExcludedInputType(field.fieldType)) continue;

    try {
      const match = await matchFieldToProfile(apiKey, profile, field);
      if (match && match.matched_value && match.confidence >= 0.4) {
        matches.push({
          selector: field.selector,
          value: match.matched_value,
          confidence: match.confidence,
          reasoning: match.reasoning,
        });
      }
    } catch (error) {
      console.error('[IndicFill BG] Error matching field:', error);
    }
  }

  return { success: true, matches };
}

// ============================================================
// Single AI Handlers (kept for flexibility)
// ============================================================

async function handleMatchField({ fieldContext }) {
  const apiKey = await getSessionApiKey();
  if (!apiKey) return { success: false, error: 'VAULT_LOCKED' };

  const profile = await getUserProfile();
  if (!profile || Object.keys(profile).length === 0) {
    return { success: true, match: { matched_value: null, confidence: 0, reasoning: 'Profile is empty.' } };
  }

  if (isExcludedInputType(fieldContext.fieldType)) {
    return { success: true, match: { matched_value: null, confidence: 0, reasoning: 'Excluded input type.' } };
  }

  const match = await matchFieldToProfile(apiKey, profile, fieldContext);
  return { success: true, match };
}

async function handleCategorizeData({ newFieldData }) {
  const apiKey = await getSessionApiKey();
  if (!apiKey) return { success: false, error: 'VAULT_LOCKED' };

  if (isExcludedInputType(newFieldData.fieldType)) {
    return { success: true, result: { action: 'SKIP', reasoning: 'Excluded input type.' } };
  }

  const settings = await getSettings();
  if (isSensitiveValue(newFieldData.value, settings.highTrustMode)) {
    return { success: true, result: { action: 'SKIP', reasoning: 'Sensitive data detected.' } };
  }

  const profile = await getUserProfile();
  const result = await categorizeNewData(apiKey, profile, newFieldData);
  return { success: true, result };
}

// ============================================================
// Extension Install/Update Handler
// ============================================================

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    console.log('[IndicFill] Extension installed. Welcome!');
  } else if (details.reason === 'update') {
    console.log(`[IndicFill] Extension updated to version ${chrome.runtime.getManifest().version}`);
  }
});
