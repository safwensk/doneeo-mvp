package com.doneeo.api;

import java.math.BigDecimal;
import java.security.Principal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@RestController
class CustomerOrderStatus {
    record PlannedEquipment(String name, Integer quantity, String source, boolean customerSupplied) {}
    record Rental(String id, String name, int quantity, String status, String pickupAt,
                  String returnAt, String pickedUpAt, String returnedAt) {}
    record TaskProgress(int sequence, String title, String status) {}
    record Order(String reference, String status, String schedule, String team, boolean sampleTeam,
                 BigDecimal estimatedTotal, String currency, List<String> tasks, List<String> stops,
                 List<PlannedEquipment> equipment, List<Rental> rentals, String executionStatus,
                 List<TaskProgress> taskProgress) {}
    private record OrderRow(String reference, String snapshot) {}
    private record RentalRow(String reference, Rental rental) {}

    private final JdbcTemplate database;
    private final ObjectMapper json;

    CustomerOrderStatus(JdbcTemplate database, ObjectMapper json) {
        this.database = database;
        this.json = json;
    }

    @GetMapping("/api/workspace/orders")
    List<Order> orders(Principal principal, @RequestParam String workCaseId) {
        String account = principal.getName();
        String workCase = ExecutorProfiles.text(workCaseId, "a work case", 100, true);
        List<OrderRow> orders = database.query("""
                SELECT o.public_reference,s.snapshot_json
                FROM customer_work_orders o
                LEFT JOIN customer_work_order_snapshots s ON s.public_reference=o.public_reference
                WHERE o.account_id=? AND o.work_case_id=?
                ORDER BY o.public_reference DESC
                """, (row, index) -> new OrderRow(row.getString("public_reference"), row.getString("snapshot_json")),
                account, workCase);
        if (orders.isEmpty()) return List.of();

        // Only share confirmed logistics. Staff-only holds and private handoff details stay in dispatch.
        Map<String, List<Rental>> rentals = database.query("""
                SELECT b.work_order_reference,b.id,b.item_name,b.quantity,b.status,b.pickup_at,b.return_at,
                       b.picked_up_at,b.returned_at
                FROM rental_bookings b
                JOIN customer_work_orders o ON o.public_reference=b.work_order_reference
                WHERE o.account_id=? AND o.work_case_id=? AND b.status IN ('confirmed','picked_up','returned')
                ORDER BY b.pickup_at,b.id
                """, (row, index) -> new RentalRow(row.getString("work_order_reference"), new Rental(row.getString("id"),
                row.getString("item_name"), row.getInt("quantity"), row.getString("status"),
                Instant.ofEpochMilli(row.getLong("pickup_at")).toString(), Instant.ofEpochMilli(row.getLong("return_at")).toString(),
                RentalRecords.iso(RentalRecords.time(row, "picked_up_at")), RentalRecords.iso(RentalRecords.time(row, "returned_at")))),
                account, workCase).stream().collect(Collectors.groupingBy(RentalRow::reference,
                Collectors.mapping(RentalRow::rental, Collectors.toList())));
        return orders.stream().map(row -> project(row, rentals.getOrDefault(row.reference(), List.of()))).toList();
    }

    private Order project(OrderRow row, List<Rental> rentals) {
        JsonNode saved = row.snapshot() == null ? json.createObjectNode() : json.readTree(row.snapshot());
        JsonNode pricing = saved.path("pricing");
        JsonNode team = saved.path("proposedTeam");
        List<PlannedEquipment> equipment = new ArrayList<>();
        for (JsonNode item : saved.path("equipment")) {
            String name = item.path("name").asText("");
            if (!name.isBlank()) {
                JsonNode quantity = item.path("quantity");
                equipment.add(new PlannedEquipment(name, quantity.isIntegralNumber() && quantity.canConvertToInt()
                        && quantity.asInt() > 0 ? quantity.asInt() : null, item.path("source").asText(""),
                        item.path("customerSupplied").asBoolean()));
            }
        }
        List<TaskProgress> tasks = new ArrayList<>();
        JsonNode verified = saved.path("previewVerifiedTasks");
        for (JsonNode task : saved.path("tasks")) {
            int sequence = task.path("sequence").asInt(0);
            String title = task.path("title").asText("");
            if (sequence > 0 && !title.isBlank()) tasks.add(new TaskProgress(sequence, title,
                    verified.has(Integer.toString(sequence)) ? "sample_verified" : "pending"));
        }
        String status = saved.path("executionStatus").asText("assignment_pending");
        return new Order(row.reference(), "completed".equals(status) ? "completed" : "saved",
                saved.path("schedule").asText(""), team.path("name").asText(""), team.path("sample").asBoolean(),
                pricing.path("total").isNumber() ? pricing.path("total").decimalValue() : null, pricing.path("currency").asText(""),
                values(saved.path("tasks"), "title"), values(saved.path("route").path("stops"), "location"),
                List.copyOf(equipment), rentals, status, List.copyOf(tasks));
    }

    private static List<String> values(JsonNode rows, String field) {
        List<String> values = new ArrayList<>();
        for (JsonNode row : rows) {
            String value = row.path(field).asText("");
            if (!value.isBlank()) values.add(value);
        }
        return List.copyOf(values);
    }
}
