package com.doneeo.api;

import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

class ExecutorPerformanceTest {
    @Test
    void countsAgreedPayOnLocalCompletionDateAndKeepsSampleJobsSeparate() {
        var torontoWorker = new ExecutorProfiles.Profile("helper", "Toronto", "", "", "America/Toronto",
                List.of(), null, null);
        var jobs = List.of(
                job("COMPLETED", 12000, 500, false, "2026-03-09T04:00:00Z"), // Monday at midnight after daylight saving starts
                job("COMPLETED", 5000, 0, false, "2026-03-09T03:59:59Z"),
                job("COMPLETED", 700, 300, false, null),
                job("REVIEW", 8000, 100, false, null),
                job("OFFERED", 20000, 500, false, null),
                job("COMPLETED", 11000, 2500, true, "2026-03-09T04:10:00Z"));

        var now = Instant.parse("2026-03-09T04:30:00Z");
        var preview = ExecutorPerformance.summarize(jobs, torontoWorker, true, now);
        assertEquals("2026-03-09", preview.weekStart());
        assertEquals("America/Toronto", preview.timeZone());
        assertEquals(3, preview.completedJobs());
        assertEquals(1, preview.undatedCompletedJobs());
        assertEquals(18500, preview.earnedTotalCents());
        assertEquals(12500, preview.earnedThisWeekCents());
        assertEquals(13500, preview.sample().earnedThisWeekCents());
        assertEquals(1, preview.sample().completedJobs());
        assertNull(preview.reviewCount());
        assertNull(preview.averageRating());

        var live = ExecutorPerformance.summarize(jobs, torontoWorker, false, now);
        assertEquals(0, live.sample().completedJobs());
        assertEquals(preview.earnedTotalCents(), live.earnedTotalCents());
    }

    private static ExecutorJobs.Job job(String status, int workPay, int equipmentPay, boolean sample, String completedAt) {
        var plan = new ExecutorJobs.Plan("Test job", "", "", "", "", List.of(), List.of(), List.of(), List.of(),
                workPay, equipmentPay, "", sample);
        long scheduled = Instant.parse("2026-03-01T17:00:00Z").toEpochMilli();
        return new ExecutorJobs.Job(status, scheduled, scheduled + 1000, status, 0, false, plan,
                completedAt == null ? null : Instant.parse(completedAt).toEpochMilli());
    }
}
