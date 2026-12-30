# ANVI Hospital Management System 2027 — v8 (Performance, Bug Fixes & Ward Transfer Sync)

## How to Run
1. Extract `ANVI_Hospital_Management_2027_v8.zip`.
2. Open `index.html` in any modern browser (Chrome, Edge, Firefox, Safari). No server or build step is required.
3. Sign in with any role PIN (default Admin PIN: `1234`, Doctor/Nursing: `2222`, Lab: `3333`, Radiology: `4444`) and click **Load demo patient** to test every feature right away.

## What's New in v8
- **Automatic Ward Transfer Sync**: Saving, editing, or deleting an **ISBAR Transfer** entry automatically updates the patient's **Ward / Bed** across Patient Details, the Patient Registry table, Recent Patients, Discharge Summaries, and all Letterhead PDFs. New transfer forms also pre-fill **From ward / bed** with the patient's current ward.
- **Major Speed & Responsiveness Boost**:
  - **Lazy View-Scoped Rendering**: Only the currently open page re-renders on save/edit instead of rebuilding all hidden tabs and tables every time.
  - **Instant Tab Switching**: Switching clinical tabs inside a patient record no longer rebuilds the header, banner, or tab bar.
  - **O(1) Patient Index (`Map`)**: Instant patient lookup and UHID generation even with hundreds of records.
  - **In-Memory Thumbnail Cache & Persistent Observer**: Eliminates redundant IndexedDB reads when viewing images or switching tabs.
  - **Faster Scrolling & Offline Load**: Removed expensive sticky `backdrop-filter: blur()` repaints, added `content-visibility: auto` on entry cards, and made Google Fonts non-blocking for offline hospital PCs.
- **Bug & Error Fixes**:
  - Fixed UTC vs. local timezone mismatch on `datetime-local` fields (Life Support **Stop Now**, Discharge auto-fill, and DOB max date).
  - Consolidated duplicate global `click` listeners into a single delegated handler.
  - Fixed orphaned file cleanup in IndexedDB when removing existing attachments during entry edits.
  - Guarded IndexedDB transactions against private-browsing/unavailable DB crashes, normalized imported backups, and revoked exported Blob URLs to prevent memory leaks.
