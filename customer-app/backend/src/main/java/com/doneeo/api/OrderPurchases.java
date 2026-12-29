package com.doneeo.api;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import static com.doneeo.api.ExecutorProfiles.text;
import static com.doneeo.api.RentalRecords.*;

/** Item-specific approvals and actual purchase costs for a saved Doneeo order. */
@Service
class OrderPurchases {
    record Request(String operationId, String equipmentItemId, String item, Integer quantity,
                   String reason, Integer maxTotalCents) {}
    record Receipt(String receiptReference, Integer totalCents) {}
    record Purchase(String id, String workOrderReference, String equipmentItemId, String item,
                    int quantity, String reason, int maxTotalCents, String status, String approvedAt,
                    String receiptReference, Integer actualTotalCents, String refundReceiptReference,
                    Integer refundTotalCents, String createdAt) {}

    private static final int MAX_CENTS = 10_000_000;
    private static final String BY_ORDER = "SELECT * FROM order_purchases WHERE work_order_reference=?";
    private final JdbcTemplate database;
    private final ObjectMapper json;
    private final AdminAudit audit;

    OrderPurchases(JdbcTemplate database, ObjectMapper json, AdminAudit audit) {
        this.database = database;
        this.json = json;
        this.audit = audit;
    }

    List<Purchase> list(String reference, String accountId) {
        requireOrder(reference, accountId, false);
        return database.query(BY_ORDER + " ORDER BY created_at,id", OrderPurchases::read, reference);
    }

    @Transactional
    public Purchase propose(String reference, Request input) {
        JsonNode snapshot = requireOrder(reference, null, true);
        String operation = text(input.operationId(), "a purchase request reference", 100, true);
        String equipment = text(input.equipmentItemId(), "an equipment line reference", 120, false);
        String item = text(input.item(), "an item name", 160, true);
        int quantity = integer(input.quantity(), "an item quantity", 1, 10_000);
        String reason = text(input.reason(), "a reason for the purchase", 500, true);
        int cap = integer(input.maxTotalCents(), "an approved amount in cents", 0, MAX_CENTS);

        var prior = database.query(BY_ORDER + " AND operation_id=?", OrderPurchases::read, reference, operation);
        if (!prior.isEmpty()) {
            Purchase saved = prior.getFirst();
            if (!saved.equipmentItemId().equals(equipment) || !saved.item().equals(item) || saved.quantity() != quantity
                    || !saved.reason().equals(reason) || saved.maxTotalCents() != cap) {
                throw conflict("This purchase request reference is already used for different terms.");
            }
            return saved;
        }
        requireOpen(snapshot);
        JsonNode line = checkoutLine(snapshot, equipment);
        int usedCap = 0;
        if (!equipment.isEmpty()) {
            Integer active = database.queryForObject(
                    "SELECT COUNT(*) FROM order_purchases WHERE work_order_reference=? AND equipment_item_id=?"
                            + " AND status IN ('pending_approval','approved','purchased')",
                    Integer.class, reference, equipment);
            if (active != null && active > 0) {
                throw conflict("This equipment line already has an active purchase.");
            }
            Integer retainedCost = database.queryForObject("""
                    SELECT COALESCE(SUM(actual_total_cents-refund_total_cents),0) FROM order_purchases
                    WHERE work_order_reference=? AND equipment_item_id=? AND status='refunded'
                    """, Integer.class, reference, equipment);
            usedCap = retainedCost == null ? 0 : retainedCost;
        }
        boolean previouslyApproved = "Purchase".equals(line.path("source").asText())
                && line.path("approved").asBoolean(false)
                && item.equals(line.path("name").asText())
                && quantity == line.path("quantity").asInt(1)
                && cap <= snapshotCap(line.path("cost")) - usedCap;
        String id = UUID.randomUUID().toString();
        long now = System.currentTimeMillis();
        database.update("""
                INSERT INTO order_purchases(id,work_order_reference,operation_id,equipment_item_id,item_name,
                  quantity,reason,max_total_cents,status,approved_at,created_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)
                """, id, reference, operation, equipment, item, quantity, reason, cap,
                previouslyApproved ? "approved" : "pending_approval", previouslyApproved ? now : null, now);
        audit.record(previouslyApproved ? "Order purchase prepared" : "Purchase approval requested",
                "order purchase", reference, quantity + " × " + item);
        return find(reference, id);
    }

    @Transactional
    public Purchase decision(String reference, String id, String accountId, boolean approve) {
        JsonNode snapshot = requireOrder(reference, accountId, true);
        Purchase current = find(reference, id);
        if (approve && List.of("approved", "purchased", "refunded").contains(current.status())
                || !approve && "declined".equals(current.status())) return current;
        requireOpen(snapshot);
        if (!"pending_approval".equals(current.status())) {
            throw conflict("This purchase changed. Refresh the order to review its current status.");
        }
        database.update("UPDATE order_purchases SET status=?,approved_at=? WHERE id=?",
                approve ? "approved" : "declined", approve ? System.currentTimeMillis() : null, id);
        return find(reference, id);
    }

    @Transactional
    public Purchase receipt(String reference, String id, Receipt input) {
        requireOrder(reference, null, true);
        Purchase current = find(reference, id);
        String receipt = text(input.receiptReference(), "the supplier receipt reference", 250, true);
        int total = integer(input.totalCents(), "the actual receipt amount in cents", 0, MAX_CENTS);
        if (List.of("purchased", "refunded").contains(current.status())) {
            if (receipt.equals(current.receiptReference()) && Integer.valueOf(total).equals(current.actualTotalCents())) {
                return current;
            }
            throw conflict("A different receipt is already recorded for this purchase.");
        }
        if (!"approved".equals(current.status())) throw conflict("The customer must approve this purchase first.");
        if (total > current.maxTotalCents()) throw conflict("The total exceeds the approved amount. Obtain approval for the new total.");
        if (!database.query(BY_ORDER + " AND receipt_reference=?", OrderPurchases::read, reference, receipt).isEmpty()) {
            throw conflict("That receipt is already attached to a purchase for this order.");
        }
        database.update("UPDATE order_purchases SET status='purchased',receipt_reference=?,actual_total_cents=? WHERE id=?",
                receipt, total, id);
        audit.record("Purchase receipt recorded", "order purchase", reference, current.item());
        return find(reference, id);
    }

    @Transactional
    public Purchase cancel(String reference, String id) {
        requireOrder(reference, null, true);
        Purchase current = find(reference, id);
        if ("cancelled".equals(current.status())) return current;
        if (!List.of("pending_approval", "approved").contains(current.status())) {
            throw conflict("This purchase cannot be cancelled.");
        }
        database.update("UPDATE order_purchases SET status='cancelled' WHERE id=?", id);
        audit.record("Purchase cancelled", "order purchase", reference, current.item());
        return find(reference, id);
    }

    @Transactional
    public Purchase refund(String reference, String id, Receipt input) {
        requireOrder(reference, null, true);
        Purchase current = find(reference, id);
        String receipt = text(input.receiptReference(), "the supplier refund reference", 250, true);
        int total = integer(input.totalCents(), "the refund amount in cents", 1, MAX_CENTS);
        if ("refunded".equals(current.status())) {
            if (receipt.equals(current.refundReceiptReference()) && Integer.valueOf(total).equals(current.refundTotalCents())) {
                return current;
            }
            throw conflict("A different supplier refund is already recorded.");
        }
        if (!"purchased".equals(current.status())) throw conflict("Record the purchase before its refund.");
        if (current.actualTotalCents() == null || total > current.actualTotalCents()) {
            throw conflict("The refund cannot exceed the amount paid for the purchase.");
        }
        if (!database.query(BY_ORDER + " AND refund_receipt_reference=?", OrderPurchases::read, reference, receipt).isEmpty()) {
            throw conflict("That refund is already attached to another purchase for this order.");
        }
        database.update("UPDATE order_purchases SET status='refunded',refund_receipt_reference=?,refund_total_cents=? WHERE id=?",
                receipt, total, id);
        audit.record("Purchase refund recorded", "order purchase", reference, current.item());
        return find(reference, id);
    }

    private JsonNode requireOrder(String reference, String accountId, boolean lock) {
        String owner = accountId == null ? "" : " AND account_id=?";
        Object[] args = accountId == null ? new Object[] {reference} : new Object[] {reference, accountId};
        // All purchase mutations for this order serialize before reading approvals or prior receipts.
        if (lock && database.update("UPDATE customer_work_orders SET public_reference=public_reference WHERE public_reference=?"
                + owner, args) == 0) throw missing("This order was not found.");
        var orders = database.query("""
                SELECT s.snapshot_json FROM customer_work_orders o
                LEFT JOIN customer_work_order_snapshots s ON s.public_reference=o.public_reference
                WHERE o.public_reference=?
                """ + (accountId == null ? "" : " AND o.account_id=?"),
                (row, index) -> row.getString(1), args);
        if (orders.isEmpty()) throw missing("This order was not found.");
        String snapshot = orders.getFirst();
        return snapshot == null ? json.createObjectNode() : json.readTree(snapshot);
    }

    private static void requireOpen(JsonNode snapshot) {
        if (List.of("completed", "fully_completed", "partially_completed", "closed", "cancelled", "canceled")
                .contains(snapshot.path("executionStatus").asText())) {
            throw conflict("This order has closed. Create a new request for additional items.");
        }
    }

    private JsonNode checkoutLine(JsonNode snapshot, String equipment) {
        if (equipment.isEmpty()) return json.createObjectNode();
        for (JsonNode item : snapshot.path("equipment")) {
            if (equipment.equals(item.path("id").asText())) return item;
        }
        throw missing("This equipment item is not part of the order.");
    }

    private static int snapshotCap(JsonNode value) {
        if (!value.isNumber()) return -1;
        try {
            return value.decimalValue().movePointRight(2).intValueExact();
        } catch (ArithmeticException error) {
            return -1;
        }
    }

    private Purchase find(String reference, String id) {
        return database.query(BY_ORDER + " AND id=?", OrderPurchases::read, reference, id).stream()
                .findFirst().orElseThrow(() -> missing("This purchase was not found."));
    }

    private static Purchase read(ResultSet row, int index) throws SQLException {
        int actual = row.getInt("actual_total_cents");
        Integer total = row.wasNull() ? null : actual;
        int refund = row.getInt("refund_total_cents");
        Integer refundTotal = row.wasNull() ? null : refund;
        return new Purchase(row.getString("id"), row.getString("work_order_reference"), row.getString("equipment_item_id"),
                row.getString("item_name"), row.getInt("quantity"), row.getString("reason"), row.getInt("max_total_cents"),
                row.getString("status"), iso(time(row, "approved_at")), row.getString("receipt_reference"), total,
                row.getString("refund_receipt_reference"), refundTotal,
                iso(row.getLong("created_at")));
    }
}
