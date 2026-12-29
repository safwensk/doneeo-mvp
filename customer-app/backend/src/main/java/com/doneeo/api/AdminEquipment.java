package com.doneeo.api;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/admin/equipment")
public class AdminEquipment {
    public record Item(String id, String name, String category, String source, String partner,
                       int quantity, int dailyRateCents, String notes, boolean active, String updatedAt) {}

    public record Edit(String name, String category, String source, String partner, Integer quantity,
                       Integer dailyRateCents, String notes, Boolean active) {}

    private static final String SELECT = """
            SELECT id,name,category,source,partner,quantity,daily_rate_cents,notes,active,updated_at
            FROM admin_equipment
            """;

    private final JdbcTemplate database;
    private final AdminAudit audit;

    public AdminEquipment(JdbcTemplate database, AdminAudit audit) {
        this.database = database;
        this.audit = audit;
    }

    @GetMapping
    public List<Item> inventory(@RequestParam(defaultValue = "0") int offset,
                                @RequestParam(defaultValue = "") String q,
                                @RequestParam(defaultValue = "") String source,
                                @RequestParam(defaultValue = "all") String scope) {
        if (q.length() > 120) throw invalid("Keep your search within 120 characters.");
        if (!source.isEmpty() && !"owned".equals(source) && !"rental".equals(source)) throw invalid("Choose an equipment source.");
        int active = switch (scope) {
            case "all" -> -1;
            case "active" -> 1;
            case "archived" -> 0;
            default -> throw invalid("Choose an inventory status.");
        };
        String filter = "%" + q.strip().toLowerCase(java.util.Locale.ROOT).replace("!", "!!")
                .replace("%", "!%").replace("_", "!_") + "%";
        return database.query(SELECT + """
                WHERE (? = '' OR source = ?) AND (? = -1 OR active = ?)
                  AND (LOWER(name) LIKE ? ESCAPE '!' OR LOWER(category) LIKE ? ESCAPE '!'
                    OR LOWER(partner) LIKE ? ESCAPE '!')
                ORDER BY active DESC,LOWER(name),id LIMIT 200 OFFSET ?
                """, (row, index) -> read(row), source, source, active, active, filter, filter, filter, Math.max(offset, 0));
    }

    @GetMapping("/count")
    public long activeCount() {
        return database.queryForObject("SELECT COUNT(*) FROM admin_equipment WHERE active=1", Long.class);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public Item create(@RequestBody Edit input) {
        Item item = validated(UUID.randomUUID().toString(), input, true);
        database.update("""
                INSERT INTO admin_equipment(id,name,category,source,partner,quantity,daily_rate_cents,notes,active,updated_at)
                VALUES (?,?,?,?,?,?,?,?,?,?)
                """, item.id(), item.name(), item.category(), item.source(), item.partner(), item.quantity(),
                item.dailyRateCents(), item.notes(), item.active() ? 1 : 0, item.updatedAt());
        audit.record("Equipment added", "equipment", item.name(), stockDetail(item));
        return item;
    }

    @PostMapping("/{id}")
    @Transactional
    public Item update(@PathVariable String id, @RequestBody Edit input) {
        // Acquire the row's write lock before reading the previous inventory state.
        if (database.update("UPDATE admin_equipment SET id=id WHERE id=?", id) == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "This equipment item was not found.");
        }
        Item old = database.query(SELECT + " WHERE id=?", (row, index) -> read(row), id).getFirst();
        Item item = validated(id, input, old.active());
        database.update("""
                UPDATE admin_equipment SET name=?,category=?,source=?,partner=?,quantity=?,daily_rate_cents=?,notes=?,active=?,updated_at=?
                WHERE id=?
                """, item.name(), item.category(), item.source(), item.partner(), item.quantity(),
                item.dailyRateCents(), item.notes(), item.active() ? 1 : 0, item.updatedAt(), id);
        String action = old.active() == item.active() ? "Equipment updated"
                : item.active() ? "Equipment restored" : "Equipment archived";
        audit.record(action, "equipment", item.name(), stockDetail(item));
        return item;
    }

    private static Item read(java.sql.ResultSet row) throws java.sql.SQLException {
        return new Item(row.getString("id"), row.getString("name"), row.getString("category"),
                row.getString("source"), row.getString("partner"), row.getInt("quantity"),
                row.getInt("daily_rate_cents"), row.getString("notes"), row.getInt("active") != 0,
                row.getString("updated_at"));
    }

    private static Item validated(String id, Edit input, boolean defaultActive) {
        String source = input.source();
        if (!"owned".equals(source) && !"rental".equals(source)) {
            throw invalid("Choose Doneeo-owned or rental partner equipment.");
        }
        String partner = "rental".equals(source) ? field(input.partner(), "partner name", 120, true) : "";
        int rate = "rental".equals(source) && input.dailyRateCents() != null ? input.dailyRateCents() : 0;
        if (rate < 0 || rate > 10_000_000) throw invalid("Enter a daily rental price from $0 to $100,000.");
        if (input.quantity() == null || input.quantity() < 0 || input.quantity() > 100_000) {
            throw invalid("Enter an available quantity from 0 to 100,000.");
        }
        return new Item(id, field(input.name(), "equipment name", 120, true),
                field(input.category(), "category", 80, true), source, partner, input.quantity(), rate,
                field(input.notes(), "notes", 800, false), input.active() == null ? defaultActive : input.active(),
                Instant.now().toString());
    }

    private static String stockDetail(Item item) {
        return item.quantity() + " available · " + (item.source().equals("owned") ? "Doneeo-owned" : "Rental partner");
    }

    private static String field(String raw, String name, int max, boolean required) {
        String value = raw == null ? "" : raw.trim();
        if (required && value.isBlank()) throw invalid("Enter a " + name + ".");
        if (value.length() > max) throw invalid("Keep " + name + " within " + max + " characters.");
        return value;
    }

    private static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
