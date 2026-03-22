/**
 * gemini_api.js
 * -------------
 * Handles all communication with the Gemini Flash API.
 * Contains two core prompts:
 *   1. The Matcher  – Maps a user profile to a specific HTML field.
 *   2. The Wise Learner – Categorizes new data against existing storage.
 */

// ============================================================
// Constants
// ============================================================

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const GEMINI_MODEL = 'gemini-3.1-flash-lite-preview';

// ============================================================
// Core API Call
// ============================================================

/**
 * Sends a prompt to Gemini Flash and returns the text response.
 * @param {string} apiKey - The user's Gemini Flash API key.
 * @param {string} systemInstruction - The system instruction for the model.
 * @param {string} userPrompt - The user's message/prompt to send.
 * @returns {Promise<string>} The model's text response.
 * @throws {Error} If the API call fails.
 */
async function callGemini(apiKey, systemInstruction, userPrompt) {
  const url = `${GEMINI_API_BASE}/${GEMINI_MODEL}:generateContent?key=${apiKey}`;

  const requestBody = {
    system_instruction: {
      parts: [{ text: systemInstruction }],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: userPrompt }],
      },
    ],
    generationConfig: {
      temperature: 0.1,       // Low temperature for deterministic matching
      maxOutputTokens: 1024,
      responseMimeType: 'application/json', // Request JSON output
    },
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(
      `Gemini API error (${response.status}): ${errorData?.error?.message || response.statusText}`
    );
  }

  const data = await response.json();

  // Extract text from response
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error('Gemini returned an empty response.');
  }

  return text;
}

// ============================================================
// The Matcher: Map user profile to a specific HTML form field
// ============================================================

const MATCHER_SYSTEM_INSTRUCTION = `You are "IndicFill AI", an expert data-mapping engine specifically trained on complex Indian university, examination, and recruitment forms (e.g., SSC, UPSC, IBPS, state portals).
Your sole purpose is to map a user's JSON profile to a single HTML form field with maximum accuracy.

CORE LOGIC:
1. Context Analysis: Look at the provided HTML Snippet, Field Name, ID, and Placeholder. Indian forms often use terrible legacy HTML (tables, random spans). Extract the TRUE meaning of the field from context.
2. Semantic Matching: Map the profile data understanding Indian contexts:
   - "father_name" = "Guardian Name", "S/O", "Care of"
   - "dob", "date_of_birth" = "D.O.B", "Date" (if context implies birth)
   - "aadhaar", "uidai" = "Aadhar No", "UID", "Any Govt ID"
   - "ssc_roll_no", "10th_roll" = "Matriculation Roll", "Class X Roll"
3. Value Selection: If multiple values exist (e.g. Current Address vs Permanent Address), use surrounding context to pick the exact right one.
4. If there is NO logical match, return null. Never guess blindly.
5. Provide a confidence float (0.0 to 1.0). Be confident (0.8+) if semantics strongly align.

OUTPUT FORMAT (strict JSON):
{
  "matched_value": "<exact string from profile or null>",
  "confidence": <float>,
  "reasoning": "<1 sentence explaining the match or lack thereof>"
}`;

/**
 * Uses Gemini to match a user's profile data to a specific HTML field.
 * @param {string} apiKey - The Gemini API key.
 * @param {Object} userProfile - The user's stored profile data.
 * @param {Object} fieldContext - Context about the HTML field.
 * @param {string} fieldContext.htmlSnippet - Surrounding HTML of the field.
 * @param {string} fieldContext.fieldType - The input type (text, select, etc.).
 * @param {string} fieldContext.fieldName - The name attribute.
 * @param {string} fieldContext.fieldId - The id attribute.
 * @param {string} fieldContext.placeholder - The placeholder text.
 * @param {string[]} [fieldContext.options] - Available options for select fields.
 * @returns {Promise<Object>} The match result with matched_value, confidence, reasoning.
 */
async function matchFieldToProfile(apiKey, userProfile, fieldContext) {
  const userPrompt = `USER PROFILE:
${JSON.stringify(userProfile, null, 2)}

HTML FIELD CONTEXT:
- HTML Snippet: ${fieldContext.htmlSnippet}
- Field Type: ${fieldContext.fieldType}
- Field Name: ${fieldContext.fieldName || 'N/A'}
- Field ID: ${fieldContext.fieldId || 'N/A'}
- Placeholder: ${fieldContext.placeholder || 'N/A'}
${fieldContext.options ? `- Available Options: ${JSON.stringify(fieldContext.options)}` : ''}

Match the most appropriate value from the user profile to this field.`;

  const responseText = await callGemini(apiKey, MATCHER_SYSTEM_INSTRUCTION, userPrompt);

  try {
    return JSON.parse(responseText);
  } catch (e) {
    // Try to extract JSON from the response if it has extra text
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }
    console.error('[IndicFill] Failed to parse Matcher response:', responseText);
    return { matched_value: null, confidence: 0, reasoning: 'Failed to parse response' };
  }
}

// ============================================================
// The Wise Learner: Categorize new data against existing storage
// ============================================================

const WISE_LEARNER_SYSTEM_INSTRUCTION = `You are the "Knowledge Librarian" for IndicFill AI. Your job is to ingest newly typed data from a web form and decide how to integrate it into the user's permanent local profile.

THE PROBLEM YOU ARE SOLVING:
Users type data into forms. If that data isn't in their profile yet, we want to save it so we can auto-fill it next time. However, we don't want to save duplicates.

RULES FOR CATEGORIZATION:
1. Examine the NEW FIELD value and its HTML context (what is the form asking for?).
2. Search the EXISTING USER PROFILE.
3. Determine the action:
   - "SKIP" -> The new value is functionally identical to an existing profile value (ignore minor formatting). Treat synonyms as identical.
   - "ADD" -> The new value represents a totally new piece of information (e.g., they typed an Alternate Mobile, and we only have a Primary).
   - "UPDATE" -> The new value clearly corrects a typo in an existing, identically-purposed field.
   - "VARIANT" -> A completely different answer for a similar concept (e.g., adding a "Current Address" when only "Permanent Address" exists).
   
CRITICAL: Do NOT "SKIP" if the form context implies a different field, even if the value is somewhat similar, unless it's genuinely the exact same entity. We want the profile to be rich and robust.

OUTPUT FORMAT (strict JSON):
{
  "action": "ADD" | "UPDATE" | "VARIANT" | "SKIP",
  "category_key": "<snake_case identifier, e.g. alternate_phone, 10th_marks>",
  "display_label": "<Human Readable Label, e.g. Alternate Phone>",
  "value": "<the exact value to store>",
  "replaces_key": "<only output if UPDATE, the old key being replaced>" or null,
  "reasoning": "<1 sentence why you chose this action>"
}`;

/**
 * Uses Gemini to analyze a new field value and decide how to store it.
 * @param {string} apiKey - The Gemini API key.
 * @param {Object} existingProfile - The user's current stored profile.
 * @param {Object} newFieldData - Data about the newly entered field.
 * @param {string} newFieldData.value - The value the user typed.
 * @param {string} newFieldData.htmlSnippet - Surrounding HTML context.
 * @param {string} newFieldData.fieldName - The name attribute of the field.
 * @param {string} newFieldData.fieldId - The id attribute.
 * @param {string} newFieldData.fieldType - The input type.
 * @returns {Promise<Object>} The categorization result.
 */
async function categorizeNewData(apiKey, existingProfile, newFieldData) {
  const userPrompt = `EXISTING USER PROFILE:
${JSON.stringify(existingProfile, null, 2)}

NEW FIELD DATA:
- Value entered: "${newFieldData.value}"
- HTML Context: ${newFieldData.htmlSnippet}
- Field Name: ${newFieldData.fieldName || 'N/A'}
- Field ID: ${newFieldData.fieldId || 'N/A'}
- Field Type: ${newFieldData.fieldType || 'text'}

Analyze this new data and tell me how it relates to the existing profile.`;

  const responseText = await callGemini(apiKey, WISE_LEARNER_SYSTEM_INSTRUCTION, userPrompt);

  try {
    return JSON.parse(responseText);
  } catch (e) {
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }
    console.error('[IndicFill] Failed to parse Wise Learner response:', responseText);
    return { action: 'SKIP', reasoning: 'Failed to parse response' };
  }
}

// ============================================================
// Exports
// ============================================================

export {
  callGemini,
  matchFieldToProfile,
  categorizeNewData,
  GEMINI_MODEL,
};
