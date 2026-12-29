package com.doneeo.api;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** The customer can drive only an explicitly simulated assignment through these checkpoints. */
final class PreviewOrderExecution {
    private static final List<String> PHASES = List.of("accept", "preflight", "dispatch", "arrive");
    private static final List<String> STATUSES = List.of(
            "sample_accepted", "sample_ready", "sample_en_route", "sample_in_progress");

    private PreviewOrderExecution() {}

    static boolean advance(ObjectNode snapshot, JsonNode input) {
        requireSample(snapshot);
        if ("completed".equals(snapshot.path("executionStatus").asText())) return false;
        List<Integer> tasks = orderedTasks(snapshot);
        String phase = input.path("phase").asText();
        int current = PHASES.indexOf(snapshot.path("previewPhase").asText());
        if ("sample_replacement_required".equals(snapshot.path("executionStatus").asText())) {
            if ("decline".equals(phase)) return false;
            throw conflict("The selected sample team declined. A replacement requires customer approval.");
        }
        if ("decline".equals(phase)) {
            if (current >= 0) throw conflict("An accepted assignment requires a separate review before replacement.");
            snapshot.put("executionStatus", "sample_replacement_required");
            return true;
        }
        if ("verify_task".equals(phase)) {
            if (current != PHASES.size() - 1) throw conflict("Record preview arrival before verifying a task.");
            JsonNode submitted = input.path("taskSequence");
            if (!submitted.isIntegralNumber() || !submitted.canConvertToInt() || !tasks.contains(submitted.asInt())) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Use a task from the saved plan.");
            }
            ObjectNode verified = snapshot.withObjectProperty("previewVerifiedTasks");
            String task = submitted.asText();
            if (verified.has(task)) return false;
            if (tasks.indexOf(submitted.asInt()) != verified.size()) {
                throw conflict("Verify the current task before moving to the next one.");
            }
            verified.put(task, Instant.now().toString());
            return true;
        }

        int requested = PHASES.indexOf(phase);
        if (requested < 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a preview checkpoint.");
        if (requested <= current) return false;
        if (requested != current + 1) throw conflict("Finish the previous preview checkpoint first.");
        if ("preflight".equals(phase)) requireApprovedEquipment(snapshot);
        snapshot.put("previewPhase", phase);
        snapshot.put("executionStatus", STATUSES.get(requested));
        return true;
    }

    static boolean requireVerifiedForCompletion(ObjectNode snapshot) {
        requireSample(snapshot);
        if ("completed".equals(snapshot.path("executionStatus").asText())) return false;
        List<Integer> tasks = orderedTasks(snapshot);
        if (!"arrive".equals(snapshot.path("previewPhase").asText())
                || tasks.stream().anyMatch(task -> !snapshot.path("previewVerifiedTasks").has(Integer.toString(task)))) {
            throw conflict("Verify every task in the preview before closing this work order.");
        }
        return true;
    }

    private static void requireSample(ObjectNode snapshot) {
        JsonNode sample = snapshot.path("proposedTeam").path("sample");
        if (!sample.isBoolean() || !sample.asBoolean()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Doneeo verifies completion for live orders.");
        }
    }

    private static void requireApprovedEquipment(ObjectNode snapshot) {
        for (JsonNode item : snapshot.path("equipment")) {
            if (List.of("Rental", "Purchase").contains(item.path("source").asText())
                    && item.path("cost").asDouble() > 0 && !item.path("approved").asBoolean()) {
                throw conflict("Approve the equipment costs in the order before preview dispatch.");
            }
        }
    }

    private static List<Integer> orderedTasks(ObjectNode snapshot) {
        var tasks = new ArrayList<Integer>();
        for (JsonNode task : snapshot.path("tasks")) {
            JsonNode sequence = task.path("sequence");
            if (!sequence.isIntegralNumber() || sequence.asInt() != tasks.size() + 1) {
                throw conflict("The saved task sequence needs review before running this preview.");
            }
            tasks.add(sequence.asInt());
        }
        if (tasks.isEmpty()) throw conflict("Confirm a task plan before running this preview.");
        return tasks;
    }

    private static ResponseStatusException conflict(String message) {
        return new ResponseStatusException(HttpStatus.CONFLICT, message);
    }
}
