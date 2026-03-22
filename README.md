# IndicFill AI - Smart Form Assistant

Welcome to **IndicFill AI**, a next-generation Chrome Extension that uses the power of Google's Gemini Flash AI to understand, learn, and automatically fill out complex web forms for you. 

Unlike traditional autofill extensions that rely on rigid rules, IndicFill AI reads the context of the webpage to intelligently match your personal information to the correct fields—even when websites use weird labels, custom dropdowns, or complex layouts!

---

## 🚀 Getting Started

### 1. Setup Your Secure Vault
Because IndicFill AI uses Google's powerful Gemini AI, you need your own free API key.
1. Click the extension icon in Chrome to open the Side Panel.
2. Under the **Vault** tab, click **Get API Key ↗** to log into Google AI Studio and generate a free API key.
3. Paste your API key into the Vault setup screen.
4. Create a **Master Password**. Your API key will be encrypted locally using military-grade `AES-256-GCM` encryption. No one can access it but you!

### 2. Unlock the Vault
Whenever you restart Chrome, open the Side Panel and enter your Master Password to unlock the vault for that browsing session.

---

## 🧠 Building Your Profile

IndicFill AI needs to learn your personal information before it can fill out forms. You can add data in two ways:

### Method 1: "Learn Now" (Recommended)
The fastest way to teach the AI is to let it watch you fill out a form!
1. Go to any web form (like a job application, government portal, or checkout page).
2. Fill out the form manually with your actual information.
3. Open the Side Panel and click the green **"Learn Now"** button.
4. The AI will scan the page, categorize your data into neat domains (Identity, Contact, Address, etc.), and present you with a summary.
5. Review the learned data in the panel and click the **Checkmark (✔)** to accept it into your profile.

### Method 2: Manual Entry
1. In the Side Panel, go to the **Profile** tab.
2. Click **Add**.
3. Choose a category (Domain), type a Label (like "Work Email"), and enter your value. 

---

## ⚡ Using Auto-Fill

Once you have data stored in your Profile, filling out tedious forms becomes magical.

### Auto Fill Button (Bulk Autofill)
1. Navigate to a new, empty web form.
2. Open the Side Panel and click the purple **"Auto Fill"** button.
3. The AI will scan the entire page and match every empty field against your Profile.
4. **Ghost UI**: The extension will inject gray, italicized "ghost text" directly into the webpage fields.
5. Click the **Green Tick (✔)** next to any suggestion to instantly fill the field!

### Passive Auto-Suggest (Click to Fill)
Don't want to use the bulk button? No problem!
1. Simply click on any empty input field or dropdown menu on a website.
2. If IndicFill AI recognizes the field and has a match in your Profile, the Ghost UI will automatically pop up!
3. Click the **Green Tick (✔)** to accept it, or the **Red Cross (✖)** to instantly dismiss the suggestion and ignore that field.

*(Note: You can also just start typing to override the suggested text!)*

---

## 🛠 Managing Your Data

Go to the **Profile** tab in the Side Panel to view your complete local Knowledge Base.
- **Edit**: Click the Pencil icon next to any entry. You can edit both the **Label** (e.g., changing "Email Primary" to "Personal Email") and the **Value**.
- **Delete**: Click the Trash icon to remove outdated information.
- **Secure**: All of your profile data is stored strictly in your browser's Local Storage. It never leaves your computer except to communicate securely with the official Gemini API.

Enjoy a faster, smarter browsing experience with IndicFill AI!
