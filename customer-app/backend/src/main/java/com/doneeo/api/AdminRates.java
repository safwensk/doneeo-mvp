package com.doneeo.api;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.math.BigDecimal;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/admin/rates")
class AdminRates {
    record Rate(String id, String kind, String category, String label, String region, String currency,
                String unit, int lowCents, int highCents, Integer minimumMinutes, String sourceName,
                String sourceUrl, String observedOn, String notes) {
        @JsonProperty public String version() {
            // Saved values already define a revision. Keep seeded and legacy rows on the same schema.
            String content = String.join("\0", id, kind, category, label, region, currency, unit,
                    String.valueOf(lowCents), String.valueOf(highCents), Objects.toString(minimumMinutes, ""),
                    Objects.toString(sourceName, ""), Objects.toString(sourceUrl, ""), observedOn, notes);
            return UUID.nameUUIDFromBytes(content.getBytes(StandardCharsets.UTF_8)).toString();
        }
    }

    record Edit(String version, UUID operationId, String kind, String category, String label, String region,
                String unit, BigDecimal lowCents, BigDecimal highCents, BigDecimal minimumMinutes,
                String sourceName, String sourceUrl, String observedOn, String notes) {}

    private static final String SELECT = """
            SELECT id, kind, category, label, region, currency, unit, low_cents, high_cents,
                   minimum_minutes, source_name, source_url, observed_on, notes
            FROM rate_catalog
            """;

    private final JdbcTemplate database;
    private final AdminAudit audit;

    AdminRates(JdbcTemplate database, AdminAudit audit) {
        this.database = database;
        this.audit = audit;
    }

    @GetMapping
    ResponseEntity<List<Rate>> catalog() {
        var rates = database.query(SELECT + " ORDER BY kind, category, label, source_name, unit, id",
                (row, index) -> read(row));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(rates);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public Rate create(@RequestBody Edit input) {
        if (!"labor_default".equals(input.kind()) && !"rental_benchmark".equals(input.kind())) {
            throw invalid("Choose a job-type rate or an equipment rate.");
        }
        String id = (input.operationId() == null ? UUID.randomUUID() : input.operationId()).toString();
        Rate rate = validated(id, input, null);
        int inserted;
        try {
            inserted = database.update("""
                    INSERT INTO rate_catalog (id,kind,category,label,region,currency,unit,low_cents,high_cents,
                                              minimum_minutes,source_name,source_url,observed_on,notes)
                    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM rate_catalog WHERE id=?)
                    """, rate.id(), rate.kind(), rate.category(), rate.label(), rate.region(), rate.currency(), rate.unit(),
                    rate.lowCents(), rate.highCents(), rate.minimumMinutes(), rate.sourceName(), rate.sourceUrl(),
                    rate.observedOn(), rate.notes(), rate.id());
        } catch (DuplicateKeyException duplicate) {
            inserted = 0;
        }
        if (inserted == 0) {
            Rate existing = find(id);
            if (existing.equals(rate)) return existing;
            throw conflict("This addition was already saved. Reopen the rate before making changes.");
        }
        record("Rate added", rate, priceText(rate));
        return rate;
    }

    @PostMapping("/{id}")
    @Transactional
    public Rate update(@PathVariable String id, @RequestBody Edit input) {
        // Read the current value only after acquiring the write lock, as in equipment inventory.
        if (database.update("UPDATE rate_catalog SET id=id WHERE id=?", id) == 0) throw notFound();
        Rate existing = find(id);
        Rate rate = validated(id, input, existing);
        if (rate.equals(existing)) return existing;
        if (!existing.version().equals(input.version())) {
            throw conflict("This rate changed since you opened it. Reload the current rate and try again.");
        }
        database.update("""
                UPDATE rate_catalog SET category=?, label=?, region=?, unit=?, low_cents=?, high_cents=?,
                                        minimum_minutes=?, source_name=?, source_url=?, observed_on=?, notes=?
                WHERE id=?
                """, rate.category(), rate.label(), rate.region(), rate.unit(), rate.lowCents(), rate.highCents(),
                rate.minimumMinutes(), rate.sourceName(), rate.sourceUrl(), rate.observedOn(), rate.notes(), id);
        record("Rate updated", rate, priceText(existing) + " → " + priceText(rate));
        return rate;
    }

    private Rate find(String id) {
        return database.query(SELECT + " WHERE id=?", (row, index) -> read(row), id)
                .stream().findFirst().orElseThrow(AdminRates::notFound);
    }

    private static Rate read(ResultSet row) throws SQLException {
        int minutes = row.getInt("minimum_minutes");
        Integer minimumMinutes = row.wasNull() ? null : minutes;
        return new Rate(row.getString("id"), row.getString("kind"), row.getString("category"), row.getString("label"),
                row.getString("region"), row.getString("currency"), row.getString("unit"), row.getInt("low_cents"),
                row.getInt("high_cents"), minimumMinutes, row.getString("source_name"), row.getString("source_url"),
                row.getString("observed_on"), row.getString("notes"));
    }

    private static Rate validated(String id, Edit input, Rate existing) {
        String kind = input.kind();
        if (existing != null && !existing.kind().equals(kind)) throw invalid("Keep the rate in its original section.");
        Set<String> units = switch (kind) {
            case "worker_wage" -> Set.of("hour");
            case "rental_benchmark" -> Set.of("hour", "day", "week", "weekend");
            default -> Set.of("hour", "visit");
        };
        String unit = field(input.unit(), "rate unit", 16, true);
        if (!units.contains(unit) && (existing == null || !existing.unit().equals(unit))) {
            throw invalid("Choose a rate unit available for this section.");
        }
        String rateError = "Enter a rate from C$0 to C$100,000 with no more than two decimal places.";
        int low = integer(input.lowCents(), 0, 10_000_000, rateError);
        int high = input.highCents() == null ? low : integer(input.highCents(), 0, 10_000_000, rateError);
        if (high < low) throw invalid("The maximum rate must be at least the starting rate.");
        Integer minimum = input.minimumMinutes() == null ? null
                : integer(input.minimumMinutes(), 1, 43_200, "Enter a minimum from 1 to 43,200 minutes.");
        String observedOn = field(input.observedOn(), "rate date", 10, true);
        try {
            if (!observedOn.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) throw invalid("Enter a valid rate date.");
            LocalDate.parse(observedOn);
        } catch (DateTimeParseException rejected) {
            throw invalid("Enter a valid rate date.");
        }
        String sourceUrl = field(input.sourceUrl(), "source link", 600, false);
        if (!sourceUrl.isEmpty()) {
            try {
                URI url = URI.create(sourceUrl);
                if (!"https".equalsIgnoreCase(url.getScheme()) || url.getHost() == null || url.getUserInfo() != null) {
                    throw invalid("Enter a valid HTTPS source link.");
                }
            } catch (IllegalArgumentException rejected) {
                throw invalid("Enter a valid HTTPS source link.");
            }
        }
        String sourceName = field(input.sourceName(), "source name", 140, false);
        return new Rate(id, kind, field(input.category(), "category", 100, true),
                field(input.label(), "job type or equipment name", 180, true), field(input.region(), "area", 120, true),
                "CAD", unit, low, high, minimum, sourceName.isEmpty() ? null : sourceName,
                sourceUrl.isEmpty() ? null : sourceUrl, observedOn, field(input.notes(), "notes", 600, false));
    }

    private static int integer(BigDecimal value, int min, int max, String message) {
        if (value == null || value.compareTo(BigDecimal.valueOf(min)) < 0 || value.compareTo(BigDecimal.valueOf(max)) > 0) {
            throw invalid(message);
        }
        try {
            return value.intValueExact();
        } catch (ArithmeticException rejected) {
            throw invalid(message);
        }
    }

    private static String field(String raw, String label, int max, boolean required) {
        String value = raw == null ? "" : raw.strip();
        if (required && value.isBlank()) throw invalid("Enter the " + label + ".");
        if (value.length() > max || value.indexOf('\0') >= 0) throw invalid("Enter a valid " + label + " within " + max + " characters.");
        return value;
    }

    private void record(String action, Rate rate, String detail) {
        audit.record(action, "rate", rate.label().substring(0, Math.min(160, rate.label().length())), detail);
    }

    private static String priceText(Rate rate) {
        String price = "C$" + BigDecimal.valueOf(rate.lowCents(), 2).toPlainString();
        if (rate.highCents() != rate.lowCents()) price += "–C$" + BigDecimal.valueOf(rate.highCents(), 2).toPlainString();
        return price + " / " + rate.unit();
    }

    private static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    private static ResponseStatusException conflict(String message) {
        return new ResponseStatusException(HttpStatus.CONFLICT, message);
    }

    private static ResponseStatusException notFound() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "This rate was not found.");
    }
}
