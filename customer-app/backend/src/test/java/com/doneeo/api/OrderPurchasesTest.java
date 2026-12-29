package com.doneeo.api;

import java.util.Objects;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;
import static org.junit.jupiter.api.Assertions.*;

class OrderPurchasesTest {
    private SingleConnectionDataSource source;
    private JdbcTemplate database;
    private OrderPurchases service;

    @BeforeEach
    void initialize() throws Exception {
        source = new SingleConnectionDataSource("jdbc:sqlite::memory:", true);
        try (var connection = source.getConnection()) {
            ScriptUtils.executeSqlScript(connection, new ClassPathResource("schema.sql"));
        }
        database = new JdbcTemplate(source);
        database.update("""
                INSERT INTO customer_accounts(id,email,display_name,password_hash) VALUES
                ('client','client@example.test','Customer','hash'), ('other','other@example.test','Other account','hash')
                """);
        database.update("INSERT INTO customer_workspaces VALUES ('case','client','job','{}','2026-01-01')");
        database.update("INSERT INTO customer_work_orders VALUES ('order','client','case')");
        database.update("INSERT INTO customer_work_order_snapshots(public_reference,snapshot_json) VALUES ('order',?)", """
                {"executionStatus":"assignment_pending","equipment":[
                  {"id":"kit","name":"Connectors","quantity":1,"source":"Purchase","cost":50,"approved":true},
                  {"id":"mat","name":"Protective mat","source":"Customer","cost":0}
                ]}
                """);
        service = new OrderPurchases(database, JsonMapper.builder().build(), new AdminAudit(database));
    }

    @AfterEach
    void closeConnection() {
        source.destroy();
    }

    @Test
    void selectedEquipmentApprovalCoversOnlyMatchingTermsAndOnePurchase() {
        var request = new OrderPurchases.Request("submit-original", "kit", "Connectors", 1,
                "Required for the installation", 5000);
        var purchase = service.propose("order", request);
        assertEquals("approved", purchase.status());
        assertEquals(purchase.id(), service.propose("order", request).id());
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> service.propose("order",
                new OrderPurchases.Request("submit-original", "kit", "Connectors", 1, "New terms", 5000)))
                .getStatusCode().value());
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> service.propose("order",
                new OrderPurchases.Request("second-request", "kit", "Connectors", 1, "Duplicate", 5000)))
                .getStatusCode().value());
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> service.receipt("order", purchase.id(),
                new OrderPurchases.Receipt("receipt", 5001))).getStatusCode().value());
        var receipt = new OrderPurchases.Receipt("receipt", 4200);
        assertEquals(4200, service.receipt("order", purchase.id(), receipt).actualTotalCents());
        assertEquals("purchased", service.receipt("order", purchase.id(), receipt).status());
        assertEquals(1, service.list("order", "client").size());
    }

    @Test
    void newSpendNeedsOwnerApprovalAndRecordedRefundPreservesActuals() {
        var request = new OrderPurchases.Request("submit-new", "kit", "Connectors", 1,
                "Updated supplier price", 5500);
        var purchase = service.propose("order", request);
        assertEquals("pending_approval", purchase.status());
        assertEquals(404, assertThrows(ResponseStatusException.class,
                () -> service.decision("order", purchase.id(), "other", true)).getStatusCode().value());
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> service.receipt("order", purchase.id(),
                new OrderPurchases.Receipt("receipt", 4900))).getStatusCode().value());
        assertEquals("approved", service.decision("order", purchase.id(), "client", true).status());
        var actual = service.receipt("order", purchase.id(), new OrderPurchases.Receipt("receipt", 4900));
        assertEquals(4900, actual.actualTotalCents());
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> service.refund("order", purchase.id(),
                new OrderPurchases.Receipt("refund", 5000))).getStatusCode().value());
        var refund = new OrderPurchases.Receipt("refund", 2900);
        assertEquals(2900, service.refund("order", purchase.id(), refund).refundTotalCents());
        assertEquals("refunded", service.refund("order", purchase.id(), refund).status());
        assertEquals(4900, Objects.requireNonNull(service.list("order", "client").getFirst().actualTotalCents()));
        assertEquals("pending_approval", service.propose("order",
                new OrderPurchases.Request("replacement", "kit", "Connectors", 1, "Replacement kit", 3500)).status());
    }
}
