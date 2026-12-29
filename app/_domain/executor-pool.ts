import type { PlannerAnalysis } from "../../lib/planner";

export const EXECUTOR_PORTRAITS: Record<string, string> = {
  "Alex M.": "/brand/team/alex.png",
  "Samir K.": "/brand/team/samir.png",
  "Maya T.": "/brand/team/maya.png",
  "Julie R.": "/brand/team/julie.png",
  "Nadia B.": "/brand/team/nadia.png",
};

export const executorPool = [
  { name: "Nadia B.", expertise: "Residential cleaning", rating: "4.9 ★ · 184 jobs", assets: ["toolkit", "ppe", "transport", "vacuum", "mop", "microfiber"] },
  { name: "Alex M.", expertise: "Moving lead & driver", rating: "4.8 ★ · 126 jobs", assets: ["vehicle", "straps", "blankets", "screen_case"] },
  { name: "Samir K.", expertise: "Heavy-item handling", rating: "4.9 ★ · 97 jobs", assets: ["straps", "dolly", "blankets", "ppe"] },
  { name: "Julie R.", expertise: "Appliance installation, assembly & mounting", rating: "4.9 ★ · 168 jobs", assets: ["drill", "level", "stud_finder"] },
  { name: "Omar T.", expertise: "Licensed plumbing professional", rating: "4.9 ★ · 142 jobs", assets: ["plumbing_tools", "leak_protection", "ppe"] },
  { name: "Sophie L.", expertise: "Licensed electrical professional", rating: "4.9 ★ · 119 jobs", assets: ["electrical_tools", "ladder", "ppe"] },
  { name: "Malik D.", expertise: "Painting & wall mounting", rating: "4.8 ★ · 156 jobs", assets: ["painting_tools", "drill", "stud_finder", "level", "ladder"] },
  { name: "Claire P.", expertise: "Organization & practical support", rating: "4.9 ★ · 203 jobs", assets: ["bins_labels", "transport", "ppe"] },
  { name: "André G.", expertise: "Lawn & garden care", rating: "4.8 ★ · 177 jobs", assets: ["mower", "trimmer", "garden_tools", "ppe"] },
];

// Demo identities are matched by role. Live providers and their calendars are checked at assignment.
export const SAMPLE_EXECUTOR_ALTERNATIVES: Readonly<Record<string, readonly [string, string]>> = {
  "Nadia B.": ["Émilie C.", "Amina H."],
  "Alex M.": ["Marc V.", "David P."],
  "Samir K.": ["Étienne L.", "Karim A."],
  "Julie R.": ["Amélie D.", "Mélanie S."],
  "Omar T.": ["Youssef N.", "Luc B."],
  "Sophie L.": ["Camille R.", "Sarah K."],
  "Malik D.": ["Chloé M.", "Mathieu E."],
  "Claire P.": ["Éva G.", "Inès F."],
  "André G.": ["Gabriel T.", "Sonia V."],
  "Maya T.": ["Alexia N.", "Leila B."],
  "Sofia B.": ["Rania O.", "Jade H."],
  "Licensed gas appliance match": ["Gas appliance candidate B", "Gas appliance candidate C"],
  "Licensed trade match": ["Licensed trade candidate B", "Licensed trade candidate C"],
  "Qualified care match": ["Qualified care candidate B", "Qualified care candidate C"],
  "Specialist match": ["Specialist candidate B", "Specialist candidate C"],
};

type SampleRoster = 0 | 1 | 2;
const sampleAvailability: Record<SampleRoster, string> = {
  0: "Flexible around your window",
  1: "Requested window",
  2: "Requested window + backup slot",
};

type ExecutorTeamMember = {
  name: string;
  role: string;
  rating: string;
  assets: string[];
  sampleRoster?: SampleRoster;
};

// Sample provider quotes in CAD per paid hour. Providers without a specific
// sample rate use the market baseline for the required qualification.
const sampleHourlyRates: Readonly<Record<string, number>> = {
  "Alex M.": 52, "Marc V.": 56, "David P.": 50,
  "Samir K.": 44, "Étienne L.": 49, "Karim A.": 46,
  "Omar T.": 72, "Youssef N.": 76, "Luc B.": 68,
  "Sophie L.": 74, "Camille R.": 78, "Sarah K.": 70,
};

export function executorHourlyRate(member: ExecutorTeamMember, baseline: number) {
  return sampleHourlyRates[member.name] ?? baseline;
}

export type FormedExecutorTeam = {
  members: ExecutorTeamMember[];
  formationType: "Solo executor" | "Doneeo assembled team";
};

function samplePerformance(rating: string) {
  const match = /^(\d+(?:\.\d+)?) ★ · (\d+) jobs$/.exec(rating);
  return match ? { stars: Number(match[1]), jobs: Number(match[2]) } : undefined;
}

export function alternateExecutorTeam(team: FormedExecutorTeam, alternate: 1 | 2): FormedExecutorTeam {
  return {
    ...team,
    members: team.members.map(member => {
      const name = SAMPLE_EXECUTOR_ALTERNATIVES[member.name]?.[alternate - 1] ?? `${member.name} · Candidate ${alternate + 1}`;
      const performance = samplePerformance(member.rating);
      const stars = alternate === 1 ? 4.8 : 5;
      const jobs = performance && Math.round(performance.jobs * (alternate === 1 ? 1.5 : .8));
      const rating = jobs === undefined ? member.rating : `${stars.toFixed(1)} ★ · ${jobs} jobs`;
      const assets = member.name === "Alex M." && alternate === 2
        ? member.assets.filter(asset => asset !== "screen_case")
        : member.assets;
      return { ...member, name, rating, assets, sampleRoster: alternate };
    }),
  };
}

export function executorTeamComparison(team: FormedExecutorTeam) {
  const profiles = team.members.flatMap(member => samplePerformance(member.rating) ?? []);
  const totalJobs = profiles.reduce((total, profile) => total + profile.jobs, 0);
  const meanRating = profiles.reduce((total, profile) => total + profile.stars, 0) / profiles.length;
  const incomplete = profiles.length < team.members.length;
  const rosters = team.members.map(member => member.sampleRoster ?? 0);
  const sharedWindow = rosters.includes(1) ? 1 : rosters.includes(2) ? 2 : 0;
  return {
    availability: sampleAvailability[sharedWindow],
    experience: profiles.length ? `${totalJobs.toLocaleString("en-CA")} completed jobs${incomplete ? " · listed profiles" : ""}` : "Work history pending",
    reviews: profiles.length ? `${meanRating.toFixed(1)} / 5${incomplete ? " · listed profiles" : profiles.length > 1 ? " crew average" : ""}` : "Reviews pending",
  };
}

type Workstream = NonNullable<PlannerAnalysis["intelligence"]>["workstreams"][number];

export function formExecutorTeam(analysis: PlannerAnalysis, paidCrew: number, workstreams?: Workstream[]): FormedExecutorTeam {
  const [cleaner, driver, handler, installer, plumber, electrician, mountLead, organizer, gardener] = executorPool;
  const domains = new Set(workstreams?.map(stream => stream.domain) ?? analysis.intelligence?.domains?.map(domain => domain.id));
  const coordinationPhases = new Set(analysis.intelligence?.primitives.filter(phase => phase.coordinatedByDoneeo).map(phase => phase.id));
  if (coordinationPhases.size) {
    const fieldWork = (workstreams ?? analysis.intelligence!.workstreams).filter(stream => stream.phaseIds.some(id => !coordinationPhases.has(id)));
    for (const domain of domains) if (!fieldWork.some(stream => stream.domain === domain)) domains.delete(domain);
  }
  const requestedTrades = new Set(workstreams
    ? workstreams.flatMap(stream => stream.requiredTrades ?? [])
    : analysis.intelligence?.workstreams.flatMap(stream => stream.requiredTrades ?? []) ?? []);
  const drivingTransport = analysis.routeNodes.length > 1 && (workstreams
    ? workstreams.some(stream => stream.serviceGroup === "transport")
    : domains.has("transport_handling") || analysis.category === "moving");
  const transportOnly = workstreams?.every(stream => stream.serviceGroup === "transport");
  const answers = analysis.extractedAnswers;
  const careRequested = answers.personal_care === true || answers.medication === true || answers.cognitive === true;
  const requiredClass = ["specialist_only", "regulated_care_provider", "licensed_professional"].find(required =>
    workstreams?.some(stream => stream.qualification === required));
  const providerClass = workstreams ? requiredClass : careRequested ? "regulated_care_provider" : analysis.rulesGate?.providerClass;
  const licensed = providerClass === "licensed_professional"
    || !workstreams && (answers.regulated === true || answers.utilities === true)
    || workstreams?.some(stream => stream.qualification === "licensed_professional");
  const gasConnection = !transportOnly && domains.has("appliance_installation") &&
    /\b(?:gas|dual fuel)\b/i.test([analysis.sourceText, answers.range_energy_source, answers.range_connection_scope].join(" "));
  const applianceInstallerNeeded = domains.has("appliance_installation") && (!licensed || domains.has("electrical") && !gasConnection);
  const qualifications = [
    ...(requestedTrades.has("Electrical") || licensed && domains.has("electrical") ? [electrician] : []),
    ...(requestedTrades.has("Plumbing") || licensed && (domains.has("plumbing") || domains.has("appliance_installation") && !domains.has("electrical") && !gasConnection) ? [plumber] : []),
    ...(requestedTrades.has("Gas appliance service") || licensed && gasConnection ? [{ name: "Licensed gas appliance match", expertise: "Gas appliance service licence required", rating: "Credential check required", assets: [] }] : []),
    ...[...requestedTrades].filter(trade => !["Electrical", "Plumbing", "Gas appliance service"].includes(trade)).map(trade => ({
      name: `${trade} candidate`, expertise: `${trade} · ${licensed ? "licence required" : "trade qualification required"}`, rating: "Credential check required", assets: [],
    })),
  ];
  if (licensed && !qualifications.length) {
    qualifications.push({ name: "Licensed trade match", expertise: "Appropriate trade licence required", rating: "Credential check required", assets: [] });
  }
  if (providerClass === "regulated_care_provider" || providerClass === "specialist_only") {
    qualifications.push(providerClass === "regulated_care_provider"
      ? { name: "Qualified care match", expertise: "Regulated care credential required", rating: "Credential check required", assets: [] }
      : { name: "Specialist match", expertise: "Specialist eligibility required", rating: "Credential check required", assets: [] });
  }
  const leads = [
    ...(drivingTransport ? [driver] : []),
    ...qualifications,
    ...(applianceInstallerNeeded || domains.has("furniture_assembly") && !requestedTrades.has("Carpentry") ? [installer] : []),
    ...(domains.has("painting") || domains.has("mounting") && !domains.has("appliance_installation") && !domains.has("furniture_assembly") ? [mountLead] : []),
    ...(domains.has("transport_handling") && (!drivingTransport || paidCrew > 1) ? [handler] : []),
    ...(domains.has("cleaning") || !workstreams && analysis.category === "cleaning" ? [cleaner] : []),
    ...(domains.has("yard_garden") ? [gardener] : []),
    ...(domains.has("organization") || !qualifications.length && (domains.has("elder_support") || !workstreams && analysis.category === "elder_support") ? [organizer] : []),
    ...(!drivingTransport && !domains.has("transport_handling") && !workstreams && analysis.category === "moving" ? [handler] : []),
  ];
  const supplemental = domains.has("organization")
    ? { name: "Maya T.", expertise: "Light sorting & storage organization", rating: "4.8 ★ · 91 jobs", assets: [] }
    : domains.has("cleaning") || analysis.category === "cleaning"
      ? { name: "Sofia B.", expertise: "Residential cleaning & surface care", rating: "4.8 ★ · 105 jobs", assets: [] }
      : undefined;
  const primary = leads[0] ?? installer;
  const unique = Array.from(new Map([...leads, primary, ...(supplemental ? [supplemental] : []), handler, driver, organizer, installer, mountLead].map(person => [person.name, person])).values());
  const people = unique.slice(0, Math.max(paidCrew, new Set(leads.map(person => person.name)).size));
  const members = people.map((person, index) => ({ name: person.name, role: index === 0 ? "Lead · " + person.expertise : person.expertise, rating: person.rating, assets: person.assets }));
  return { members, formationType: members.length === 1 ? "Solo executor" as const : "Doneeo assembled team" as const };
}
