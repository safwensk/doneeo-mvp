package com.doneeo.api;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class AdminAudit {
    public record Entry(String id, String action, String targetType, String targetLabel,
                        String detail, String createdAt, String actor) {}

    private final JdbcTemplate database;

    public AdminAudit(JdbcTemplate database) {
        this.database = database;
    }

    void record(String action, String targetType, String targetLabel, String detail) {
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        String actor = authentication == null ? "Administrator" : authentication.getName();
        database.update("""
                INSERT INTO admin_activity(id,action,target_type,target_label,detail,created_at,actor)
                VALUES (?,?,?,?,?,?,?)
                """, UUID.randomUUID().toString(), action, targetType, targetLabel, detail,
                Instant.now().toEpochMilli(), actor);
    }

    @GetMapping("/api/admin/activity")
    public List<Entry> recent() {
        return database.query("""
                SELECT id,action,target_type,target_label,detail,created_at,actor
                FROM admin_activity ORDER BY created_at DESC,id DESC LIMIT 200
                """, (row, index) -> new Entry(row.getString("id"), row.getString("action"),
                row.getString("target_type"), row.getString("target_label"), row.getString("detail"),
                Instant.ofEpochMilli(row.getLong("created_at")).toString(), row.getString("actor")));
    }
}
