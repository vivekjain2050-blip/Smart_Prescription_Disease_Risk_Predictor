# Database Schema Specification (MongoDB)

This document describes the schema designs for MongoDB collections used in the application, distinguishing **account-level** collections, **shared reference** catalogs, and **patient-scoped** clinical collections.

> **Status Legend:** `users` and `patientprofiles` reflect implemented Mongoose schemas in `backend/models/`. Collections marked **Proposed** define mandatory `accountOwnerId` and `patientProfileId` foreign-key and index contracts for upcoming modules.

---

## 1. Account-Level Collection: `users` (`Implemented`)
Managed by: **Member 1** (`backend/models/User.js`)

Represents the single authenticated account owner. Never represents non-`self` family patients.

```json
{
  "_id": "ObjectId",
  "name": "String (Required, 2-70 chars)",
  "email": "String (Required, Unique, Lowercase, max 254 chars)",
  "password": "String (Required, Hashed with bcrypt, select: false)",
  "age": "Number (0-125, legacy/self sync compatibility)",
  "gender": "String (Enum: ['male', 'female', 'other'], legacy/self sync compatibility)",
  "bloodGroup": "String (Enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])",
  "contactNumber": "String (max 25 chars)",
  "address": "String (max 200 chars)",
  "allergies": ["String"],
  "chronicConditions": ["String"],
  "activePatientCount": "Number (Min: 0, select: false — atomic limit counter for active PatientProfiles)",
  "isActive": "Boolean (Default: true — account archive/reactivation flag)",
  "tokenVersion": "Number (Default: 0, Non-negative integer — invalidated on account archive)",
  "createdAt": "Date (Default: now)",
  "updatedAt": "Date (Default: now)"
}
```

---

## 2. Patient Profile Collection: `patientprofiles` (`Implemented`)
Managed by: **Member 1** (`backend/models/PatientProfile.js`)

Represents each individual patient managed by an account owner (`self` plus up to 14 additional active family profiles; 15 active maximum per owner).

```json
{
  "_id": "ObjectId",
  "accountOwnerId": "ObjectId (Ref: 'User', Required, Immutable)",
  "name": "String (Required, 2-70 chars)",
  "relationship": "String (Enum: ['self', 'spouse', 'son', 'daughter', 'parent', 'sibling', 'other'], Default: 'other')",
  "dateOfBirth": "Date (Optional, past date within 125 years)",
  "age": "Number (Optional, 0-125)",
  "gender": "String (Enum: ['male', 'female', 'other'], Default: 'other')",
  "bloodGroup": "String (Enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])",
  "contactNumber": "String (Optional, max 25 chars)",
  "address": "String (Optional, max 200 chars)",
  "allergies": ["String (Max 30 items, <= 60 chars each)"],
  "chronicConditions": ["String (Max 30 items, <= 60 chars each)"],
  "isActive": "Boolean (Default: true; 'self' profile cannot be set to false)",
  "createdAt": "Date (Default: now)",
  "updatedAt": "Date (Default: now)"
}
```

### Indexes & Invariants (`patientprofiles`)
- `{ accountOwnerId: 1, isActive: 1 }` — Fast lookup for an owner's active vs. archived family profiles.
- `{ accountOwnerId: 1, relationship: 1 }` with `unique: true` and `partialFilterExpression: { relationship: 'self', isActive: true }` — Guarantees at most one active `self` profile per owner.

---

## 3. Shared Reference Catalogs: `medicines` & `druginteractions` (`Proposed`)
Managed by: **Member 3** (Shared Clinical Knowledge Base — **Not patient-scoped**)

These collections contain global pharmacological reference rules and must **never** carry `accountOwnerId` or `patientProfileId` fields, and must **never** be modified or deleted during patient archival or permanent account deletion.

```json
// druginteractions (shared reference rules)
{
  "_id": "ObjectId",
  "drugA": "String (Required, Normalized lowercase/indexed)",
  "drugB": "String (Required, Normalized lowercase/indexed)",
  "severity": "String (Enum: ['Low', 'Moderate', 'High', 'Critical'])",
  "description": "String",
  "recommendation": "String"
}
```

---

## 4. Patient-Scoped Clinical Collections (`Proposed` — Ownership Standard)

All patient-specific clinical collections implemented by Members 2, 3, and 4 **must** include both ownership fields:
- `accountOwnerId`: `ObjectId` (`ref: 'User'`, `required: true`, `immutable: true`) — derived from authenticated JWT.
- `patientProfileId`: `ObjectId` (`ref: 'PatientProfile'`, `required: true`, `immutable: true`) — validated to belong to `accountOwnerId` and have `isActive: true` at creation time.

All database reads and mutations must filter by both `accountOwnerId` and `patientProfileId`. Future modules must register cascade cleanup hooks with `ACCOUNT_CASCADE_CLEANUP_HANDLERS` (`backend/controllers/authController.js`) so permanent account deletion (`DELETE /api/auth/account`) removes all patient-owned clinical records atomically within the deletion transaction.

### 4.1 `medicalrecords` Collection (Member 2 — `Proposed`)
```json
{
  "_id": "ObjectId",
  "accountOwnerId": "ObjectId (Ref: 'User', Required, Immutable)",
  "patientProfileId": "ObjectId (Ref: 'PatientProfile', Required, Immutable)",
  "recordType": "String (Enum: ['prescription', 'lab_report'], Required)",
  "title": "String (Required)",
  "recordDate": "Date (Required)",
  "doctorOrLabName": "String",
  "fileUrl": "String (Path or URL to uploaded PDF/image)",
  "fileName": "String",
  "medicines": [
    {
      "name": "String",
      "dosage": "String",
      "frequency": "String",
      "duration": "String"
    }
  ],
  "extractedText": "String (OCR extracted text if applicable)",
  "notes": "String",
  "createdAt": "Date (Default: now)",
  "updatedAt": "Date (Default: now)"
}
```
- **Required Indexes**:
  - `{ accountOwnerId: 1, patientProfileId: 1, recordDate: -1 }`
  - `{ accountOwnerId: 1, patientProfileId: 1, recordType: 1, recordDate: -1 }`

### 4.2 `patientinteractionlogs` Collection (Member 3 — `Proposed`)
Stores patient-specific drug interaction check results and active medication alerts without modifying shared `medicines` / `druginteractions` catalogs.
```json
{
  "_id": "ObjectId",
  "accountOwnerId": "ObjectId (Ref: 'User', Required, Immutable)",
  "patientProfileId": "ObjectId (Ref: 'PatientProfile', Required, Immutable)",
  "checkedMedicines": ["String (Required)"],
  "hasInteractions": "Boolean (Required)",
  "totalAlerts": "Number (Default: 0)",
  "alerts": [
    {
      "drugA": "String",
      "drugB": "String",
      "severity": "String (Enum: ['Low', 'Moderate', 'High', 'Critical'])",
      "description": "String",
      "recommendation": "String"
    }
  ],
  "checkedAt": "Date (Default: now)",
  "createdAt": "Date (Default: now)",
  "updatedAt": "Date (Default: now)"
}
```
- **Required Indexes**:
  - `{ accountOwnerId: 1, patientProfileId: 1, checkedAt: -1 }`

### 4.3 `riskassessments` Collection (Member 4 — `Implemented`)
```json
{
  "_id": "ObjectId",
  "accountOwnerId": "ObjectId (Ref: 'User', Required, Immutable)",
  "patientProfileId": "ObjectId (Ref: 'PatientProfile', Required, Immutable)",
  "assessmentDate": "Date (Default: now)",
  "inputMetrics": {
    "age": "Number",
    "bmi": "Number",
    "systolicBp": "Number",
    "diastolicBp": "Number",
    "fastingBloodSugar": "Number",
    "cholesterol": "Number"
  },
  "predictedDisease": "String",
  "riskScore": "Number (0 - 100)",
  "riskCategory": "String (Enum: ['Low', 'Moderate', 'High'])",
  "suggestedLabTests": [
    {
      "testName": "String",
      "purpose": "String"
    }
  ],
  "roadmap": {
    "threeMonth": "String",
    "sixMonth": "String",
    "oneYear": "String"
  },
  "createdAt": "Date (Default: now)",
  "updatedAt": "Date (Default: now)"
}
```
- **Required Indexes**:
  - `{ accountOwnerId: 1, patientProfileId: 1, assessmentDate: -1 }`
