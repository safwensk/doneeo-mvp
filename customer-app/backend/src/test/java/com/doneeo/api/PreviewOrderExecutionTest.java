package com.doneeo.api;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

class PreviewOrderExecutionTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Test
    void verifiesEachTaskInOrderAndReplaysCheckpoints() {
        ObjectNode snapshot = order(true);
        assertEquals(HttpStatus.CONFLICT, assertThrows(ResponseStatusException.class,
                () -> PreviewOrderExecution.advance(snapshot, phase("arrive"))).getStatusCode());
        for (String phase : java.util.List.of("accept", "preflight", "dispatch", "arrive")) {
            assertTrue(PreviewOrderExecution.advance(snapshot, phase(phase)));
            assertFalse(PreviewOrderExecution.advance(snapshot, phase(phase)));
        }
        assertThrows(ResponseStatusException.class, () -> PreviewOrderExecution.advance(snapshot, task(2)));
        assertTrue(PreviewOrderExecution.advance(snapshot, task(1)));
        assertFalse(PreviewOrderExecution.advance(snapshot, task(1)));
        assertThrows(ResponseStatusException.class, () -> PreviewOrderExecution.requireVerifiedForCompletion(snapshot));
        assertTrue(PreviewOrderExecution.advance(snapshot, task(2)));
        assertTrue(PreviewOrderExecution.requireVerifiedForCompletion(snapshot));
        snapshot.put("executionStatus", "completed");
        assertFalse(PreviewOrderExecution.requireVerifiedForCompletion(snapshot));
        assertFalse(PreviewOrderExecution.advance(snapshot, phase("preflight")));
        assertEquals("completed", snapshot.path("executionStatus").asText());
    }

    @Test
    void paidEquipmentApprovalIsRequiredBeforePreviewDispatch() {
        ObjectNode snapshot = order(true);
        var equipment = snapshot.putArray("equipment").addObject().put("source", "Purchase").put("cost", 30);
        assertTrue(PreviewOrderExecution.advance(snapshot, phase("accept")));
        assertThrows(ResponseStatusException.class, () -> PreviewOrderExecution.advance(snapshot, phase("preflight")));
        assertEquals("accept", snapshot.path("previewPhase").asText());
        equipment.put("approved", true);
        assertTrue(PreviewOrderExecution.advance(snapshot, phase("preflight")));
    }

    @Test
    void aDeclinedNamedTeamRequiresReplacementApproval() {
        ObjectNode snapshot = order(true);
        assertTrue(PreviewOrderExecution.advance(snapshot, phase("decline")));
        assertFalse(PreviewOrderExecution.advance(snapshot, phase("decline")));
        assertEquals("sample_replacement_required", snapshot.path("executionStatus").asText());
        assertEquals(HttpStatus.CONFLICT, assertThrows(ResponseStatusException.class,
                () -> PreviewOrderExecution.advance(snapshot, phase("accept"))).getStatusCode());
    }

    @Test
    void customerSimulationHasNoAuthorityOverLiveOrders() {
        ObjectNode snapshot = order(false);
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                () -> PreviewOrderExecution.advance(snapshot, phase("accept"))).getStatusCode());
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                () -> PreviewOrderExecution.requireVerifiedForCompletion(snapshot)).getStatusCode());
        assertEquals("assignment_pending", snapshot.path("executionStatus").asText());
    }

    private static ObjectNode order(boolean sample) {
        var order = JSON.createObjectNode().put("executionStatus", "assignment_pending");
        order.putObject("proposedTeam").put("sample", sample);
        var tasks = order.putArray("tasks");
        tasks.addObject().put("sequence", 1);
        tasks.addObject().put("sequence", 2);
        return order;
    }

    private static ObjectNode phase(String phase) {
        return JSON.createObjectNode().put("phase", phase);
    }

    private static ObjectNode task(int sequence) {
        return phase("verify_task").put("taskSequence", sequence);
    }
}
