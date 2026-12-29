import { alternateExecutorTeam, executorPool, SAMPLE_EXECUTOR_ALTERNATIVES } from "../app/_domain/executor-pool";
import type { ProposedTeamSnapshot } from "./work-orders";

const legacyIds = new Map([
  ["Alex M.", "alex"], ["Samir K.", "samir"], ["Maya T.", "maya"], ["Julie R.", "julie"], ["Nadia B.", "nadia"],
]);

const catalog = new Map(Object.keys(SAMPLE_EXECUTOR_ALTERNATIVES).flatMap(name => {
  const initialProfile = executorPool.find(profile => profile.name === name);
  const member = { name, role: initialProfile?.expertise ?? "", rating: initialProfile?.rating ?? "", assets: [] };
  const team = { members: [member], formationType: "Solo executor" as const };
  return [member, alternateExecutorTeam(team, 1).members[0], alternateExecutorTeam(team, 2).members[0]].map(profile => {
    const performance = /^(\d+(?:\.\d+)?) ★ · (\d+) jobs$/.exec(profile.rating);
    return [profile.name, {
      executorId: legacyIds.get(profile.name) ?? `sample:${profile.name}`,
      name: profile.name,
      rating: Number(performance?.[1] ?? 0),
      completedJobs: Number(performance?.[2] ?? 0),
    }] as const;
  });
}));

export function sampleAssignmentsFor(proposal: ProposedTeamSnapshot, teamSize: number) {
  if (proposal.sample !== true || !Array.isArray(proposal.members) || proposal.members.length !== teamSize
    || teamSize < 1 || teamSize > catalog.size) return null;

  const seen = new Set<string>();
  const assignments = [];
  for (const [index, member] of proposal.members.entries()) {
    const profile = member && catalog.get(member.name);
    const role = typeof member?.role === "string" ? member.role.trim() : "";
    if (!profile || seen.has(profile.executorId) || !role || role.length > 160) return null;
    seen.add(profile.executorId);
    assignments.push({ ...profile, role, isLead: index === 0 });
  }
  return assignments;
}
