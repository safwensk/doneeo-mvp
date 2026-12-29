package com.doneeo.api;

import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import tools.jackson.databind.json.JsonMapper;
import static org.junit.jupiter.api.Assertions.*;

class WorkspaceRosterTest {
    private final JsonMapper json = new JsonMapper();

    @Test
    void noMatchingBeforePlanApprovalAndNoGuessIfCatalogueIsMissing() {
        var roster = new WorkspaceRoster(json, "", "jdbc:sqlite::memory:", "");
        var state = json.createObjectNode();
        assertEquals("plan_not_confirmed", roster.check(state, state).path("status").asText());
        state.put("planConfirmed", true).put("requirementReady", true);
        assertEquals("catalogue_unavailable", roster.check(state, state).path("status").asText());
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "DONEEO_ROSTER_TEST_FILE", matches = ".+")
    void confirmedSampleReachesTheReadOnlyCatalogue() {
        var test = json.readTree(Path.of(System.getenv("DONEEO_ROSTER_TEST_FILE")).toFile());
        var roster = new WorkspaceRoster(json, System.getenv("DONEEO_ROSTER_PYTHON"),
                "jdbc:sqlite:" + System.getenv("DONEEO_ROSTER_TEST_DB") + "?foreign_keys=on",
                System.getenv("DONEEO_ROSTER_SCRIPT"));
        var result = roster.check(test, json.createObjectNode());
        assertTrue(result.path("optionCount").asInt() > 0, result::toString);
        assertEquals(3, result.size());
        assertFalse(result.has("workers"));
        assertFalse(result.has("locations"));
    }
}
