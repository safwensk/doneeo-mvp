package com.doneeo.api;

import java.util.List;
import java.util.function.Function;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
class ProviderMatching {
    private final JdbcTemplate database;

    ProviderMatching(JdbcTemplate database) { this.database = database; }

    boolean suspended(String accountId) {
        return database.query("SELECT suspended FROM admin_provider_controls WHERE account_id=?",
                (row, index) -> row.getBoolean(1), accountId).stream().findFirst().orElse(false);
    }

    void requireOffersAllowed(String accountId) {
        if (suspended(accountId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Doneeo has paused new offers for this profile.");
        }
    }

    static String verificationStatus(ExecutorProfiles.Profile profile, Function<String, String> status) {
        var required = new java.util.ArrayList<>(List.of("identity"));
        if ("professional".equals(profile.role())) required.add("trade");
        if (profile.setup() != null && Boolean.TRUE.equals(profile.setup().driverLicensed())) required.add("driver");
        var states = required.stream().map(status).toList();
        if (states.stream().anyMatch("NEEDS_UPDATE"::equals)) return "needs_update";
        return states.stream().allMatch("VERIFIED"::equals) ? "verified" : "pending";
    }

    static boolean ready(ExecutorProfiles.Profile profile, boolean suspended, String verification) {
        return !suspended && profile != null && profile.setup() != null && profile.availability() != null
                && !profile.availability().isEmpty() && "verified".equals(verification);
    }

    static String verificationStatus(ExecutorProfiles.Profile profile, List<ExecutorAssets.Document> documents) {
        if (profile == null) return "draft";
        return verificationStatus(profile, kind -> documents.stream().filter(doc -> kind.equals(doc.kind()))
                .map(ExecutorAssets.Document::status).findFirst().orElse(null));
    }
}
