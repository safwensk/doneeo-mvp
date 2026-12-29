package com.doneeo.api;

import java.nio.charset.StandardCharsets;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class RentalListingOwnershipMigrationTest {
    @Test
    void existingInventoryAndReservationsSurviveOpeningListingsToAllAccounts() throws Exception {
        String oldSchema = new ClassPathResource("schema.sql").getContentAsString(StandardCharsets.UTF_8)
                .replace("owner_account_id VARCHAR(36) REFERENCES customer_accounts(id)",
                        "owner_account_id VARCHAR(36) REFERENCES executor_profiles(account_id)");
        try (var connection = DriverManager.getConnection("jdbc:sqlite::memory:");
             var sql = connection.createStatement()) {
            sql.execute("PRAGMA foreign_keys=ON");
            ScriptUtils.executeSqlScript(connection, new ByteArrayResource(oldSchema.getBytes(StandardCharsets.UTF_8)));
            sql.executeUpdate("""
                    INSERT INTO customer_accounts(id,email,display_name,password_hash) VALUES
                    ('helper','helper@example.test','Test helper','hash'),
                    ('customer','customer@example.test','Test customer','hash')
                    """);
            sql.executeUpdate("INSERT INTO executor_profiles(account_id,profile_json) VALUES ('helper','{}')");
            insertListing(sql, "original", "helper");
            sql.executeUpdate("INSERT INTO customer_workspaces VALUES ('work-case','customer','job-order','{}','2026-01-01')");
            sql.executeUpdate("INSERT INTO customer_work_orders VALUES ('reference','customer','work-case')");
            sql.executeUpdate("""
                    INSERT INTO rental_bookings(id,work_order_reference,listing_id,item_name,quantity,pickup_at,
                        return_at,collector,status,hold_expires_at,rate_total_cents,deposit_total_cents,pickup_address,
                        pickup_contact,pickup_condition,return_condition,note,created_at)
                    VALUES ('booking','reference','original','Drill',1,100,200,'Test collector','confirmed',100,
                        1800,0,'1 Sample Road','Owner','','','',50)
                    """);
            assertThrows(SQLException.class, () -> insertListing(sql, "new", "customer"));

            RentalListingOwnershipMigration.migrate(connection);
            insertListing(sql, "new", "customer");
            assertThrows(SQLException.class, () -> insertListing(sql, "invalid", "missing-account"));
            RentalListingOwnershipMigration.migrate(connection);

            try (var result = sql.executeQuery("""
                    SELECT l.owner_account_id,b.status,b.pickup_address FROM rental_bookings b
                    JOIN rental_listings l ON l.id=b.listing_id WHERE b.id='booking'
                    """)) {
                assertTrue(result.next());
                assertEquals("helper", result.getString(1));
                assertEquals("confirmed", result.getString(2));
                assertEquals("1 Sample Road", result.getString(3));
            }
            try (var result = sql.executeQuery("SELECT owner_account_id FROM rental_listings WHERE id='new'")) {
                assertTrue(result.next());
                assertEquals("customer", result.getString(1));
            }
            try (var result = sql.executeQuery("SELECT 1 FROM sqlite_schema WHERE name='rental_listings_by_owner'")) {
                assertTrue(result.next());
            }
            assertThrows(SQLException.class, () -> sql.executeUpdate("DELETE FROM rental_listings WHERE id='original'"));
        }
    }

    private void insertListing(Statement sql, String id, String owner) throws SQLException {
        try (var insert = sql.getConnection().prepareStatement("""
                INSERT INTO rental_listings(id,owner_account_id,name,category,specs,condition_state,quantity,rate_cents,
                    rate_unit,deposit_cents,pickup_address,pickup_contact,area,blackouts_json,active)
                VALUES (?,?,'Drill','Power tools','','ready',2,1800,'day',0,'1 Sample Road','Owner','Montréal','[]',1)
                """)) {
            insert.setString(1, id);
            insert.setString(2, owner);
            insert.executeUpdate();
        }
    }
}
