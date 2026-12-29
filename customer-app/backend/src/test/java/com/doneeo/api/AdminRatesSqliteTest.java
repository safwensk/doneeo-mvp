package com.doneeo.api;

import java.math.BigDecimal;
import java.sql.DriverManager;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

class AdminRatesSqliteTest {
    @Test
    void readsSeededRatesWithAndWithoutAMinimumFromSqlite() throws Exception {
        try (var connection = DriverManager.getConnection("jdbc:sqlite::memory:")) {
            ScriptUtils.executeSqlScript(connection, new ClassPathResource("schema.sql"));
            ScriptUtils.executeSqlScript(connection, new ClassPathResource("rate-catalog-data.sql"));
            var database = new JdbcTemplate(new SingleConnectionDataSource(connection, true));

            var response = new AdminRates(database, new AdminAudit(database)).catalog();

            assertEquals(200, response.getStatusCode().value());
            var rates = response.getBody();
            assertNotNull(rates);
            var helper = rates.stream().filter(rate -> rate.id().equals("pilot-local-helper")).findFirst().orElseThrow();
            var cleaning = rates.stream().filter(rate -> rate.id().equals("pilot-routine-cleaning")).findFirst().orElseThrow();
            assertEquals(60, helper.minimumMinutes());
            assertNull(cleaning.minimumMinutes());
        }
    }

    @Test
    void anEditedSeedRatePersistsWhenTheCatalogIsInitializedAgain() throws Exception {
        try (var connection = DriverManager.getConnection("jdbc:sqlite::memory:")) {
            var schema = new ClassPathResource("schema.sql");
            var seed = new ClassPathResource("rate-catalog-data.sql");
            ScriptUtils.executeSqlScript(connection, schema);
            ScriptUtils.executeSqlScript(connection, seed);
            var database = new JdbcTemplate(new SingleConnectionDataSource(connection, true));
            var controller = new AdminRates(database, new AdminAudit(database));
            var helper = helperRate(controller);

            var edit = new AdminRates.Edit(helper.version(), null, helper.kind(), helper.category(), helper.label(),
                    helper.region(), helper.unit(), BigDecimal.valueOf(3900), null, BigDecimal.valueOf(45),
                    helper.sourceName(), helper.sourceUrl(), helper.observedOn(), helper.notes());
            var edited = controller.update(helper.id(), edit);
            assertNotEquals(helper.version(), edited.version());

            ScriptUtils.executeSqlScript(connection, schema);
            ScriptUtils.executeSqlScript(connection, seed);
            var reloaded = helperRate(new AdminRates(database, new AdminAudit(database)));
            assertEquals(edited, reloaded);
            assertEquals(3900, reloaded.lowCents());
            assertEquals(45, reloaded.minimumMinutes());
        }
    }

    private AdminRates.Rate helperRate(AdminRates controller) {
        var rates = controller.catalog().getBody();
        assertNotNull(rates);
        return rates.stream().filter(rate -> rate.id().equals("pilot-local-helper")).findFirst().orElseThrow();
    }
}
