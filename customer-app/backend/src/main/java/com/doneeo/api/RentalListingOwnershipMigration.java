package com.doneeo.api;

import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import javax.sql.DataSource;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.stereotype.Component;

@Component
@DependsOnDatabaseInitialization
class RentalListingOwnershipMigration implements InitializingBean {
    private final DataSource dataSource;

    RentalListingOwnershipMigration(DataSource dataSource) {
        this.dataSource = dataSource;
    }

    @Override
    public void afterPropertiesSet() throws SQLException {
        try (var connection = dataSource.getConnection()) {
            if ("SQLite".equals(connection.getMetaData().getDatabaseProductName())) migrate(connection);
        }
    }

    static void migrate(Connection connection) throws SQLException {
        try (var statement = connection.createStatement()) {
            if (!hasLegacyOwnerReference(statement)) return;
            if (!connection.getAutoCommit()) throw new SQLException("Rental listing migration requires its own transaction.");

            // SQLite requires rebuilding a table to change a foreign key. Keep the referencing booking rows intact.
            boolean restoreForeignKeys;
            try (var row = statement.executeQuery("PRAGMA foreign_keys")) {
                restoreForeignKeys = row.next() && row.getInt(1) != 0;
            }
            statement.execute("PRAGMA foreign_keys=OFF");
            try {
                statement.execute("BEGIN IMMEDIATE");
                try {
                    if (hasLegacyOwnerReference(statement)) rebuildListings(statement);
                    statement.execute("COMMIT");
                } catch (SQLException | RuntimeException error) {
                    try {
                        statement.execute("ROLLBACK");
                    } catch (SQLException rollbackError) {
                        error.addSuppressed(rollbackError);
                    }
                    throw error;
                }
            } finally {
                if (restoreForeignKeys) statement.execute("PRAGMA foreign_keys=ON");
            }
        }
    }

    private static boolean hasLegacyOwnerReference(Statement statement) throws SQLException {
        try (var keys = statement.executeQuery("PRAGMA foreign_key_list(rental_listings)")) {
            while (keys.next()) {
                if ("owner_account_id".equals(keys.getString("from")) && "executor_profiles".equals(keys.getString("table"))) {
                    return true;
                }
            }
            return false;
        }
    }

    private static void rebuildListings(Statement statement) throws SQLException {
        String definition;
        try (var table = statement.executeQuery("SELECT sql FROM sqlite_schema WHERE type='table' AND name='rental_listings'")) {
            if (!table.next()) throw new SQLException("Missing rental listings table.");
            String sql = table.getString(1);
            definition = sql.substring(sql.indexOf('('));
        }
        String legacyReference = "owner_account_id VARCHAR(36) REFERENCES executor_profiles(account_id)";
        if (!definition.contains(legacyReference)) throw new SQLException("Unrecognized rental listings schema.");

        var relatedDefinitions = new ArrayList<String>();
        try (var rows = statement.executeQuery("""
                SELECT sql FROM sqlite_schema WHERE tbl_name='rental_listings'
                AND type IN ('index','trigger') AND sql IS NOT NULL
                """)) {
            while (rows.next()) relatedDefinitions.add(rows.getString(1));
        }
        statement.execute("CREATE TABLE rental_listings_new "
                + definition.replace(legacyReference, "owner_account_id VARCHAR(36) REFERENCES customer_accounts(id)"));
        statement.executeUpdate("INSERT INTO rental_listings_new SELECT * FROM rental_listings");
        statement.execute("DROP TABLE rental_listings");
        statement.execute("ALTER TABLE rental_listings_new RENAME TO rental_listings");
        for (String sql : relatedDefinitions) statement.execute(sql);
        requireValidReferences(statement, "rental_listings");
        requireValidReferences(statement, "rental_bookings");
    }

    private static void requireValidReferences(Statement statement, String table) throws SQLException {
        try (var violation = statement.executeQuery("PRAGMA foreign_key_check(" + table + ")")) {
            if (violation.next()) throw new SQLException("Invalid rental inventory references after migration in " + table + ".");
        }
    }
}
