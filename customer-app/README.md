# Doneeo customer application

Doneeo understands a customer's real-world problem, architects a solution, identifies the resources and plan, and carries the work toward verified completion. Examples help explain requests; they do not limit what a customer can ask.

This local preview adds the customer journey around the canonical planner in the repository root. The existing landing-page visuals are preserved. After login, the conversation is the main page, followed by the original planning options, resource approvals, demo confirmation and progress screens.

## Runtime boundaries

```text
Browser :5173 -> React/Vite /api proxy -> Spring Boot :8080
                                             |
                                             v
                                  Canonical planner :5174
                                  TypeScript / Worker / D1
```

Spring Boot owns customer accounts, sessions, CSRF protection, saved discussion, account-scoped planner access and exact-operation retries. The original engine continues to own WorkCases, JobOrders, requirement contracts, rules, planning and version checks. It has not been translated into Java or replaced with a scripted chat.

## Prerequisites

- Node.js 22.13+ with npm (the same requirement as the root project).
- Java 21 JDK. Set `JAVA_HOME` or put Java on `PATH`.
- Maven 3.9+ on `PATH`, or set `DONEEO_MAVEN_HOME` to its installation directory.
- A POSIX shell for the original planner's build/test scripts; Git Bash works on Windows.

Use a short checkout path on Windows if dependency extraction hits path-length limits.

## Windows quick start

From this directory, double-click `START_DONEEO_WINDOWS.bat`, or run:

```powershell
.\START_DONEEO_WINDOWS.bat
```

Open **http://localhost:5173/**. The launcher installs missing npm dependencies, applies pending local planner migrations without resetting data, then starts the planner, Java API and React app. It reuses healthy services already on their expected ports. Startup logs go into `.local-run/`.

If the launcher reports an old service on port 8080, stop that old instance and start again. First-time dependency downloads can take longer than the health-check window; inspect the logs before retrying.

## Start services separately

Install the two locked npm dependency sets once, from the repository root:

```sh
npm ci
npm --prefix customer-app/frontend ci
```

On Windows, `START_PLANNER_WINDOWS.bat`, `START_JAVA_WINDOWS.bat` and `START_REACT_WINDOWS.bat` start each service separately.

On macOS/Linux, use three terminals:

```sh
# Terminal 1, repository root: prepare the local D1 schema and start the engine
npm run db:local -- --keep
npm run dev -- --host 127.0.0.1 --port 5174 --strictPort
```

```sh
# Terminal 2, repository root
mkdir -p customer-app/.local-run
cd customer-app/backend
mvn spring-boot:run
```

```sh
# Terminal 3, repository root
npm --prefix customer-app/frontend run dev -- --host localhost --port 5173 --strictPort
```

Keep all three services local for this preview. The frontend development proxy sends `/api` to Java, which calls the planner using HTTP/1.1. The supplemental **Account > Preview tools** links open the original planner on localhost:5174; these development surfaces are not customer-facing hosted routes.

## Optional configuration and private state

Copy the repository's `.env.example` to `.env.local` at the **repository root**. Fill only the optional model or Maps keys you want to use. Never put keys in frontend `VITE_*` variables. Empty keys allow deterministic local planning; live routing and model providers need their own valid credentials, quota and permissions.

`DONEEO_PLANNER_DIR` can override the engine directory for the Windows launcher and CSS builder. By default they find the repository root. Standalone source bundles with a nested `planner-engine/` also remain supported.

The Java launcher creates `customer-app/.local-run/customers.sqlite` by default. Set `DONEEO_DATA_DIR` to an existing private data directory to resume accounts from an earlier local setup. When running Maven manually, create the data directory first. `DONEEO_PLANNER_URL` can override Java's default `http://127.0.0.1:5174` through Spring's environment binding.

Planner state lives separately in the root `.wrangler/state/`. Preserve **both** the customer SQLite database and the planner D1 state when moving existing local work. Do not overwrite either with a fresh checkout. No database, session, password hash, private environment file or runtime log is included in this source update.

## Customer journey

1. Write any need on the landing page, then create an account or log in. The pending request survives login.
2. Doneeo opens a full-page conversation, uses the actual engine result and asks the next missing question. Typed replies and quick answers update the same versioned work.
3. Discussion turns and the latest analysis are saved to the account. Refresh or log in again to resume. **New request** starts a fresh screen without deleting previously saved server-side work.
4. Once the canonical requirements allow it, continue to planning options. Compare plans, review resources and estimates, approve what is required, then enter the demo confirmation/progress flow.
5. Reopen the workspace to view the saved order, including the selected team, scope, estimate, and equipment. Staff-confirmed equipment pickups and returns appear in **Equipment updates**. Exact handoff instructions are available to the assigned collector.

The compact header retains all three steps. Account actions and preview tools are in the account menu. Technical explanations, complete plan records and optional controls are expandable. Resource approvals, totals and readiness checks remain available with the same action handlers.

## What is implemented

- BCrypt password hashing, normalized email identities, rotated login sessions, HttpOnly/SameSite cookies and CSRF-protected writes.
- Owner-scoped conversations, saved planner responses and work-order references.
- Stable retry identifiers, stale-question checks and version-aware answer forwarding; retries do not duplicate discussion turns.
- The existing GitHub planner UI mounted as the main authenticated workspace, with isolated original styling and working utility borders/focus outlines.
- Provider outage continuity: follow-ups keep the last saved architecture and confirmed answers. Initial outages use the existing deterministic draft. The service status explains the active mode.
- An upstream Maps authentication error is reported as a gateway error rather than logging the customer out.

## Preview limitations

The planner tries the local classifier, confirmed-plan memory and rules first. Configure the planner's server-side `OPENAI_API_KEY` to enable GPT‑6 Luna for unresolved scope. Doneeo answers routine follow-ups locally while required questions remain and makes at most one model attempt per distinct scope. If a call fails, Doneeo keeps the local draft. Set `DONEEO_PLAN_AI=off` to use local planning only.

When an AI draft contributes a better plan or a focused question, the confirmed learning case records that provenance. Review is still required before a case can supply training examples.

This is a local prototype, not a production launch. Email verification, password reset, social login, public hosting and production deployment controls are not configured. Provider identities, ratings, availability, pricing, payment authorization and execution milestones are simulated prototype data. No real charge, message, rental purchase or provider dispatch occurs. Saved planner/work-order data is durable locally; browser tracking simulation state is not durable across refresh.

The optional AI and route services may fail because of unavailable quota, provider demand or invalid credentials. A fallback preserves continuity; it does not prove that the model-generated plan is complete. The wider architecture's partially implemented layers and open identity reconciliation remain documented in the root LOGBOOK; this customer app does not close those gaps.

## Worker workspace

Open `/executors/profile` to create or upgrade a Helper or Pro profile. The workspace stores drafts, equipment, weekly availability, blocked dates, job offers and job history against the signed-in account. Accepting an offer reserves its entire work window, including rental pickup, travel and return. Existing worker profiles are carried into the expanded setup.

The private profile shows completed jobs and agreed earnings from completed work, both all time and for the current Monday-to-Sunday week in the worker's time zone. Sample completions and amounts appear separately. Live customer reviews and payment settlement need a worker-linked record before they can appear in these totals.

The Railway test entrypoint enables `DONEEO_EXECUTOR_DEMO`. To try the same sample flow locally, set `DONEEO_EXECUTOR_DEMO=true` before starting the Java API, use sample documents and choose **Receive a sample offer** in Jobs. The sample tests the workflow without dispatching customer requests, purchasing rentals or making payments.

Real document review uses an AES-256 key supplied through `DONEEO_EXECUTOR_DOCUMENT_KEY` as 32 Base64-encoded bytes. `DONEEO_EXECUTOR_REVIEWERS` takes a comma-separated list of trusted Doneeo account IDs. The test environment can generate its own private key in the data directory for test files. Keep document keys and uploads out of Git.

## Admin access

The admin workspace shows saved provider profiles, credential review and matching controls, customer work orders and staff notes, inventory, and the activity log. New work orders preserve the route, access instructions, requested schedule, work timeline, proposed team, and estimate from checkout. Historical orders show fields where the earlier records contain them.

In **Helpers & pros**, a profile shows its service area, travel radius, exact matching address, vehicle type, cargo capacity, and driver verification. Workers can update the area and address from **Profile & verification**. Compare providers by selecting profiles from the directory and entering a job address. With Maps configured, Doneeo compares road distance against each travel radius. Add a time window to check calendar availability. Profile addresses are restricted to the worker and authorized staff. The road lookup uses the street address and omits the unit number.

From the same admin profile, **Equipment and rentals** lets staff update stock quantity, condition, and whether a listing accepts new rentals. Open the provider's filtered inventory or start a dated dispatch search for an item. Save a new item as a paused rental draft with its own pickup address.

### Equipment rentals

**Admin → Equipment** brings together the rental inventory, pickup locations, rental dispatch, and earlier stock records. Create a pickup location for a Doneeo storage site or a local rental partner branch, then add listings with a category, quantity, condition, rate, deposit, and availability. Staff can adjust stock and pause listings from individual owners.

Any signed-in Doneeo member can publish or pause their own tools through **List your equipment** at `/equipment/list`. Helpers and pros can reach the same listings from **Profile & verification → Equipment & transport**. Start a listing from a tool in **Tools I bring** to prefill its name, or manage an existing listing for that tool. Each listing has its own rental terms and pickup address.

**Pickups & returns** shows assigned collections, due times, equipment condition, and the pickup source. The owner and staff can see private pickup details. An assigned collector gets the address and handoff instructions after the reservation is confirmed.

Use **Find rental** on a saved work order or open **Rental dispatch**. Availability covers the pickup-to-return window and accounts for existing holds, bookings, and blocked periods. Enter the collector's starting address to compare driving distance across up to 50 available listings. Provide the first job stop to compare the estimated pickup detour instead. Road estimates use the existing configured Maps service. Without road estimates, staff can still review available listings and coordinate the pickup manually.

Holds expire after 15 minutes or at the planned pickup time, whichever comes first. Staff confirm branch hours and stock with the supplier, assign a collector, and record condition at pickup and return. A return flagged for inspection pauses new reservations until staff update its condition. Supplier confirmations are recorded in Doneeo. Live supplier inventory, charges and payouts require separate integrations.

The admin workspace is at `/admin`. Use a dedicated operator email and password for this workspace. The server enables operator sign-in after you provide both `DONEEO_ADMIN_EMAIL` and `DONEEO_ADMIN_PASSWORD_HASH`.

From `customer-app/backend`, build the Java application and create a BCrypt hash in an interactive terminal. The prompt masks password entry and prints the hash.

```powershell
mvn package -DskipTests
java -jar target/doneeo-api-0.2.0-SNAPSHOT.jar --hash-admin-password
```

Set these variables in the shell that starts the Java API. Use single quotes around the BCrypt hash in PowerShell so its dollar signs stay literal.

```powershell
$env:DONEEO_ADMIN_EMAIL = 'your-operator-email@example.com'
$env:DONEEO_ADMIN_PASSWORD_HASH = '<the BCrypt hash from the prompt>'
```

Restart an existing Java API to load new settings, then open [the local admin workspace](http://localhost:5173/admin). Sign in with the operator email and original password. Keep the hash in server configuration and use a separate browser profile when testing customer and admin sessions side by side.

### Learning

Open [Admin → Learning](http://localhost:5173/admin#learning) to review confirmed plans, import older plans, and approve anonymized examples. Completion from demo checkpoints is marked separately. The Learning tab shows the active model version and exports approved examples as JSONL.

Start the planner and Java with the Windows launchers so both use the private connection created in `customer-app/.local-run/`. Restart any services that were running before the Learning tab was added. For manual launches, set the same private `DONEEO_PLANNER_INTERNAL_TOKEN` on both backend processes.

From the repository root, compare a downloaded export against the current model with the [local learning workflow](scripts/simulation/README.md#revue-des-cas-dapprentissage).

## Checks

From the repository root:

```sh
npx tsc --noEmit -p tsconfig.check.json
npm test
npm --prefix customer-app/frontend run build
```

From `customer-app/backend`:

```sh
mvn test
```

The Java integration tests use an isolated HTTP planner fixture and an in-memory H2 database. They check login/CSRF, password hashing, account isolation, migration, native payloads, saved discussion, answer forwarding, retries, readiness and upstream authentication failures. They do not call paid model providers or modify local customer databases. GitHub CI runs the original engine checks and separate customer frontend/backend jobs.

See [the progress and handoff record](../docs/customer-app-progress.md) for source provenance, code entry points and remaining work.
