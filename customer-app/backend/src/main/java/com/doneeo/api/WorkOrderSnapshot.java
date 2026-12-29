package com.doneeo.api;

import java.util.function.Function;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/** Operational details selected at checkout. Keep customer answers and payment data out of this projection. */
final class WorkOrderSnapshot {
    private static final int MAX_ROWS = 150;
    private static final int MAX_TEXT = 1200;

    private final ObjectMapper json;

    WorkOrderSnapshot(ObjectMapper json) {
        this.json = json;
    }

    ObjectNode fromCheckout(JsonNode payload) {
        ObjectNode snapshot = json.createObjectNode();
        snapshot.put("version", 2);
        snapshot.put("executionStatus", "assignment_pending");
        putScalar(snapshot, "quoteId", payload.path("quote_id"));
        putScalar(snapshot, "requirementContractRef", payload.path("requirement_contract_ref"));
        putScalar(snapshot, "schedule", payload.path("schedule_text"));
        putScalar(snapshot, "estimatedMinutes", payload.path("estimated_duration_min"));
        putScalar(snapshot, "vehicle", payload.path("vehicle_type"));
        putScalar(snapshot, "teamSize", payload.path("team_size"));
        JsonNode plan = payload.path("work_plan");
        putScalar(snapshot, "participation", plan.path("customer_participation"));

        JsonNode route = payload.path("route_plan");
        ObjectNode routeData = fields(route, "pickup", "destination", "status", "deadline");
        routeData.set("stops", rows(route.path("stops"), this::stop));
        snapshot.set("route", routeData);
        JsonNode proposal = plan.path("proposed_team");
        ObjectNode team = fields(proposal, "name", "sample");
        team.set("members", rows(proposal.path("members"), member -> fields(member, "name", "role")));
        team.set("assignments", rows(proposal.path("assignments"), group -> fields(group,
                "title", "executors", "tasks", "handoff", "arrival", "departure", "handoffAfterTask")));
        snapshot.set("proposedTeam", team);
        snapshot.set("tasks", rows(plan.path("tasks"), task -> fields(task,
                "sequence", "title", "qualification", "minimumCrew", "likelyMinutes", "completionGate", "assignedRole")));
        snapshot.set("timeline", rows(plan.path("timeline"), step -> fields(step,
                "sequence", "taskSequence", "title", "description", "minutes", "qualification", "isGate")));

        JsonNode pricing = payload.path("pricing");
        ObjectNode charges = fields(pricing, "currency", "total");
        charges.set("breakdown", texts(pricing.path("breakdown")));
        snapshot.set("pricing", charges);
        snapshot.set("equipment", rows(payload.path("equipment_plan").path("items"), item -> fields(item,
                "id", "name", "quantity", "source", "cost", "availability", "customerSupplied", "approved")));
        return snapshot;
    }

    private ObjectNode stop(JsonNode stop) {
        ObjectNode row = fields(stop, "location", "contactName");
        if (stop.isTextual()) putScalar(row, "location", stop);
        row.set("access", fields(stop.path("access"), "floor", "elevator", "vehicle_access"));
        row.set("actions", texts(stop.path("actions")));
        return row;
    }

    private ObjectNode fields(JsonNode input, String... keys) {
        ObjectNode result = json.createObjectNode();
        for (String key : keys) putScalar(result, key, input.path(key));
        return result;
    }

    private static void putScalar(ObjectNode output, String key, JsonNode input) {
        if (input.isTextual()) {
            output.put(key, boundedText(input));
        } else if (input.isBoolean() || input.isNumber()) {
            output.set(key, input);
        }
    }

    private ArrayNode rows(JsonNode input, Function<JsonNode, ObjectNode> mapper) {
        ArrayNode result = json.createArrayNode();
        if (!input.isArray()) return result;
        for (int index = 0; index < Math.min(input.size(), MAX_ROWS); index++) {
            result.add(mapper.apply(input.path(index)));
        }
        return result;
    }

    private ArrayNode texts(JsonNode input) {
        ArrayNode result = json.createArrayNode();
        if (!input.isArray()) return result;
        for (int index = 0; index < Math.min(input.size(), MAX_ROWS); index++) {
            JsonNode value = input.path(index);
            if (value.isTextual()) result.add(boundedText(value));
        }
        return result;
    }

    private static String boundedText(JsonNode value) {
        String text = value.asText().strip();
        return text.substring(0, Math.min(text.length(), MAX_TEXT));
    }
}
