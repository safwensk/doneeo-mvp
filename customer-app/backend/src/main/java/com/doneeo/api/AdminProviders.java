package com.doneeo.api;

import java.time.Instant;
import java.util.List;
import java.util.Locale;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/admin/providers")
public class AdminProviders {
    public record Summary(String accountId, String name, String email, String role, String serviceArea,
                          boolean submitted, boolean suspended, boolean matchingReady, String verificationStatus,
                          int pendingDocuments, int activeJobs, int completedJobs, Integer travelRadiusKm, String vehicleType) {}
    public record Page(List<Summary> items, long total, int page, int limit) {}
    public record Job(String id, String title, long start, long end, String status, boolean equipmentHold, boolean demo) {}
    public record Detail(Summary summary, ExecutorProfiles.Profile profile, List<ExecutorAssets.Document> documents,
                         List<Job> jobs, String matchingNote) {}
    public record MatchingChange(Boolean suspended, String reason) {}
    private record Provider(Summary summary, ExecutorProfiles.Profile profile, String matchingNote) {}
    record ProximityProfile(Summary summary, ExecutorProfiles.Profile profile) {}

    private static final String DIRECTORY = """
            SELECT a.id, a.display_name, a.email, COALESCE(p.profile_json,d.profile_json) AS profile_json,
                   CASE WHEN p.account_id IS NULL THEN 0 ELSE 1 END AS submitted,
                   COALESCE(c.suspended,0) AS suspended, COALESCE(c.note,'') AS matching_note,
                   i.status AS identity_status, t.status AS trade_status, l.status AS driver_status,
                   (SELECT COUNT(*) FROM executor_assets doc WHERE doc.account_id=a.id AND doc.status='IN_REVIEW'
                       AND doc.encrypted_content IS NOT NULL) AS pending_documents,
                   (SELECT COUNT(*) FROM executor_jobs j WHERE j.account_id=a.id
                       AND (j.status IN ('UPCOMING','IN_PROGRESS','REVIEW') OR (j.status='OFFERED' AND j.end_at>?))) AS active_jobs,
                   (SELECT COUNT(*) FROM executor_jobs j WHERE j.account_id=a.id AND j.status='COMPLETED') AS completed_jobs
            FROM customer_accounts a
            LEFT JOIN executor_profiles p ON p.account_id=a.id
            LEFT JOIN executor_profile_drafts d ON d.account_id=a.id
            LEFT JOIN admin_provider_controls c ON c.account_id=a.id
            LEFT JOIN executor_assets i ON i.account_id=a.id AND i.kind='identity'
            LEFT JOIN executor_assets t ON t.account_id=a.id AND t.kind='trade'
            LEFT JOIN executor_assets l ON l.account_id=a.id AND l.kind='driver'
            WHERE (p.account_id IS NOT NULL OR d.account_id IS NOT NULL) AND (?='' OR a.id=?)
            ORDER BY LOWER(a.display_name), a.id
            """;

    private final JdbcTemplate database;
    private final ObjectMapper json;
    private final ExecutorAssets assets;
    private final ExecutorNotifications notifications;
    private final AdminAudit audit;

    AdminProviders(JdbcTemplate database, ObjectMapper json, ExecutorAssets assets,
                   ExecutorNotifications notifications, AdminAudit audit) {
        this.database = database;
        this.json = json;
        this.assets = assets;
        this.notifications = notifications;
        this.audit = audit;
    }

    @GetMapping
    public Page list(@RequestParam(defaultValue = "") String q, @RequestParam(defaultValue = "") String role,
                     @RequestParam(defaultValue = "") String status, @RequestParam(defaultValue = "1") int page,
                     @RequestParam(defaultValue = "25") int limit) {
        String query = ExecutorProfiles.text(q, "search", 140, false).toLowerCase(Locale.ROOT);
        int currentPage = Math.max(1, page);
        int pageSize = Math.clamp(limit, 1, 100);
        var results = providers("").stream()
                .filter(provider -> role.isBlank() || provider.summary().role().equals(role))
                .filter(provider -> matchesStatus(provider.summary(), status))
                .filter(provider -> matchesQuery(provider, query))
                .map(Provider::summary).toList();
        return new Page(results.stream().skip((long) (currentPage - 1) * pageSize).limit(pageSize).toList(),
                results.size(), currentPage, pageSize);
    }

    @GetMapping("/{accountId}")
    public Detail detail(@PathVariable String accountId) {
        var provider = requireProvider(accountId);
        List<Job> jobs = database.query("""
                SELECT id,start_at,end_at,status,equipment_hold,plan_json FROM executor_jobs
                WHERE account_id=? ORDER BY start_at DESC,id LIMIT 30
                """, (row, index) -> {
            var plan = json.readTree(row.getString("plan_json"));
            return new Job(row.getString("id"), plan.path("title").asText("Work order"), row.getLong("start_at"),
                    row.getLong("end_at"), row.getString("status"), row.getBoolean("equipment_hold"),
                    plan.path("demo").asBoolean(false));
        }, accountId);
        return new Detail(provider.summary(), provider.profile(), assets.documents(accountId), jobs, provider.matchingNote());
    }

    @PostMapping("/{accountId}/matching")
    @Transactional
    public Detail changeMatching(@PathVariable String accountId, @RequestBody MatchingChange input) {
        if (input.suspended() == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose pause or resume.");
        boolean suspend = input.suspended();
        String reason = ExecutorProfiles.text(input.reason(), "the matching note", 230, suspend);
        assets.lockAccount(accountId);
        var provider = requireProvider(accountId);
        if (provider.summary().suspended() == suspend) return detail(accountId);

        long now = Instant.now().toEpochMilli();
        if (database.update("UPDATE admin_provider_controls SET suspended=?,note=?,updated_at=? WHERE account_id=?",
                suspend ? 1 : 0, reason, now, accountId) == 0) {
            database.update("INSERT INTO admin_provider_controls(account_id,suspended,note,updated_at) VALUES (?,?,?,?)",
                    accountId, suspend ? 1 : 0, reason, now);
        }
        String title = suspend ? "New offers paused" : "Matching resumed";
        String message = suspend ? "Doneeo paused new offers for your profile. " + reason
                : "Doneeo resumed matching. Your availability and required verification still apply.";
        notifications.send(accountId, null, title, message);
        audit.record(suspend ? "Matching paused" : "Matching resumed", "provider", provider.summary().name(),
                suspend ? "Paused creation and acceptance of new offers." : "Restored the normal eligibility checks for new offers.");
        return detail(accountId);
    }

    @GetMapping("/{accountId}/documents/{kind}")
    public ResponseEntity<byte[]> document(@PathVariable String accountId, @PathVariable String kind) {
        var provider = requireProvider(accountId);
        var response = assets.credentialFile(accountId, kind);
        audit.record("Credential opened", "provider", provider.summary().name(), documentLabel(kind));
        return response;
    }

    @PostMapping("/{accountId}/documents/{kind}")
    @Transactional
    public Detail review(@PathVariable String accountId, @PathVariable String kind,
                         @RequestBody ExecutorAssets.Review decision) {
        var provider = requireProvider(accountId);
        assets.reviewCredential(accountId, kind, decision);
        audit.record("Credential reviewed", "provider", provider.summary().name(), documentLabel(kind)
                + ("VERIFIED".equals(decision.status()) ? " verified." : " needs an update."));
        return detail(accountId);
    }

    private Provider requireProvider(String accountId) {
        return providers(accountId).stream().findFirst().orElseThrow(() ->
                new ResponseStatusException(HttpStatus.NOT_FOUND, "Provider profile not found."));
    }

    ProximityProfile proximityProfile(String accountId) {
        var provider = requireProvider(accountId);
        return new ProximityProfile(provider.summary(), provider.profile());
    }

    private List<Provider> providers(String accountId) {
        return database.query(DIRECTORY, (row, index) -> {
            var profile = json.readValue(row.getString("profile_json"), ExecutorProfiles.Profile.class);
            boolean submitted = row.getBoolean("submitted");
            boolean suspended = row.getBoolean("suspended");
            String identityStatus = row.getString("identity_status");
            String tradeStatus = row.getString("trade_status");
            String driverStatus = row.getString("driver_status");
            String verification = submitted ? ProviderMatching.verificationStatus(profile, kind -> switch (kind) {
                case "identity" -> identityStatus;
                case "trade" -> tradeStatus;
                case "driver" -> driverStatus;
                default -> null;
            }) : "draft";
            var setup = profile.setup();
            String city = setup == null || setup.address() == null ? "" : setup.address().city();
            String area = profile.serviceArea() == null || profile.serviceArea().isBlank() ? city : profile.serviceArea();
            var summary = new Summary(row.getString("id"), row.getString("display_name"), row.getString("email"),
                    profile.role() == null ? "" : profile.role(), area, submitted, suspended,
                    ProviderMatching.ready(profile, suspended, verification), verification,
                    row.getInt("pending_documents"), row.getInt("active_jobs"), row.getInt("completed_jobs"),
                    setup == null || setup.radiusKm() <= 0 ? null : setup.radiusKm(),
                    setup == null || setup.vehicle() == null ? "" : setup.vehicle().type());
            return new Provider(summary, profile, row.getString("matching_note"));
        }, Instant.now().toEpochMilli(), accountId, accountId);
    }

    private static boolean matchesQuery(Provider provider, String query) {
        if (query.isBlank()) return true;
        var summary = provider.summary();
        var profile = provider.profile();
        String trade = profile.qualifications() == null ? "" : profile.qualifications().trade();
        return java.util.stream.Stream.of(summary.name(), summary.email(), summary.serviceArea(), profile.skills(), trade)
                .anyMatch(value -> value != null && value.toLowerCase(Locale.ROOT).contains(query));
    }

    private static boolean matchesStatus(Summary summary, String status) {
        return switch (status) {
            case "", "all" -> true;
            case "ready" -> summary.matchingReady();
            case "suspended" -> summary.suspended();
            default -> status.equals(summary.verificationStatus());
        };
    }

    private static String documentLabel(String kind) {
        return switch (kind) {
            case "identity" -> "Identity document";
            case "trade" -> "Trade licence";
            case "driver" -> "Driver’s licence";
            default -> "Credential";
        };
    }
}
