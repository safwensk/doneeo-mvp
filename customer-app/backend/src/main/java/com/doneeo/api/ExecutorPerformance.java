package com.doneeo.api;

import java.time.DateTimeException;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.List;

public record ExecutorPerformance(int completedJobs, Integer reviewCount, Double averageRating,
                                  long earnedThisWeekCents, long earnedTotalCents, int undatedCompletedJobs,
                                  String timeZone, String weekStart, Totals sample) {
    public record Totals(int completedJobs, long earnedThisWeekCents, long earnedTotalCents, int undatedCompletedJobs) {}

    private static final ZoneId DEFAULT_ZONE = ZoneId.of("America/Toronto");
    private static final Totals EMPTY_TOTALS = new Totals(0, 0, 0, 0);

    static ExecutorPerformance summarize(List<ExecutorJobs.Job> jobs, ExecutorProfiles.Profile profile,
                                         boolean demoEnabled, Instant now) {
        ZoneId zone = profileZone(profile);
        var monday = now.atZone(zone).toLocalDate().with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        long weekStart = monday.atStartOfDay(zone).toInstant().toEpochMilli();
        long upperBound = now.toEpochMilli();
        Totals actual = totals(jobs, false, weekStart, upperBound);
        Totals sample = demoEnabled ? totals(jobs, true, weekStart, upperBound) : EMPTY_TOTALS;
        // Customer ratings and payment transfers are not tracked against worker accounts yet.
        return new ExecutorPerformance(actual.completedJobs(), null, null, actual.earnedThisWeekCents(),
                actual.earnedTotalCents(), actual.undatedCompletedJobs(), zone.getId(), monday.toString(), sample);
    }

    private static Totals totals(List<ExecutorJobs.Job> jobs, boolean sample, long weekStart, long now) {
        int completed = 0;
        int undated = 0;
        long allTime = 0;
        long thisWeek = 0;
        for (var job : jobs) {
            if (!"COMPLETED".equals(job.status()) || job.plan().demo() != sample) continue;
            completed++;
            long earnings = (long) job.plan().workPay() + job.plan().equipmentPay();
            allTime += earnings;
            Long completedAt = job.completedAt();
            if (completedAt == null) {
                undated++;
            } else if (completedAt >= weekStart && completedAt <= now) {
                thisWeek += earnings;
            }
        }
        return new Totals(completed, thisWeek, allTime, undated);
    }

    private static ZoneId profileZone(ExecutorProfiles.Profile profile) {
        if (profile == null || profile.timeZone() == null) return DEFAULT_ZONE;
        try {
            return ZoneId.of(profile.timeZone());
        } catch (DateTimeException ignored) {
            return DEFAULT_ZONE;
        }
    }
}
