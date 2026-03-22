/**
 * storage_manager.js
 * ------------------
 * Manages chrome.storage.local and chrome.storage.session.
 * Implements AES-GCM Encrypted Vault for the Gemini API Key using Web Crypto API.
 * Contains Privacy Guardrails to filter sensitive fields.
 */

// ============================================================
// Constants
// ============================================================

const STORAGE_KEYS = {
  ENCRYPTED_API_KEY: 'indicfill_encrypted_api_key',
  API_KEY_SALT: 'indicfill_api_key_salt',
  API_KEY_IV: 'indicfill_api_key_iv',
  USER_PROFILE: 'indicfill_user_profile',
  SETTINGS: 'indicfill_settings',
  SESSION_API_KEY: 'indicfill_session_api_key', // stored in chrome.storage.session
};

// Privacy Guardrails: patterns to exclude from learning
const SENSITIVE_PATTERNS = {
  // Credit card: 13-19 digit numbers (with optional spaces/dashes)
  CREDIT_CARD: /\b(?:\d[ -]*?){13,19}\b/,
  // CVV: 3 or 4 digit number
  CVV: /^\d{3,4}$/,
  // Aadhaar: 12-digit number with optional spaces
  AADHAAR: /\b\d{4}\s?\d{4}\s?\d{4}\b/,
  // PAN: 5 letters, 4 digits, 1 letter
  PAN: /^[A-Z]{5}\d{4}[A-Z]$/i,
};

// Input types to always skip
const EXCLUDED_INPUT_TYPES = ['password'];

// ============================================================
// Encrypted Vault: AES-GCM encryption for Gemini API Key
// ============================================================

/**
 * Derives an AES-GCM CryptoKey from a master password using PBKDF2.
 * @param {string} password - The user's master password.
 * @param {Uint8Array} salt - A random salt for key derivation.
 * @returns {Promise<CryptoKey>} The derived AES-GCM key.
 */
async function deriveKey(password, salt) {
  // Import the password as raw key material for PBKDF2
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  // Derive a 256-bit AES-GCM key from the password
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt,
      iterations: 600000, // High iteration count for security
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypts the API key with the master password and saves it to chrome.storage.local.
 * Also caches the decrypted key in chrome.storage.session for the current browser session.
 * @param {string} apiKey - The Gemini Flash API Key.
 * @param {string} masterPassword - The user's master password.
 * @returns {Promise<boolean>} True if successful.
 */
async function encryptAndSaveApiKey(apiKey, masterPassword) {
  try {
    // Generate a random salt and IV
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));

    // Derive the encryption key from the master password
    const key = await deriveKey(masterPassword, salt);

    // Encrypt the API key
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv },
      key,
      new TextEncoder().encode(apiKey)
    );

    // Save encrypted data, salt, and IV to persistent storage
    await chrome.storage.local.set({
      [STORAGE_KEYS.ENCRYPTED_API_KEY]: Array.from(new Uint8Array(encrypted)),
      [STORAGE_KEYS.API_KEY_SALT]: Array.from(salt),
      [STORAGE_KEYS.API_KEY_IV]: Array.from(iv),
    });

    // Cache the decrypted API key in session storage (RAM only, cleared on browser close)
    await chrome.storage.session.set({
      [STORAGE_KEYS.SESSION_API_KEY]: apiKey,
    });

    return true;
  } catch (error) {
    console.error('[IndicFill] Failed to encrypt and save API key:', error);
    return false;
  }
}

/**
 * Decrypts the API key from storage using the master password.
 * Caches the result in chrome.storage.session so the user only needs to unlock once per session.
 * @param {string} masterPassword - The user's master password.
 * @returns {Promise<string|null>} The decrypted API key, or null if decryption fails.
 */
async function decryptApiKey(masterPassword) {
  try {
    // First check if we already have it in session storage (RAM)
    const sessionData = await chrome.storage.session.get(STORAGE_KEYS.SESSION_API_KEY);
    if (sessionData[STORAGE_KEYS.SESSION_API_KEY]) {
      return sessionData[STORAGE_KEYS.SESSION_API_KEY];
    }

    // Retrieve encrypted data from persistent storage
    const data = await chrome.storage.local.get([
      STORAGE_KEYS.ENCRYPTED_API_KEY,
      STORAGE_KEYS.API_KEY_SALT,
      STORAGE_KEYS.API_KEY_IV,
    ]);

    if (!data[STORAGE_KEYS.ENCRYPTED_API_KEY]) {
      return null; // No API key has been saved yet
    }

    const salt = new Uint8Array(data[STORAGE_KEYS.API_KEY_SALT]);
    const iv = new Uint8Array(data[STORAGE_KEYS.API_KEY_IV]);
    const encryptedData = new Uint8Array(data[STORAGE_KEYS.ENCRYPTED_API_KEY]);

    // Derive the same key from the master password
    const key = await deriveKey(masterPassword, salt);

    // Decrypt
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv },
      key,
      encryptedData
    );

    const apiKey = new TextDecoder().decode(decrypted);

    // Cache in session storage so user doesn't need to re-enter password
    await chrome.storage.session.set({
      [STORAGE_KEYS.SESSION_API_KEY]: apiKey,
    });

    return apiKey;
  } catch (error) {
    console.error('[IndicFill] Failed to decrypt API key (wrong password?):', error);
    return null; // Wrong password or corrupted data
  }
}

/**
 * Gets the API key from session storage (already unlocked).
 * Returns null if the vault hasn't been unlocked this session.
 * @returns {Promise<string|null>}
 */
async function getSessionApiKey() {
  try {
    const sessionData = await chrome.storage.session.get(STORAGE_KEYS.SESSION_API_KEY);
    return sessionData[STORAGE_KEYS.SESSION_API_KEY] || null;
  } catch (error) {
    console.error('[IndicFill] Failed to get session API key:', error);
    return null;
  }
}

/**
 * Checks if an encrypted API key exists in storage (i.e., user has completed onboarding).
 * @returns {Promise<boolean>}
 */
async function hasEncryptedApiKey() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.ENCRYPTED_API_KEY);
  return !!data[STORAGE_KEYS.ENCRYPTED_API_KEY];
}

/**
 * Checks if the vault is currently unlocked for this session.
 * @returns {Promise<boolean>}
 */
async function isVaultUnlocked() {
  const key = await getSessionApiKey();
  return key !== null;
}

// ============================================================
// User Profile CRUD Operations
// ============================================================

/**
 * Gets the full user profile from chrome.storage.local.
 * @returns {Promise<Object>} The user profile object, or empty object.
 */
async function getUserProfile() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.USER_PROFILE);
  return data[STORAGE_KEYS.USER_PROFILE] || {};
}

/**
 * Saves the entire user profile to chrome.storage.local.
 * @param {Object} profile - The full profile object to save.
 * @returns {Promise<void>}
 */
async function saveUserProfile(profile) {
  await chrome.storage.local.set({
    [STORAGE_KEYS.USER_PROFILE]: profile,
  });
}

/**
 * Updates specific fields in the user profile without overwriting everything.
 * @param {Object} updates - Key-value pairs to merge into the profile.
 * @returns {Promise<Object>} The updated profile.
 */
async function updateUserProfile(updates) {
  const profile = await getUserProfile();
  const updatedProfile = { ...profile, ...updates };
  await saveUserProfile(updatedProfile);
  return updatedProfile;
}

/**
 * Deletes a specific field from the user profile.
 * @param {string} fieldKey - The key to delete from the profile.
 * @returns {Promise<Object>} The updated profile.
 */
async function deleteProfileField(fieldKey) {
  const profile = await getUserProfile();
  delete profile[fieldKey];
  await saveUserProfile(profile);
  return profile;
}

/**
 * Clears the entire user profile.
 * @returns {Promise<void>}
 */
async function clearUserProfile() {
  await chrome.storage.local.remove(STORAGE_KEYS.USER_PROFILE);
}

// ============================================================
// Settings Management
// ============================================================

/**
 * Gets settings from storage.
 * @returns {Promise<Object>} Settings object.
 */
async function getSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  return data[STORAGE_KEYS.SETTINGS] || {
    highTrustMode: false, // When true, allows Aadhaar/PAN to be learned
    enabled: true,        // Master toggle for the extension
  };
}

/**
 * Saves settings to storage.
 * @param {Object} settings - The settings object.
 * @returns {Promise<void>}
 */
async function saveSettings(settings) {
  await chrome.storage.local.set({
    [STORAGE_KEYS.SETTINGS]: settings,
  });
}

// ============================================================
// Privacy Guardrails
// ============================================================

/**
 * Checks if an input field should be excluded from learning based on its type.
 * @param {string} inputType - The type attribute of the input element.
 * @returns {boolean} True if the field should be excluded.
 */
function isExcludedInputType(inputType) {
  return EXCLUDED_INPUT_TYPES.includes((inputType || '').toLowerCase());
}

/**
 * Checks if a value matches any sensitive data pattern.
 * Respects the High-Trust Mode setting for govt IDs.
 * @param {string} value - The value to check.
 * @param {boolean} highTrustMode - Whether High-Trust Mode is enabled.
 * @returns {boolean} True if the value is sensitive and should be excluded.
 */
function isSensitiveValue(value, highTrustMode = false) {
  if (!value || typeof value !== 'string') return false;

  const trimmed = value.trim();

  // Always block credit cards and CVVs
  if (SENSITIVE_PATTERNS.CREDIT_CARD.test(trimmed)) return true;
  if (SENSITIVE_PATTERNS.CVV.test(trimmed)) return true;

  // Block Aadhaar and PAN unless High-Trust Mode is active
  if (!highTrustMode) {
    if (SENSITIVE_PATTERNS.AADHAAR.test(trimmed)) return true;
    if (SENSITIVE_PATTERNS.PAN.test(trimmed)) return true;
  }

  return false;
}

// ============================================================
// Exports (for use in service_worker.js via import)
// ============================================================

export {
  STORAGE_KEYS,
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
  getSettings,
  saveSettings,
  isExcludedInputType,
  isSensitiveValue,
};
