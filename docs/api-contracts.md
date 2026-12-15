# API Contracts: Smart Prescription & Disease Risk Predictor

This document outlines the standard REST API contracts across all four modules, including the **canonical Patient Context architecture** for owner-managed family health management.

> **Status Legend:** Endpoints marked **Implemented** reflect live backend behavior in this repository. Sections marked **Proposed (Member 2 / 3 / 4 / Phase B)** define required integration contracts for upcoming work and must not be treated as already implemented.

---

## 1. General Standards
- **Base URL**: `http://localhost:5000/api`
- **ML Service URL**: `http://localhost:8000`
- **Content-Type**: `application/json` (or `multipart/form-data` for file uploads)
- **Authentication**: JWT Bearer Token in `Authorization` header (`Bearer <token>`) for protected routes.

### Standard Response Envelope
```json
{
  "success": true,
  "message": "Operation successful description",
  "data": {}
}
```

### Standard Error Envelope
```json
{
  "success": false,
  "message": "Error description here"
}
```

---

## 2. Canonical Application-Wide Patient Context Contract

### 2.1 Core Ownership Model
- **`User` (`accountOwnerId`)**: Authentication credentials, account lifecycle (`isActive`, `tokenVersion`), profile limit counter (`activePatientCount`), and account-level settings. Derived **exclusively** from the verified JWT (`req.user._id`).
- **`PatientProfile` (`patientProfileId`)**: Individual clinical profile (`self`, `spouse`, `son`, `daughter`, `parent`, `sibling`, `other`) owned by a `User` (`accountOwnerId`).
- **Frontend Source of Truth**: `PatientContext` (`selectedPatientProfileId` persisted in `localStorage` and validated against `GET /api/patients`).

### 2.2 Transport Rules for `patientProfileId`
Do **not** introduce a custom patient-context HTTP header (such as `X-Patient-Profile-Id`). Communicate `patientProfileId` explicitly per endpoint contract:

| Endpoint Category | `patientProfileId` Transport | Example |
| :--- | :--- | :--- |
| **Account-level operations** (`/api/auth/*`) | **Omitted** (uses authenticated JWT `User`) | `PATCH /api/auth/archive-account`, `DELETE /api/auth/account` |
| **Shared reference lookups** (medicine catalog, general drug-interaction reference rules) | **Omitted** (non-patient reference data) | `GET /api/medicines?search=...` *(Proposed)* |
| **Direct PatientProfile resource endpoints** (`/api/patients/:id*`) | `:id` **URL path parameter** | `PUT /api/patients/:id`, `PATCH /api/patients/:id/archive` |
| **Patient-specific `GET` endpoints & exports/PDF reports** | `?patientProfileId=<id>` **query parameter** | `GET /api/records?patientProfileId=<id>` *(Proposed)* |
| **Patient-specific `POST` create/check endpoints** | `patientProfileId` in **request body** (or multipart form field) | `POST /api/records`, `POST /api/risk-assessments` *(Proposed)* |
| **Patient-specific `PUT` / `PATCH` sub-resource endpoints** | `patientProfileId` in body where appropriate, or derived & ownership-verified from the persisted resource | `PUT /api/records/:id` *(Proposed)* |

### 2.3 Mandatory Backend Ownership Validation
Every patient-specific endpoint must enforce the following validation chain after `protect` middleware:
1. Extract `accountOwnerId` strictly from `req.user._id` (never trust `accountOwnerId` in request body/query).
2. Validate `patientProfileId` as a strict 24-character hexadecimal MongoDB ObjectId (`/^[a-fA-F0-9]{24}$/`).
3. Query `PatientProfile.findOne({ _id: patientProfileId, accountOwnerId, isActive: true })`.
   - Archived profiles (`isActive: false`) must be rejected on normal clinical reads, writes, predictions, and report generation.
4. Scope all downstream clinical database queries and writes to both `{ accountOwnerId, patientProfileId }`.
5. Never return data from `req.user` (`User`) as clinical patient data when a family member `PatientProfile` is targeted.

### 2.4 Standard Patient Context Errors
| Condition | HTTP Status | Standard Response |
| :--- | :--- | :--- |
| Missing `patientProfileId` (on endpoints requiring it) | `400 Bad Request` | `{ "success": false, "message": "patientProfileId is required" }` |
| Malformed `patientProfileId` (not 24-char hex ObjectId) | `400 Bad Request` | `{ "success": false, "message": "Invalid patient profile ID" }` |
| Missing, unowned (cross-owner), or archived `PatientProfile` (`isActive: false`) | `404 Not Found` | `{ "success": false, "message": "Patient profile not found" }` |
| Unauthenticated, expired, version-mismatched JWT, or archived `User` account | `401 Unauthorized` | `{ "success": false, "message": "Not authorized..." }` |

---

## 3. Module 1: Authentication, Account Lifecycle & Family Management (Member 1 — Implemented)
- Owner: **Member 1** (`family-health-management`)

### 3.1 Register User (`Implemented`, Account-Level)
- **Method**: `POST`
- **Endpoint**: `/api/auth/register`
- **Behavior**: Creates a `User` (`activePatientCount: 1`, `isActive: true`, `tokenVersion: 0`) and one active default `self` `PatientProfile` atomically.
- **Request Body**:
  ```json
  {
    "name": "John Doe",
    "email": "john@example.com",
    "password": "SecurePassword123"
  }
  ```
- **Response** (`201 Created`):
  ```json
  {
    "success": true,
    "message": "User registered successfully",
    "data": {
      "user": {
        "id": "673cf901...",
        "name": "John Doe",
        "email": "john@example.com"
      },
      "token": "jwt_token_string"
    }
  }
  ```

### 3.2 Login User (`Implemented`, Account-Level)
- **Method**: `POST`
- **Endpoint**: `/api/auth/login`
- **Request Body**: `{ "email": "john@example.com", "password": "SecurePassword123" }`
- **Response** (`200 OK`): `{ "success": true, "message": "Login successful", "data": { "user": { "id": "673cf901...", "name": "John Doe", "email": "john@example.com", "age": null, "gender": "other", "bloodGroup": null }, "token": "jwt_token_string" } }`
- **Archived Account** (`403 Forbidden`, only after valid password): `{ "success": false, "message": "Account is archived. Please reactivate your account to continue." }`

### 3.3 Get / Update Owner Profile (`Implemented`, Account-Level + Self Sync)
- **Methods & Endpoints**: `GET /api/auth/profile`, `PUT /api/auth/profile`
- **Headers**: `Authorization: Bearer <token>`
- **Behavior**: Retrieves or updates the authenticated owner's `User` document and synchronizes editable health fields to the owner's active `self` `PatientProfile`.
- **Note**: For editing non-`self` family profiles (and PatientContext-scoped editing), use `/api/patients/:id`.

### 3.4 Account Archive, Self-Reactivation & Permanent Deletion (`Implemented`, Account-Level)
- `PATCH /api/auth/archive-account` (`Private`): Body `{ "currentPassword": "..." }`. Sets `User.isActive = false`, increments `tokenVersion`, immediately rejects active JWTs, and preserves all `PatientProfile` records.
- `POST /api/auth/reactivate-account` (`Public`, strictly rate-limited): Body `{ "email": "...", "password": "..." }`. Restores `User.isActive = true` without resetting `tokenVersion` and returns `{ "success": true, "message": "Account reactivated successfully", "data": { "user": { ... }, "token": "..." } }`.
- `DELETE /api/auth/account` (`Private`, requires active MongoDB transaction): Body `{ "currentPassword": "...", "confirmation": "DELETE" }`. Permanently deletes all owned `PatientProfile` documents (active and archived) and the `User` document. Returns `503` if transactions are unavailable.

### 3.5 Family PatientProfile Management (`Implemented`, Patient-Scoped)
All endpoints require `Authorization: Bearer <token>` and derive `accountOwnerId` exclusively from JWT:
- `POST /api/patients` (`201 Created`): Creates an active non-`self` `PatientProfile` (max `15` active profiles per owner). Returns `{ "success": true, "message": "Patient profile created successfully", "data": { "patient": { ... } } }`.
- `GET /api/patients` (`200 OK`): Returns owner's active profiles (`isActive: true`, `self` first): `{ "success": true, "data": { "patients": [ ... ] } }`.
- `GET /api/patients/archived` (`200 OK`): Returns owner's archived profiles (`isActive: false`): `{ "success": true, "data": { "patients": [ ... ] } }`.
- `GET /api/patients/:id` (`200 OK`): Returns a single active owned profile, or `404` `'Patient profile not found'`.
- `PUT /api/patients/:id` (`200 OK`): Updates an active owned profile (cannot change `self` relationship or assign `self`; syncs `self` edits to `User`).
- `PATCH /api/patients/:id/archive` (`200 OK`): Soft-archives a non-`self` active profile (`isActive: false`) and decrements `activePatientCount`. Rejects `self` with `400`.
- `PATCH /api/patients/:id/restore` (`200 OK`): Atomically reserves an active slot (`< 15`) and restores an archived non-`self` profile (`isActive: true`).

### 3.6 Get Dashboard Summary (`Implemented`)
- **Method**: `GET`
- **Endpoint**: `/api/dashboard/summary?patientProfileId=<id>`
- **Headers**: `Authorization: Bearer <token>` (Rate-limited, JWT-protected, and `resolvePatientContext()`-validated)
- **Behavior**:
  - Strictly requires an active `patientProfileId` query parameter belonging to `req.user._id`.
  - Returns separated `user` (owner metadata) and `patient` (resolved `PatientProfile` clinical demographics, allergies, chronic conditions).
  - `stats` fields (`totalPrescriptions`, `totalLabReports`, `activeMedicationsCount`, `drugInteractionsDetected`) default to `0` and `recentRecords` is `[]` until Members 2 and 3 integrate their modules.
  - `latestAssessment`, `assessmentStatus`, `riskTrend`, `healthRoadmapSummary`, and `roadmapStatus` are populated from the selected patient's `RiskAssessment` history (Member 4).
- **Current Implemented Response** (`200 OK`):
  ```json
  {
    "success": true,
    "data": {
      "user": {
        "id": "673cf901...",
        "name": "John Doe",
        "email": "john@example.com",
        "age": null,
        "gender": "other",
        "bloodGroup": "O+",
        "allergies": [],
        "chronicConditions": []
      },
      "stats": {
        "totalPrescriptions": 0,
        "totalLabReports": 0,
        "activeMedicationsCount": 0,
        "drugInteractionsDetected": 0
      },
      "latestAssessment": null,
      "assessmentStatus": {
        "available": false,
        "message": "No disease risk assessment has been generated yet."
      },
      "riskTrend": [],
      "recentRecords": [],
      "healthRoadmapSummary": [],
      "roadmapStatus": {
        "available": false,
        "message": "No personalized health roadmap has been generated yet."
      }
    }
  }
  ```
- **Proposed Update (Phase B — Not Yet Implemented)**:
  - Update endpoint to accept `GET /api/dashboard/summary?patientProfileId=<id>` (defaulting to the owner's active `self` profile when omitted for backward compatibility).
  - Validate `patientProfileId` against JWT `accountOwnerId` and `isActive: true` (`400` invalid ID, `404` archived/unowned/missing).
  - Return the selected `PatientProfile` details (`patient` summary + aligned demographics, allergies, chronic conditions) and scope future KPI stats, `recentRecords`, `latestAssessment`, `riskTrend`, and `healthRoadmapSummary` exclusively to `{ accountOwnerId, patientProfileId }`.

---

## 4. Module 2: Medical Records, Prescriptions & History (Member 2 — Proposed)
- Status: **Not yet implemented** (Target Branch: `member-2-records`)
- **Required Scoping**: Every medical record, prescription, uploaded document, and timeline entry must belong to both `accountOwnerId` (from JWT) and a validated active `patientProfileId`.

### 4.1 Upload Prescription / Lab Report (`Proposed`)
- **Method**: `POST`
- **Endpoint**: `/api/records`
- **Headers**: `Authorization: Bearer <token>`, `Content-Type: multipart/form-data`
- **Form Data**:
  - `patientProfileId` (**Required**): Active `PatientProfile` ID owned by authenticated user
  - `file`: (binary document: PDF, JPG, PNG)
  - `recordType`: `"prescription"` | `"lab_report"`
  - `recordDate`: `"YYYY-MM-DD"`
  - `title`: `"Dr. Smith Consultation"`
  - `doctorOrLabName`: `"City Health Clinic"`
  - `medicines`: JSON string of medicines `[{"name": "Metformin", "dosage": "500mg"}]`
  - `notes`: `"Follow-up after blood sugar test"`
- **Response** (`201 Created`):
  ```json
  {
    "success": true,
    "message": "Medical record uploaded successfully",
    "data": {
      "_id": "673d0a...",
      "accountOwnerId": "673cf901...",
      "patientProfileId": "673cf902...",
      "recordType": "prescription",
      "recordDate": "2026-11-20T00:00:00.000Z",
      "fileUrl": "/uploads/prescription-123.pdf"
    }
  }
  ```

### 4.2 Get Medical Records Timeline (`Proposed`)
- **Method**: `GET`
- **Endpoint**: `/api/records?patientProfileId=<id>&type=all&sort=desc`
- **Headers**: `Authorization: Bearer <token>`
- **Requirements**: `patientProfileId` query parameter is required and verified against JWT `accountOwnerId` + `isActive: true`. Returns records filtered strictly by `{ accountOwnerId, patientProfileId }`.
- **Response** (`200 OK`):
  ```json
  {
    "success": true,
    "data": [
      {
        "_id": "673d0a...",
        "accountOwnerId": "673cf901...",
        "patientProfileId": "673cf902...",
        "recordType": "prescription",
        "recordDate": "2026-11-20T00:00:00.000Z",
        "title": "Cardiology Visit",
        "medicines": ["Aspirin", "Atorvastatin"],
        "fileUrl": "/uploads/sample.pdf"
      }
    ]
  }
  ```

### 4.3 Update / Delete Medical Record (`Proposed`)
- **Methods & Endpoints**: `PUT /api/records/:id`, `DELETE /api/records/:id`
- **Headers**: `Authorization: Bearer <token>`
- **Requirements**: Must verify the record exists under `accountOwnerId === req.user._id`, validate its `patientProfileId` ownership (and reject/check if optional `patientProfileId` in body mismatches the record's patient), and prevent cross-owner or cross-patient modification.
- **Response** (`200 OK`):
  ```json
  {
    "success": true,
    "message": "Record deleted successfully"
  }
  ```

---

## 5. Module 3: Drug-Drug Interaction Detection (Member 3 — Proposed)
- Status: **Not yet implemented** (Target Branch: `member-3-interactions`)
- **Data Separation**:
  - **Shared Reference Catalog** (no `patientProfileId` required): Medicine autocomplete/catalog (`GET /api/medicines?search=...`) and static pairwise drug-interaction rule lookups read shared clinical reference collections and must never store or mutate patient identifiers.
  - **Patient-Specific Interaction Checks & Alerts**: Checking a patient's active regimen or saving interaction alerts must be scoped to a validated active `{ accountOwnerId, patientProfileId }`.

### 5.1 Check Interactions for Selected Patient (`Proposed`)
- **Method**: `POST`
- **Endpoint**: `/api/interactions/check`
- **Headers**: `Authorization: Bearer <token>` (Mandatory for patient-scoped evaluation)
- **Request Body**:
  ```json
  {
    "patientProfileId": "673cf902...",
    "medicines": ["Aspirin", "Warfarin", "Ibuprofen"]
  }
  ```
- **Requirements**: Validate `patientProfileId` against JWT `accountOwnerId` and `isActive: true`. Compare requested medicines against the shared `druginteractions` reference dataset and (when persisted) associate resulting alerts/logs with `{ accountOwnerId, patientProfileId }`, incorporating that patient's allergies/active prescriptions without mixing medications across family members.
- **Response** (`200 OK`):
  ```json
  {
    "success": true,
    "data": {
      "patientProfileId": "673cf902...",
      "hasInteractions": true,
      "totalAlerts": 1,
      "interactions": [
        {
          "drugA": "Aspirin",
          "drugB": "Warfarin",
          "severity": "High",
          "description": "Increased risk of severe bleeding when taken concurrently.",
          "recommendation": "Avoid combination or closely monitor INR levels."
        }
      ]
    }
  }
  ```

### 5.2 Get Patient Interaction Alert History (`Proposed`)
- **Method**: `GET`
- **Endpoint**: `/api/interactions/alerts?patientProfileId=<id>`
- **Headers**: `Authorization: Bearer <token>`
- **Requirements**: Strictly scoped to validated `{ accountOwnerId, patientProfileId }`.

---

## 6. Module 4: Disease Risk & Health Roadmap (Member 4 / ML Service — Implemented)
- Status: **Implemented** (`ml-service/`, `backend/models/RiskAssessment.js`, `backend/controllers/riskAssessmentController.js`, `backend/routes/riskAssessmentRoutes.js`, `frontend/src/pages/RiskAssessment.jsx`, `frontend/src/pages/HealthRoadmap.jsx`)

### 6.1 FastAPI ML Endpoint: Predict Disease Risk (`Implemented`)
- **Method**: `POST`
- **Service**: FastAPI (`http://localhost:8000/predict`)
- **Design Boundary**: Remains a stateless ML inference service (`scikit-learn` RandomForest classifier auto-trained on synthetic clinical data in `ml-service/train.py`, optionally enriched by Gemini API when `GEMINI_API_KEY` is configured in `ml-service/.env`) operating on sanitized clinical feature vectors provided by the Node.js gateway from the verified `PatientProfile`.
- **Request Body**:
  ```json
  {
    "age": 52,
    "gender": "male",
    "bmi": 28.4,
    "systolicBp": 138,
    "diastolicBp": 88,
    "fastingBloodSugar": 126,
    "cholesterol": 210,
    "smoking": false,
    "familyHistory": true
  }
  ```

### 6.2 Node.js Gateway: Run / Save Risk Assessment (`Implemented`)
- **Method**: `POST`
- **Endpoint**: `/api/risk-assessments`
- **Headers**: `Authorization: Bearer <token>`
- **Request Body**:
  ```json
  {
    "patientProfileId": "673cf902...",
    "inputMetrics": {
      "bmi": 28.4,
      "systolicBp": 138,
      "diastolicBp": 88,
      "fastingBloodSugar": 126,
      "cholesterol": 210,
      "smoking": false,
      "familyHistory": true
    }
  }
  ```
- **Requirements**: Validate `patientProfileId` (`accountOwnerId` + `isActive: true`), source authoritative patient `age`/`gender`/clinical context from `req.patientProfile`, call FastAPI `/predict` (with transparent clinical gateway fallback if `ml-service` is offline), and persist the assessment tagged with `{ accountOwnerId, patientProfileId }`.
- **Response** (`201 Created`): Returns `{ "success": true, "message": "Risk assessment saved successfully", "data": { "_id": "...", "accountOwnerId": "...", "patientProfileId": "...", "predictedDisease": "...", "riskScore": 72.5, "riskCategory": "High", "suggestedLabTests": [...], "roadmap": { ... }, "createdAt": "..." } }`.

### 6.3 Node.js Gateway: Get & Delete Risk Assessment History (`Implemented`)
- **Methods & Endpoints**:
  - `GET /api/risk-assessments?patientProfileId=<id>`
  - `DELETE /api/risk-assessments/:id?patientProfileId=<id>`
- **Headers**: `Authorization: Bearer <token>`
- **Requirements**: Return or delete assessments and roadmap milestones filtered strictly by `{ accountOwnerId, patientProfileId }`.

---

## 7. Clinical Reports & PDF Exports (`Proposed`)
- Status: **Not yet implemented**
- **Endpoint Pattern**:
  - `GET /api/reports/summary/pdf?patientProfileId=<id>` (or `POST /api/reports/export` with `{ "patientProfileId": "<id>" }`)
- **Requirements**:
  - Require `Authorization: Bearer <token>` and validated active `patientProfileId` (`?patientProfileId=<id>` on `GET`, body on `POST`).
  - Populate report header demographics (name, relationship, age/DOB, gender, blood group, allergies, chronic conditions) exclusively from `req.patientProfile`, **not** from `req.user`.
  - Aggregate medical records, drug interaction alerts, and disease risk assessments strictly by `{ accountOwnerId, patientProfileId }`.
  - Never allow exporting another owner's or archived profile's data (`404 Patient profile not found`), unless a future audit endpoint explicitly opts into read-only archived export.
