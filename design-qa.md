# Doneeo customer help section

final result: passed

The approved full homepage mockup inserts the new section immediately after the service examples and before the plan overview. Compared the approved section and the local rendered layout. The hierarchy, left example cards, mint provider panel, copy and single request button match the design. The browser layout uses live headings and lists, local DM Sans and a narrower type scale for the existing homepage container. Photographs follow the approved subjects and framing with regenerated and existing Doneeo assets. The six optimized WebP files total about 206 KB and load lazily.

At phone sizes the panels stack and the three example cards become thumbnail rows for readable text and a shorter scroll. Verified 320, 390, 820, 1024 and 1280 pixel widths without page or section overflow. Six images loaded on each checked layout. The section sits between the correct neighbors at all widths. Direct links scroll into view on a fresh desktop and phone load. Added a window-load check for late layout shifts. Keyboard activation opens the existing customer sign-in form. The frontend-only local server displays the existing unavailable-API notice, since the Java API is not running locally.

Evidence: `../../outputs/customer-help-local-desktop.jpg`, `../../outputs/customer-help-local-mobile.jpg`, and `../../outputs/customer-help-local-checks.json`. Frontend production build and diff check passed. No unresolved P0–P2 findings.

# Work with Doneeo revision

final result: passed

Compared the approved mockup with the running page at a 925 px viewport. Tightened the navigation, example request, cards and section spacing after the initial capture. The revised layout keeps the same section order, DM Sans typography, navy and teal palette, two equal role cards, and mint work-order section. The buttons use a darker teal for contrast. The supplied Doneeo Helper and Doneeo Pro team photos are served as 1200 px WebP files totaling 167 KiB. Longer workflow copy and the registration status line add height compared with the mockup.

Checked 320, 390, 820, 925, 1024 and 1280 px in the browser without horizontal overflow. Role cards stack on phones and both photos load. The example request opens, and the profile button inside it replaces the example with the profile walkthrough. Keyboard activation and Escape work, with no browser errors or warnings. The walkthrough explains account-first role selection and collects no details while worker registration is pending.

Evidence: `../../outputs/work-with-doneeo-design-comparison.jpg`, `../../outputs/work-with-doneeo-updated-desktop.jpg` and `../../outputs/work-with-doneeo-updated-mobile.jpg`. No unresolved P0–P2 findings.

# Doneeo Helper and Pro registration

final result: passed

Compared the mockup with the real sign-in and role-choice screens. The registration uses the existing Doneeo logo, DM Sans, navy headings, teal actions and outlined role cards. The full-width buttons and centred account switch follow the mockup. The live pages use a shared header and compact test notice. The mockup role icons remain recognizable and the form labels, focus, disabled and validation states are visible.

Checked the local workflow on Windows with the running SQLite-backed API. Created synthetic Helper and Pro accounts, saved both profiles, rejected reversed hours, restored the Helper after reload, signed out and in to the Pro, and confirmed its trade and saved weekday. Checked widths 320, 390, 768 and 1000 without horizontal overflow. No registration browser warnings or errors. Spring tests passed for authentication, CSRF, account isolation, invalid hours, required Pro qualifications and save/reload. Live assignments and payments are outside this profile flow.

Evidence: `../../outputs/doneeo-worker-design-comparison.jpg`, `../../outputs/doneeo-worker-signin-desktop.jpg`, `../../outputs/doneeo-worker-role-mobile.jpg` and `../../outputs/doneeo-worker-pro-mobile.jpg`. No unresolved P0–P2 findings.

# Integrated worker workspace

final result: passed

Compared the offer review and accepted calendar screens with the approved Doneeo mockups. They retain the white and mint workspace, dark navy typography, labelled equipment sources, itemized amounts, full-window time summary, and clear accept and decline actions. Data shown reflects the test account’s actual availability, uploaded documents and kit. The sidebar becomes navigation along the bottom on phones.

Verified local Helper and Pro setup, saving and resuming a draft, conditional documents, in-app offer notification, equipment hold and update, acceptance, the calendar reservation, completion and decline. The offer fit a 390 px viewport without horizontal overflow. No browser warnings or errors in the walkthrough. Java tests passed for account ownership, encrypted attachment round-trip, required documents, conflict rejection, duplicate acceptance, completion and existing customer behavior.

Evidence: `../../outputs/executor-integrated-submitted.jpg`, `../../outputs/executor-integrated-offer.jpg`, `../../outputs/executor-integrated-offer-mobile.jpg`, `../../outputs/executor-integrated-calendar.jpg` and `../../outputs/executor-integrated-design-comparison.jpg`.

# Customer team comparison and proposed profiles

final result: passed

Reviewed the approved comparison and proposed-team references alongside the local browser captures. The comparison keeps aligned prices, team sizes, durations, and clickable names. The team view uses the plan’s actual ordered steps, with a handoff shown at the delivery approval. Both views use the existing Doneeo typography, mint selection, and a persistent order-review footer. The app retains its account header and uses the existing sample portraits and estimates. Individual customer reviews show an empty state until data is available.

The first capture exposed a headline width restriction and repeated large portraits inside the task sequence. Removed that restriction and switched the sequence to compact profile links. Verified the revised layout in the browser with a desktop viewport and a 390px phone viewport. The phone layout stacks all three options and has no horizontal overflow.

Opened each option and a named profile directly from the comparison. Confirmed that browsing an option leaves the selected team and total intact, choosing a team updates both, and viewing the confirmed plan preserves selection. Checked that equipment approvals take focus and order review opens after the required approvals. Verified task ownership and handoff timing with the dishwasher-first and boxes-first plans. The browser reported no errors in the tested flow.

Captures are in `../../outputs/doneeo-team-comparison-local.jpg` and `../../outputs/doneeo-team-profile-local.jpg`. Both TypeScript checks and the customer production build passed. No unresolved visual issues affected the tested flow.

# Proposed-team profile reference

final result: passed

Compared the attached reference with the rendered customer workspace at approximately 1487 × 1058. The profile opens with the relevant installer selected. The workflow groups the adjacent pickup and delivery steps under the same crew and preserves the ordered installation and box move. The desktop layout places the portrait, role, skills, and sample verification on the left, with similar jobs and expandable reviews on the right. The compact header keeps the existing account menu. The sidebar and order-review footer remain visible in the same arrangement as the reference.

The first capture was still using the previous stylesheet. Reloaded the built stylesheet, then shortened the installer summary and adjusted the portrait layout, footer typography, and profile metrics to suit the reference. The local screen uses the names and estimate from the current demo, with generated sample portraits and two sample reviews per profile. At a 390px phone viewport the stages and profile columns stack without horizontal overflow.

Verified the default profile, clicking another member, expanding and collapsing reviews, returning to comparison, choosing another team, rental approvals, and continuing to order review. The preview uses the selected team’s estimate in the footer and also shows an alternative’s estimate when viewing its details. Browser checks reported no errors. Desktop capture is in `../../outputs/doneeo-proposed-team-final-desktop.jpg` and phone capture is in `../../outputs/doneeo-proposed-team-final-mobile.jpg`.
