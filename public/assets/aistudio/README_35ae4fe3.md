# Scrap Pay — Clean & Modern Login / Onboarding UI

A modern, responsive, mobile-first Login & Onboarding application for **Scrap Pay (कबाड़ बेचो, तुरंत पैसे पाओ)** built with a clean green theme using **Tailwind CSS**.

---

## 🌟 Key Features

1. **Clean & Modern Green Aesthetic (Tailwind CSS)**:
   - Emerald/Teal brand colors (`scrappay-600`, `emerald-50` to `emerald-800`).
   - Glassmorphic card styling, soft blurs, and micro-interactions.
   - Stepper indicator with interactive progress line and step dots (1 ➔ 2 ➔ 3 ➔ 4).

2. **Step 1: Mobile Number Input**:
   - `+91` Country code badge with Indian flag 🇮🇳.
   - 10-digit number validation (checks Indian phone format `^[6-9]\d{9}$`).
   - "Send OTP" button with real-time enable/disable and loading state.

3. **Step 2: OTP Verification**:
   - 6 individual digit input boxes with auto-focus, backward navigation (Backspace), and clipboard paste support.
   - Demo OTP auto-fill button (supports any 6-digit number or default `123456`).
   - 30-second resend countdown timer.
   - "Verify OTP" button moving directly to Step 3.

4. **Step 3: User Details & Role Selection**:
   - "Full Name" input field.
   - Two large selectable interactive role cards with distinct green border & background highlight when chosen:
     - 👤 **Customer** (*"मैं कबाड़ बेचना चाहता हूँ"*)
     - 🛺 **Pickup Partner** (*"मैं कबाड़ उठाना चाहता हूँ"*)
   - Real-time selection checkmark badges.

5. **Step 4: Dynamic Sub-type Selection**:
   - Displays user summary badge at the top.
   - **If Customer Selected**:
     - Label: **"आप किस तरह के कस्टमर हैं?"**
     - Dropdown & interactive quick-select cards:
       - 🏠 Normal Household (घर)
       - 🏪 Small Business (दुकान)
       - 🏢 Large Business (फैक्ट्री)
   - **If Pickup Partner Selected**:
     - Label: **"पिकअप के लिए आपके पास कौन सा वाहन है?"**
     - Dropdown & interactive quick-select cards:
       - 🚲 साइकिल
       - 🛵 स्कूटी / बाइक
       - 🛒 ठेला गाड़ी
       - 🛺 थ्री-व्हीलर / टोटो
       - 🚚 फोर-व्हीलर / पिकअप
   - Synchronized select dropdown and cards.
   - **"Submit & Start"** button is automatically enabled only when all required fields across all steps are filled.

6. **Success Alert & Odoo API Integration Ready**:
   - Beautiful celebratory modal displaying all collected information:
     - Mobile Number
     - Full Name
     - Role Selected
     - Subtype / Vehicle Selected
   - Live collapsible **Odoo API Payload** viewer with structured `res.partner` field mapping for instant backend integration.

---

## 🚀 How to Run

### Method 1: Direct File (No Server Needed)
Simply double-click `index.html` or open it in any web browser (Chrome, Edge, Firefox, Safari).

### Method 2: Local Node Server
Run the built-in zero-dependency server:
```bash
npm start
```
Then visit [http://localhost:3000](http://localhost:3000) in your browser.

---

## 🔌 Odoo ERP Integration Schema

When the user submits the form, the data structure generated is ready to be sent to Odoo API (`/xmlrpc/2/object` or REST API):

```json
{
  "mobile": "+919876543210",
  "full_name": "Rahul Sharma",
  "role": "customer",
  "sub_type": "Normal Household (घर)",
  "odoo_mapping": {
    "model": "res.partner",
    "fields": {
      "name": "Rahul Sharma",
      "phone": "+919876543210",
      "customer_rank": 1,
      "supplier_rank": 0,
      "x_scrap_user_role": "customer",
      "x_scrap_subtype": "Normal Household (घर)"
    }
  }
}
```
