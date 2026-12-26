# Traccia

Traccia is the local operational mobile app for point-of-sale traceability execution.

The target operating model is now split across two applications:
- `Traccia`: local execution on site
- `CookOps`: central governance, validation and traceability consolidation

CookOps is also the identity authority. Traccia does not register independent
organizations: the mobile app signs in through CookOps and the Traccia backend
resolves the organization from that session.

## Current product role

Traccia remains responsible for:
- continuous camera capture on site
- local temperature execution
- local label execution
- local cleaning execution
- local operational events linked to label flows

CookOps is responsible for:
- Drive photo import
- OCR extraction and validation
- manual upload of delivery notes and invoices
- central lot creation and reconciliation
- HACCP planning and structure governance
- label profile governance

## Scope kept in Traccia

### Camera
- continuous camera flow only
- no immediate single-photo OCR workflow as target product flow

### Temperature
- execution of local measurements by sector and cold point
- local visibility of measurements
- central visibility through CookOps reports

### Labels
- execution based on label profiles prepared in CookOps
- source lot insertion or confirmation on site
- local printing and operational event registration

### Cleaning
- execution and completion of local cleaning tasks

## Scope being deprecated in Traccia

- standalone `Lifecycle` section
- immediate OCR extraction from single-photo camera flows
- local validation of extracted traceability data
- local creation of central traceability records outside CookOps governance

Lifecycle logic that still belongs to local execution is expected to move inside the `Labels` workflow.

## Repository structure

- `backend/`: Django + DRF backend
- `mobile/`: Expo React Native mobile application
- `doc/progetto/17_target_operating_model.md`: target mobile scope and Traccia/CookOps boundary
- `doc/progetto/18_documentation_inventory.md`: documentation cleanup plan
- `doc/progetto/15_capture_worker_backup_workflow.md`: capture and backup workflow, to be rewritten around the continuous camera model
- `doc/progetto/16_label_printer_implementation.md`: label printer implementation notes

## Local backend setup

```powershell
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver
```

The backend reads environment variables from `backend/.env` when present.

Inventory features also require CookOps connectivity from the Traccia backend:

```dotenv
COOKOPS_API_BASE_URL=https://<your-cookops-backend>
COOKOPS_API_KEY=<shared-api-key-if-required>
COOKOPS_TIMEOUT_SECONDS=12
COOKOPS_AUTH_BASE_URL=https://api.chefside.fr/api/v1
COOKOPS_AUTH_TIMEOUT_SECONDS=8
COOKOPS_AUTH_CACHE_SECONDS=60
COOKOPS_LEGACY_ORGANIZATION_ID=<CookOps ChefSide organization UUID>
```

Without `COOKOPS_API_BASE_URL`, the mobile inventory screens cannot load sectors, products, or sessions.

## Local mobile setup

```powershell
cd mobile
npm install
npm run start
```

Recommended mobile env:

```dotenv
EXPO_PUBLIC_API_BASE=https://<your-traccia-backend>.up.railway.app
EXPO_PUBLIC_COOKOPS_API_BASE=https://api.chefside.fr/api/v1
```

For local backend testing:

```dotenv
EXPO_PUBLIC_API_BASE=http://<YOUR-PC-IP>:8000
```

### Mobile interface conventions

- Colours and shared styles live in `mobile/src/styles.ts` (`COLORS`, `appStyles`); no colour values in the screens.
- Full colour is for states only: green done, yellow to do, red late, expired or out of limits. Navy is the frame and the main action.
- Text is 14 px or more (navigation labels excepted), touch targets 48 px or more.
- Every screen starts with `ScreenHeader` (title, reload); icons come from `components/Icon.tsx`, not emoji.
- `setError` / `setNotice` show the message above the navigation; `setAction` puts the main action of the screen there.
- A failed load never reads as "nothing to do".

## Main backend capabilities currently exposed

- authentication and site membership
- CookOps federated authentication and organization isolation
- HACCP adapter endpoints used by CookOps
- local temperature execution endpoints
- label profile and print endpoints
- OCR result queue and validation endpoints
- lifecycle and lot-related backend capabilities still present during transition

The former local Django token login remains available temporarily for rollback
and administrative recovery. The mobile client uses CookOps sessions. Internal
CookOps calls must send both `X-API-Key` and `X-Organization-ID`.

## Shared kitchen phone

- A manager signed in on the phone (own CookOps account, or the historic access) opens Settings and chooses
  "Utiliser comme téléphone de cuisine". CookOps pairs the phone (`POST /api/v1/kitchen/devices/`) and the
  manager's session is replaced by the phone's own token, which can only read.
- Every change goes through `request()` in `mobile/src/api.ts`: on the kitchen phone it asks who is signing
  (`src/components/KitchenPersonGate.tsx`: name, then 4-digit PIN checked by CookOps) and sends the change
  with that person's 15-minute session, so `completed_by` is the real person. The person stays selected for
  3 minutes after their last change (`src/kitchen.ts`); tapping the name in the top bar switches person.
- PINs are created on the CookOps Équipe page; phones are removed there too.
## Non-conformities

`NonConformity` (`core/non_conformities.py`): one list for every source (temperature, cleaning, control,
reception, manual). A confirmed temperature outside its limits opens one at once, with the action typed on
the phone as immediate action. Managers (ADMIN, MANAGER, CHEF) close it with the corrective action (cause
optional), then verify it; it can be reopened. Nothing is deleted; every step goes to the audit log.
API: `GET/POST /api/v1/haccp/non-conformities/?site=…&status=todo|open|closed|verified|all`,
`PATCH /api/v1/haccp/non-conformities/<id>/` with `action` = close | verify | reopen. From CookOps (integration
key) `actor_name` names the person, whose role CookOps has checked.

## Regular checks (frying oil)

`ControlPoint` (kind `oil` = a fryer) and records stored as `HaccpSchedule` rows of type `control`, already
done when recorded, with `result` and `outcome` judged by the server (`core/controls.py`). Oil: one check a
day per fryer; tester light green / orange / red plus nothing / filtered / changed. Green or oil changed =
ok, orange = warning, red not changed = non-conformity (opened at once). No synced calendar: the phone shows
"À contrôler aujourd'hui" until today's check exists. Managers add, rename or hide fryers.
API: `GET/POST /api/v1/haccp/control-points/`, `PATCH /api/v1/haccp/control-points/<id>/`,
`GET/POST /api/v1/haccp/controls/?site=…&kind=oil&from=…&to=…`.

## Documentation priority

Read in this order:
1. `doc/progetto/17_target_operating_model.md`
2. `doc/progetto/18_documentation_inventory.md`
3. `doc/progetto/03_architecture.md`
4. `doc/progetto/15_capture_worker_backup_workflow.md`
5. `doc/progetto/16_label_printer_implementation.md`

## Branching note

A preservation branch exists for the pre-cleanup state:
- `archive/pre-cookops-centralization`

## Reviewing the mobile screens in a browser

`react-native-web`, `react-dom` and `@expo/metro-runtime` are dev dependencies, used only to
review the screens in a browser (`npm run web`, or `npm run export:web` for a static build in
`mobile/dist-web`). The app used in the kitchen is the native one (Expo Go or a build): camera
and file features are native-only.
