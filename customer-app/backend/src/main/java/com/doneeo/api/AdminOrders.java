package com.doneeo.api;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/admin/orders")
public class AdminOrders {
    public record Order(String workCaseId, String reference, String customerName, String title,
                        String state, String queueStatus, String schedule, String updatedAt,
                        String executionStatus) {}

    public record Detail(String workCaseId, String reference, String customerName, String title,
                         String state, String queueStatus, String schedule, String updatedAt,
                         String executionStatus, String completedAt, String deadline, Integer estimatedMinutes,
                         String vehicle, Integer teamSize, String selectedTeam, boolean sampleTeam,
                         String participation, List<Stop> stops, List<Task> tasks, List<Milestone> timeline,
                         List<Member> team, List<Service> services, List<Equipment> equipment,
                         Charges charges, List<Note> notes) {}

    public record Task(String title, List<String> steps, String qualification, Integer minimumCrew,
                       Integer minutes, String assignedRole, String completionGate) {}
    public record Member(String name, String role) {}
    public record Stop(String location, List<String> actions, String floor, Boolean elevator,
                       String vehicleAccess, String contactName) {}
    public record Milestone(String title, String description, Integer minutes, Integer taskSequence, boolean checkpoint) {}
    public record Service(String title, String executors, String tasks, String arrival, String departure, String handoff) {}
    public record Equipment(String id, String name, String source, String status, Integer quantity,
                            java.math.BigDecimal cost, boolean customerSupplied) {}
    public record Charges(String currency, java.math.BigDecimal total, List<String> breakdown) {}
    public record Note(String text, String createdAt) {}
    public record Update(String queueStatus, String note) {}

    private record OrderRow(Order order, JsonNode analysis, JsonNode snapshot) {}

    private static final Set<String> STATUSES = Set.of("open", "needs_attention", "resolved");
    private static final String SELECT = """
            SELECT w.work_case_id,w.planner_result,w.updated_at,a.display_name,o.public_reference,
                   q.queue_status,s.snapshot_json
            FROM customer_workspaces w
            JOIN customer_accounts a ON a.id=w.account_id
            LEFT JOIN customer_work_orders o ON o.work_case_id=w.work_case_id AND o.account_id=w.account_id
            LEFT JOIN customer_work_order_snapshots s ON s.public_reference=o.public_reference
            LEFT JOIN admin_order_queue q ON q.work_case_id=w.work_case_id
            """;

    private final JdbcTemplate database;
    private final ObjectMapper json;
    private final AdminAudit audit;

    public AdminOrders(JdbcTemplate database, ObjectMapper json, AdminAudit audit) {
        this.database = database;
        this.json = json;
        this.audit = audit;
    }

    @GetMapping
    public List<Order> list(@RequestParam(defaultValue = "") String q,
                            @RequestParam(defaultValue = "") String queue,
                            @RequestParam(defaultValue = "0") int offset) {
        if (q.length() > 120) throw invalid("Keep your search within 120 characters.");
        if (!queue.isEmpty() && !STATUSES.contains(queue)) throw invalid("Choose a support status.");
        String filter = "%" + q.trim().toLowerCase(Locale.ROOT).replace("!", "!!")
                .replace("%", "!%").replace("_", "!_") + "%";
        return database.query(SELECT + """
                WHERE (? = '' OR COALESCE(q.queue_status,'open') = ?)
                  AND (LOWER(a.display_name) LIKE ? ESCAPE '!' OR LOWER(w.work_case_id) LIKE ? ESCAPE '!'
                    OR LOWER(o.public_reference) LIKE ? ESCAPE '!')
                ORDER BY w.updated_at DESC,w.work_case_id DESC LIMIT 200 OFFSET ?
                """, (row, index) -> read(row).order(), queue, queue, filter, filter, filter, Math.max(offset, 0));
    }

    @GetMapping("/{workCaseId}")
    public Detail details(@PathVariable String workCaseId) {
        OrderRow data = find(workCaseId);
        Order order = data.order();
        var notes = database.query("""
                SELECT body,created_at FROM admin_order_notes WHERE work_case_id=?
                ORDER BY created_at DESC,id DESC LIMIT 200
                """, (row, index) -> new Note(row.getString("body"),
                Instant.ofEpochMilli(row.getLong("created_at")).toString()), workCaseId);
        JsonNode snapshot = data.snapshot();
        JsonNode route = snapshot.path("route");
        JsonNode proposedTeam = snapshot.path("proposedTeam");
        String deadline = route.path("deadline").asText();
        if (deadline.isBlank()) deadline = data.analysis().path("scheduleWindow").path("deadlineLabel").asText();
        return new Detail(order.workCaseId(), order.reference(), order.customerName(), order.title(),
                order.state(), order.queueStatus(), order.schedule(), order.updatedAt(),
                order.executionStatus(), snapshot.path("completedAt").asText(), deadline,
                integer(snapshot.path("estimatedMinutes")), snapshot.path("vehicle").asText(), integer(snapshot.path("teamSize")),
                proposedTeam.path("name").asText(), proposedTeam.path("sample").asBoolean(false), snapshot.path("participation").asText(),
                stops(data.analysis(), route), tasks(data.analysis(), snapshot), timeline(snapshot), team(snapshot), services(proposedTeam),
                equipment(data.analysis(), snapshot), charges(snapshot), notes);
    }

    @PostMapping("/{workCaseId}")
    @Transactional
    public Detail update(@PathVariable String workCaseId, @RequestBody Update input) {
        String note = input.note() == null ? "" : input.note().trim();
        if (note.length() > 800) throw invalid("Keep staff notes within 800 characters.");
        if (input.queueStatus() != null && !STATUSES.contains(input.queueStatus())) {
            throw invalid("Choose Open, Needs attention, or Resolved.");
        }
        if (note.isBlank() && input.queueStatus() == null) throw invalid("Enter a note or choose a support status.");
        if (database.update("UPDATE customer_workspaces SET work_case_id=work_case_id WHERE work_case_id=?", workCaseId) == 0) {
            throw missing();
        }
        Order order = find(workCaseId).order();
        String label = order.reference() == null ? order.workCaseId() : order.reference();
        String newStatus = input.queueStatus();
        if (newStatus != null && !newStatus.equals(order.queueStatus())) {
            if (database.update("UPDATE admin_order_queue SET queue_status=? WHERE work_case_id=?", newStatus, workCaseId) == 0) {
                database.update("INSERT INTO admin_order_queue(work_case_id,queue_status) VALUES (?,?)", workCaseId, newStatus);
            }
            audit.record("Support status changed", "order", label,
                    order.queueStatus().replace('_', ' ') + " → " + newStatus.replace('_', ' '));
        }
        if (!note.isBlank()) {
            database.update("INSERT INTO admin_order_notes(id,work_case_id,body,created_at) VALUES (?,?,?,?)",
                    UUID.randomUUID().toString(), workCaseId, note, Instant.now().toEpochMilli());
            audit.record("Staff note added", "order", label, "Internal staff note recorded on the work order.");
        }
        return details(workCaseId);
    }

    private OrderRow find(String workCaseId) {
        return database.query(SELECT + " WHERE w.work_case_id=?", (row, index) -> read(row), workCaseId)
                .stream().findFirst().orElseThrow(AdminOrders::missing);
    }

    private OrderRow read(ResultSet row) throws SQLException {
        JsonNode plan = json.readTree(row.getString("planner_result"));
        JsonNode analysis = plan.path("analysis");
        String snapshotText = row.getString("snapshot_json");
        JsonNode snapshot = snapshotText == null ? json.createObjectNode() : json.readTree(snapshotText);
        String title = analysis.path("title").asText("Customer request");
        String state = plan.path("state").asText("REQUEST_RECEIVED");
        String schedule = snapshot.path("schedule").asText("");
        if (schedule.isBlank()) schedule = analysis.path("scheduleWindow").path("arrivalLabel").asText("");
        if (schedule.isBlank()) schedule = plan.path("answers").path("schedule").asText("");
        String queueStatus = row.getString("queue_status");
        return new OrderRow(new Order(row.getString("work_case_id"), row.getString("public_reference"),
                row.getString("display_name"), title, state, queueStatus == null ? "open" : queueStatus,
                schedule, row.getString("updated_at"), snapshot.path("executionStatus").asText("not_recorded")), analysis, snapshot);
    }

    private static List<Stop> stops(JsonNode analysis, JsonNode route) {
        var result = new ArrayList<Stop>();
        for (JsonNode entry : route.path("stops")) {
            String location = entry.path("location").asText();
            JsonNode access = entry.path("access");
            if (!location.isBlank()) result.add(new Stop(location, strings(entry.path("actions")),
                    access.path("floor").asText(), access.path("elevator").isBoolean() ? access.path("elevator").asBoolean() : null,
                    access.path("vehicle_access").asText(), entry.path("contactName").asText()));
        }
        if (!result.isEmpty()) return result;
        for (JsonNode entry : analysis.path("routeNodes")) {
            String location = entry.path("location").asText();
            if (!location.isBlank()) result.add(new Stop(location, strings(entry.path("actions")), "", null, "", ""));
        }
        if (result.isEmpty()) {
            for (String location : strings(analysis.path("stops"))) result.add(new Stop(location, List.of(), "", null, "", ""));
        }
        return result;
    }

    private static List<Task> tasks(JsonNode analysis, JsonNode snapshot) {
        var result = new ArrayList<Task>();
        for (JsonNode task : snapshot.path("tasks")) {
            String title = task.path("title").asText();
            if (!title.isBlank()) result.add(taskDetails(title, List.of(), task));
        }
        if (!result.isEmpty()) return result;
        JsonNode intelligence = analysis.path("intelligence");
        for (JsonNode stream : intelligence.path("workstreams")) {
            var steps = new ArrayList<String>();
            for (JsonNode phaseId : stream.path("phaseIds")) {
                for (JsonNode phase : intelligence.path("primitives")) {
                    if (phaseId.asText().equals(phase.path("id").asText()) && !phase.path("label").asText().isBlank()) {
                        steps.add(phase.path("label").asText());
                        break;
                    }
                }
            }
            if (!stream.path("title").asText().isBlank()) result.add(taskDetails(stream.path("title").asText(), steps, stream));
        }
        if (result.isEmpty()) {
            for (JsonNode task : analysis.path("tasks")) {
                if (task.isTextual() && !task.asText().isBlank()) result.add(taskDetails(task.asText(), List.of(), task));
            }
        }
        return result;
    }

    private static Task taskDetails(String title, List<String> steps, JsonNode record) {
        return new Task(title, steps, record.path("qualification").asText(), integer(record.path("minimumCrew")),
                integer(record.path("likelyMinutes")), record.path("assignedRole").asText(), record.path("completionGate").asText());
    }

    private static List<Milestone> timeline(JsonNode snapshot) {
        var result = new ArrayList<Milestone>();
        for (JsonNode step : snapshot.path("timeline")) {
            String title = step.path("title").asText();
            if (!title.isBlank()) result.add(new Milestone(title, step.path("description").asText(),
                    integer(step.path("minutes")), integer(step.path("taskSequence")), step.path("isGate").asBoolean(false)));
        }
        return result;
    }

    private static List<Member> team(JsonNode snapshot) {
        var members = new ArrayList<Member>();
        for (JsonNode member : snapshot.path("proposedTeam").path("members")) {
            String name = member.path("name").asText();
            if (!name.isBlank()) members.add(new Member(name, member.path("role").asText()));
        }
        return members;
    }

    private static List<Service> services(JsonNode proposedTeam) {
        var result = new ArrayList<Service>();
        for (JsonNode entry : proposedTeam.path("assignments")) {
            String title = entry.path("title").asText();
            if (!title.isBlank()) result.add(new Service(title, entry.path("executors").asText(), entry.path("tasks").asText(),
                    entry.path("arrival").asText(), entry.path("departure").asText(), entry.path("handoff").asText()));
        }
        return result;
    }

    private static List<Equipment> equipment(JsonNode analysis, JsonNode snapshot) {
        var items = new ArrayList<Equipment>();
        for (JsonNode item : snapshot.path("equipment")) {
            String name = item.path("name").asText();
            if (!name.isBlank()) items.add(new Equipment(item.path("id").asText(), name, item.path("source").asText(),
                    item.path("availability").asText(), integer(item.path("quantity")), amount(item.path("cost")),
                    item.path("customerSupplied").asBoolean(false) || "Customer".equalsIgnoreCase(item.path("source").asText())));
        }
        if (!items.isEmpty()) return items;
        for (JsonNode item : analysis.path("intelligence").path("resources")) {
            String name = item.path("name").asText();
            if (!name.isBlank()) items.add(new Equipment(item.path("id").asText(), name, "", item.path("status").asText(),
                    integer(item.path("quantity")), null, false));
        }
        if (items.isEmpty()) {
            for (JsonNode item : analysis.path("equipment")) {
                String name = item.path("name").asText();
                if (!name.isBlank()) items.add(new Equipment(item.path("id").asText(), name, "", "Sourcing to confirm",
                        integer(item.path("quantity")), null, false));
            }
        }
        return items;
    }

    private static Charges charges(JsonNode snapshot) {
        JsonNode pricing = snapshot.path("pricing");
        var total = amount(pricing.path("total"));
        if (total == null) return null;
        return new Charges(pricing.path("currency").asText("CAD"), total, strings(pricing.path("breakdown")));
    }

    private static List<String> strings(JsonNode input) {
        var result = new ArrayList<String>();
        for (JsonNode item : input) if (item.isTextual() && !item.asText().isBlank()) result.add(item.asText());
        return result;
    }

    private static Integer integer(JsonNode input) {
        return input.isIntegralNumber() && input.canConvertToInt() && input.asInt() >= 0 ? input.asInt() : null;
    }

    private static java.math.BigDecimal amount(JsonNode input) {
        return input.isNumber() && input.asDouble() >= 0 && Double.isFinite(input.asDouble()) ? input.decimalValue() : null;
    }

    private static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    private static ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "This work order was not found.");
    }
}
