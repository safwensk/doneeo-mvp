"use client";

import { useEffect, useId, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from "react";
import { EXECUTOR_PORTRAITS, executorPool } from "../_domain/executor-pool";
import { assignmentCoversTask, equipmentRequiresApproval, setCustomerEquipmentSupply } from "../_domain/plan-options";
import type { Answers, PlanKey, PlanOption } from "../_domain/plan-types";
import { SAMPLE_TEAM_PROFILES, type SampleTeamProfile } from "../_domain/sample-team-profiles";
import { formatPlanDuration } from "../_domain/schedule-format";
import { Disclosure } from "./ui/Disclosure";

type Member = PlanOption["teamFormation"][number];
type TeamView = { key: PlanKey; memberName?: string; stepIndex?: number };

type TeamStep = {
  title: string;
  tasks: string[];
  members: Member[];
  installation: boolean;
  afterInstallation: boolean;
  handoff?: string;
};

const priceLabel = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 2 });
const teamFields = {
  price: "Estimated total",
  duration: "Estimated duration",
  crew: "Doneeo crew",
  people: "Proposed team members",
  strategy: "How the work is organized",
};
const profileColumns = [
  { key: "availability", label: "Availability" },
  { key: "experience", label: "Relevant experience" },
  { key: "reviews", label: "Customer rating and reviews" },
] as const;

const proposedPortraits: Record<string, string> = {
  "Alex M.": "/brand/team/proposed/alex.webp",
  "Julie R.": "/brand/team/proposed/julie.webp",
  "Samir K.": "/brand/team/proposed/samir.webp",
};

function Portrait({ name, proposed = false }: { name: string; proposed?: boolean }) {
  const photo = (proposed ? proposedPortraits[name] : undefined) || EXECUTOR_PORTRAITS[name];
  return photo ? <img className="order-team-portrait" src={photo} alt="" /> : (
    <span className="order-team-portrait" aria-hidden="true">{name.slice(0, 1)}</span>
  );
}

function MemberButton({ member, onOpen, selected }: { member: Member; onOpen: () => void; selected?: boolean }) {
  const role = SAMPLE_TEAM_PROFILES[member.name]?.headline ?? member.role;
  return (
    <button type="button" className="order-team-person" aria-label={`View profile for ${member.name}`}
      aria-pressed={selected} aria-controls={selected === undefined ? undefined : "order-team-profile"} onClick={onOpen}>
      <Portrait name={member.name} proposed />
      <span>
        <strong>{member.name}</strong>
        <small>{role}</small>
      </span>
      <span className="order-team-person-action" aria-hidden="true">{selected ? "✓" : "→"}</span>
    </button>
  );
}

function TeamComparison({ plans, chosen, recommended, onSelect, onOpen }: {
  plans: PlanOption[];
  chosen: PlanOption;
  recommended: PlanKey;
  onSelect: (key: PlanKey) => void;
  onOpen: (view: TeamView) => void;
}) {
  const comparing = plans.length > 1;
  const showProfileFacts = plans.some(plan => plan.comparison);
  return (
    <div className="order-team-comparison" data-option-count={plans.length} data-profile-facts={showProfileFacts}
      role="group" aria-label={comparing ? "Compare available teams" : "Available team option"}>
      {comparing && <div className="order-team-labels" aria-hidden="true">
        <span />
        <strong>{teamFields.price}</strong>
        <strong>{teamFields.duration}</strong>
        <strong>{teamFields.crew}</strong>
        <strong className="order-team-roster-label">{teamFields.people}</strong>
        {showProfileFacts && profileColumns.map(column => <strong key={column.key}>{column.label}</strong>)}
        <strong>{teamFields.strategy}</strong>
      </div>}
      {plans.map(plan => {
        const isSelected = chosen.key === plan.key;
        return (
          <article key={plan.key} className="order-team-option" data-selected={isSelected} aria-label={plan.name}>
            <div className="order-team-option-heading">
              <div className="order-team-option-name">
                {comparing && recommended === plan.key && <span className="order-team-recommended">Recommended</span>}
                <h3><button type="button" onClick={() => onOpen({ key: plan.key })}>{plan.name}</button></h3>
              </div>
              {comparing && <label className="order-team-select">
                <input type="radio" name="doneeo-team" checked={isSelected} onChange={() => onSelect(plan.key)} aria-label={`Choose ${plan.name}`} />
                <span>{isSelected ? "Selected team" : "Select team"}</span>
              </label>}
            </div>
            <div className="order-team-metric">
              <span className="order-team-field">{teamFields.price}</span>
              <strong className="order-team-price">${priceLabel.format(plan.price)} <span>CAD</span></strong>
            </div>
            <div className="order-team-metric"><span className="order-team-field">{teamFields.duration}</span><strong>{formatPlanDuration(plan.duration)}</strong></div>
            <div className="order-team-metric">
              <span className="order-team-field">{teamFields.crew}</span>
              <strong>{plan.teamFormation.length} {plan.teamFormation.length === 1 ? "person" : "people"}</strong>
            </div>
            <div className="order-team-people">
              <span className="order-team-field">{teamFields.people}</span>
              {plan.teamFormation.map(member => (
                <MemberButton key={member.name} member={member} onOpen={() => onOpen({ key: plan.key, memberName: member.name })} />
              ))}
              {!plan.teamFormation.length && <p className="order-team-note">Awaiting match</p>}
            </div>
            {showProfileFacts && profileColumns.map(column => (
              <div key={column.key} className="order-team-profile-fact">
                <span className="order-team-field">{column.label}</span>
                <strong>{plan.comparison?.[column.key] ?? "Pending match"}</strong>
              </div>
            ))}
            <div className="order-team-strategy">
              <span className="order-team-field">{teamFields.strategy}</span>
              <p>{plan.strategy}</p>
              {plan.customerParticipation && <p className="mt-1"><strong>Your part</strong> {plan.customerParticipation}</p>}
              <button type="button" className="order-team-link" aria-label={`View team details for ${plan.name}`} onClick={() => onOpen({ key: plan.key })}>View team details <span aria-hidden="true">→</span></button>
            </div>
          </article>
        );
      })}
    </div>
  );
}

export function EquipmentChoice({ row, setAnswers }: {
  row: PlanOption["equipmentRows"][number];
  setAnswers: Dispatch<SetStateAction<Answers>>;
}) {
  const [checking, setChecking] = useState(false);
  const needsApproval = equipmentRequiresApproval(row);

  if (!needsApproval && !row.customerSupplied) {
    return <strong className="mt-1 block text-xs text-brand-600-r">
      {row.source === "Provider" ? row.availability : "Customer supply confirmed"}
    </strong>;
  }

  const choiceClass = "rounded-lg-r border border-brand-200-r px-3 py-2 text-xs font-semibold text-brand-600-r hover:bg-brand-50-r";
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2">
      {needsApproval && <span className="text-xs text-muted-r">Review with order</span>}
      {row.customerSupplied && <strong className="text-xs text-brand-600-r">You’ll provide it</strong>}
      <button type="button" className={choiceClass}
        aria-label={row.customerSupplied ? `Undo customer supply for ${row.name}` : `I have it: ${row.name}`}
        onClick={() => {
          if (!row.customerSupplied) { setChecking(true); return; }
          setChecking(false);
          setAnswers(current => setCustomerEquipmentSupply(row.id, false, current));
        }}>
        {row.customerSupplied ? "Undo" : "I have it"}
      </button>
      {checking && !row.customerSupplied && <div className="grid gap-2 text-xs">
        <p>Can you provide the required quantity, in working condition and suitable for the job, at every stop where it’s needed?</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={choiceClass} onClick={() => {
            setChecking(false);
            setAnswers(current => setCustomerEquipmentSupply(row.id, true, current));
          }}>Yes, I can provide it</button>
          <button type="button" className={choiceClass} onClick={() => setChecking(false)}>Keep Doneeo supply</button>
        </div>
      </div>}
    </div>
  );
}

function OptionDetails({ plan, tasks, steps }: { plan: PlanOption; tasks: string[]; steps: TeamStep[] }) {
  return (
    <Disclosure summary="Price breakdown, equipment, and what’s included">
      <div className="order-team-facts">
        <div>
          <h3>Estimated price breakdown</h3>
          <ul>{plan.breakdown.map(line => <li key={line}>{line}</li>)}</ul>
          <p><strong>${priceLabel.format(plan.price)} CAD estimated total</strong></p>
        </div>
        <div>
          <h3>Equipment and sourcing</h3>
          <ul>{plan.equipmentRows.map(row => <li key={row.name}>{row.name} · {row.source}{row.cost ? ` · $${row.cost}` : " · included"}</li>)}</ul>
          <p>{plan.rentalLogistics}</p>
          {plan.timing?.preparationMinutes ? <p>{plan.timing.preparationMinutes} min estimated preparation before service.</p> : null}
          {plan.timing?.rentalReturnMinutes ? <p>{plan.timing.rentalReturnMinutes} min estimated rental return after service.</p> : null}
        </div>
        <div>
          <h3>What’s included</h3>
          <ul>{plan.inclusions.map(item => <li key={item}>{item}</li>)}</ul>
          <p>{plan.why}</p>
        </div>
        <div>
          <h3>Confirmed steps</h3>
          <ol className="order-team-task-list">{tasks.map((task, index) => <li key={`${index}-${task}`}>{task}</li>)}</ol>
          {steps.map((step, index) => step.handoff && <p key={index}>{step.handoff}</p>)}
        </div>
      </div>
    </Disclosure>
  );
}

function buildTeamSteps(plan: PlanOption, tasks: string[]): TeamStep[] {
  const assignments = tasks.map((_, index) => plan.serviceAssignments.find(assignment => assignmentCoversTask(assignment, index + 1)));
  const steps: TeamStep[] = [];

  for (let index = 0; index < tasks.length; index += 1) {
    const task = tasks[index];
    const assignment = assignments[index];
    const names = assignment?.executors.split(" + ") ?? [];
    const members = plan.teamFormation.filter(person => names.includes(person.name));
    const counts = task.match(/\b(\d+)\s+(box(?:es)?)\b/i);
    const installation = /\binstall\b/i.test(task) && /\btest\b/i.test(task);
    const carryingBoxes = counts && /\b(carry|move|transfer)\b/i.test(task);
    const afterInstallation = Boolean(carryingBoxes && steps.at(-1)?.installation);
    const pickupThenDelivery = /\bpick[\s-]*up\b/i.test(task) && /\bdeliver(?:y|ing)?\b/i.test(tasks[index + 1] ?? "")
      && Boolean(assignment) && assignment === assignments[index + 1] && assignment?.handoffAfterTask !== index + 1;
    const stepTasks = pickupThenDelivery ? [task, tasks[index + 1]] : [task];
    if (pickupThenDelivery) index += 1;

    let title = task;
    if (pickupThenDelivery) title = "Pickup & delivery";
    if (installation) title = "Install & test";
    if (carryingBoxes) title = `Carry ${counts[1]} ${counts[2]}`;

    const installer = installation && members.find(person => /install|assembly|mount/i.test(person.role));
    steps.push({
      title,
      tasks: stepTasks,
      members: installer ? [installer, ...members.filter(person => person !== installer)] : members,
      installation,
      afterInstallation,
      handoff: assignment?.handoffAfterTask === index + 1 ? assignment.handoff : undefined,
    });
  }
  return steps;
}

function CustomerReviews({ reviews, showAll = false }: { reviews: SampleTeamProfile["reviews"]; showAll?: boolean }) {
  const [expanded, setExpanded] = useState(showAll);
  const reviewList = useId();
  return (
    <section className="order-team-reviews">
      <h4>Customer reviews</h4>
      {reviews.length > 0 ? (
        <>
          <ul id={reviewList}>
            {(expanded ? reviews : reviews.slice(0, 1)).map(review => (
              <li key={review.author}>
                <span className="order-team-stars" role="img" aria-label={`${review.rating} out of 5 stars`}>
                  {"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)}
                </span>
                <blockquote>“{review.comment}”</blockquote>
                {expanded && <p className="order-team-note">{review.author} · Sample review</p>}
              </li>
            ))}
          </ul>
          {reviews.length > 1 && (
            <button type="button" className="order-team-link" aria-expanded={expanded} aria-controls={reviewList} onClick={() => setExpanded(open => !open)}>
              {expanded ? "Show fewer reviews" : `Read ${reviews.length} sample reviews`}
            </button>
          )}
        </>
      ) : <p className="order-team-note">No reviews to show yet.</p>}
    </section>
  );
}

function TeamProfile({ member, step, memberSteps, detailed, onViewFull, profileTitle }: {
  member: Member;
  step: TeamStep | undefined;
  memberSteps: TeamStep[];
  detailed: boolean;
  onViewFull: () => void;
  profileTitle: RefObject<HTMLHeadingElement | null>;
}) {
  const sample = SAMPLE_TEAM_PROFILES[member.name];
  const pool = executorPool.find(person => person.name === member.name);
  const [rating, completed] = member.rating.split(" · ");
  const jobCount = completed?.replace(/ jobs?$/, "");
  const equipment = (member.assets ?? pool?.assets ?? []).map(asset => asset === "ppe" ? "Protective equipment" : asset.replaceAll("_", " "));
  const skills = sample?.skills ?? equipment;
  const history = sample?.workHistory ?? [];

  return (
    <article className="order-team-profile" id="order-team-profile" aria-labelledby="order-team-profile-name">
      <header className="order-team-profile-header">
        <div className="order-team-profile-heading">
          {detailed ? <Portrait name={member.name} proposed /> : (
            <button type="button" className="order-team-portrait-button" aria-label={`View full profile for ${member.name}`} onClick={onViewFull}>
              <Portrait name={member.name} proposed />
            </button>
          )}
          <div>
            <h3 tabIndex={-1} ref={profileTitle} id="order-team-profile-name">{member.name}</h3>
            <p>{sample?.headline ?? member.role}{sample && ` · ${sample.serviceArea}`}</p>
            <p className="order-team-profile-metrics">
              <strong>{rating.replace(/\s*★$/, "")}{rating.endsWith("★") && <> <span className="order-team-rating-star" aria-hidden="true">★</span></>}</strong>
              {!!sample?.reviews.length && <span><strong>{sample.reviews.length}</strong> sample {sample.reviews.length === 1 ? "review" : "reviews"}</span>}
              {jobCount && <span><strong>{jobCount}</strong> completed jobs</span>}
            </p>
          </div>
        </div>
        {!detailed && <button type="button" className="order-team-secondary" onClick={onViewFull}>View full profile <span aria-hidden="true">→</span></button>}
      </header>
      <div className="order-team-profile-info">
        <div className="order-team-role">
          <h4>On your job</h4>
          {detailed && memberSteps.length > 1 ? (
            <ul>{memberSteps.map((stage, index) => <li key={index}>{stage.title}</li>)}</ul>
          ) : step ? <p>{step.tasks.join(". ").replace(/ at the installation address\.?$/i, "")}</p> : <p>{member.role}</p>}
        </div>
        <section className="order-team-verification">
          <h4>Skills and verification</h4>
          {sample ? (
            <p className="order-team-checked"><span aria-hidden="true">✓</span> Sample identity and credential checks</p>
          ) : <p>Verification details appear once available.</p>}
          {skills.length > 0 && <ul className="order-team-tags">{skills.map(skill => <li key={skill}>{skill}</li>)}</ul>}
        </section>
        {detailed && sample && equipment.length > 0 && (
          <section className="order-team-verification">
            <h4>Listed equipment</h4>
            <ul className="order-team-tags">{equipment.map(item => <li key={item}>{item}</li>)}</ul>
          </section>
        )}
      </div>
      <div className="order-team-profile-history">
        {detailed ? (
          <section className="order-team-work-history">
            <h4>Work history</h4>
            {history.length > 0 ? (
              <ul>{history.map(job => <li key={job.title}><strong>{job.title}</strong><p>{job.summary}</p></li>)}</ul>
            ) : <p className="order-team-note">No completed job records to show yet.</p>}
          </section>
        ) : (
          <section className="order-team-similar">
            <h4>Similar jobs completed</h4>
            {sample?.similarJobs.length ? (
              <ul>{sample.similarJobs.map(job => <li key={job}><span aria-hidden="true">✓</span>{job}</li>)}</ul>
            ) : <p className="order-team-note">No similar jobs to show yet.</p>}
          </section>
        )}
        <CustomerReviews reviews={sample?.reviews ?? []} showAll={detailed} />
      </div>
    </article>
  );
}

function ProposedTeam({ plan, tasks, view, onOpen, onSelect, isSelected, profileTitle }: {
  plan: PlanOption;
  tasks: string[];
  view: TeamView;
  onOpen: (view: TeamView) => void;
  onSelect: (key: PlanKey) => void;
  isSelected: boolean;
  profileTitle: RefObject<HTMLHeadingElement | null>;
}) {
  const steps = buildTeamSteps(plan, tasks);
  const featuredStep = steps.find(step => step.installation && step.members.length) ?? steps.find(step => step.members.length);
  const member = plan.teamFormation.find(person => person.name === view.memberName) ?? featuredStep?.members[0] ?? plan.teamFormation[0];
  const memberSteps = member ? steps.filter(step => step.members.includes(member)) : [];
  const clickedStep = view.stepIndex === undefined ? undefined : steps[view.stepIndex];
  const primaryStep = memberSteps.find(step => step.members[0] === member) ?? memberSteps[0];
  const activeStep = !view.memberName ? featuredStep
    : clickedStep && memberSteps.includes(clickedStep) ? clickedStep : primaryStep;
  const detailed = Boolean(view.memberName);
  const comparison = plan.comparison;
  return (
    <>
      <div className="order-team-detail-heading">
        <p>
          {plan.name} <span aria-hidden="true">·</span> {comparison ? "Sample profiles and availability" : "Sample profiles"}
          {!isSelected && <> <span aria-hidden="true">·</span> ${priceLabel.format(plan.price)} CAD estimate</>}
        </p>
        {isSelected ? <span className="order-team-chosen">Selected team</span>
          : <button type="button" className="order-team-secondary" onClick={() => onSelect(plan.key)}>Choose this team</button>}
      </div>
      {comparison && <dl className="order-team-detail-facts">
        {profileColumns.map(column => <div key={column.key}>
          <dt>{column.label}</dt>
          <dd>{comparison[column.key]}</dd>
        </div>)}
      </dl>}
      {plan.customerParticipation && <div className="order-team-customer-part">
        <h3>Your part in the job</h3>
        <p>{plan.customerParticipation}</p>
      </div>}
      <section className="order-team-sequence" aria-label="Who does what, in order">
        <h3>Who does what, in order</h3>
        <ol className="order-team-stages" data-length={steps.length}>
          {steps.map((step, index) => {
            const lead = step.members[0];
            return (
              <li key={`${index}-${step.title}`} data-active={step === activeStep}>
                {lead && !step.afterInstallation && (
                  <button type="button" className="order-team-portrait-button" tabIndex={-1} aria-label={`Open profile for ${lead.name}`}
                    onClick={() => onOpen({ key: plan.key, memberName: lead.name, stepIndex: index })}>
                    <Portrait name={lead.name} proposed />
                  </button>
                )}
                <div>
                  <strong>{step.title}</strong>
                  {step.afterInstallation && <p className="order-team-stage-note">{plan.serviceAssignments.length > 1 ? "In-home team · " : ""}After installation</p>}
                  <div className="order-team-step-members">
                    {step.members.map(person => (
                      <button type="button" key={person.name} className="order-team-link" aria-label={`View profile for ${person.name}`}
                        aria-pressed={detailed && step === activeStep && person.name === member?.name}
                        onClick={() => onOpen({ key: plan.key, memberName: person.name, stepIndex: index })}>
                        {person.name}
                      </button>
                    ))}
                  </div>
                  {!step.members.length && <p className="order-team-note">Awaiting match</p>}
                </div>
                {index < steps.length - 1 && <span className="order-team-stage-arrow" aria-hidden="true">→</span>}
              </li>
            );
          })}
        </ol>
        {plan.teamFormation.length > 0 && (
          <section className="order-team-roster" aria-label="Team members">
            <h4>Team members</h4>
            <div>
              {plan.teamFormation.map(person => (
                <MemberButton key={person.name} member={person} selected={detailed && person.name === member?.name}
                  onOpen={() => onOpen({ key: plan.key, memberName: person.name })} />
              ))}
            </div>
          </section>
        )}
      </section>
      {member && (
        <TeamProfile key={`${member.name}-${detailed}`} member={member} step={activeStep} memberSteps={memberSteps}
          detailed={detailed} profileTitle={profileTitle} onViewFull={() => onOpen({ key: plan.key, memberName: member.name })} />
      )}
      <OptionDetails plan={plan} tasks={tasks} steps={steps} />
    </>
  );
}

export function OrderTeams({ title, tasks, plans, chosen, recommended, finalTotal, travelAllowance, canContinue, onContinue, onSelect, onViewPlan, children }: {
  title: string;
  tasks: string[];
  plans: PlanOption[];
  chosen: PlanOption;
  recommended: PlanKey;
  finalTotal: number;
  travelAllowance: boolean;
  canContinue: boolean;
  onContinue: () => void;
  onSelect: (key: PlanKey) => void;
  onViewPlan: () => void;
  children: ReactNode;
}) {
  const [view, setView] = useState<TeamView | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const profileTitle = useRef<HTMLHeadingElement>(null);
  const focusTarget = useRef<"team" | "profile" | "equipment" | null>("team");
  const orderDetails = useRef<HTMLDivElement>(null);
  const viewedPlan = plans.find(plan => plan.key === view?.key);
  const viewingTeam = Boolean(viewedPlan);
  const comparing = plans.length > 1;
  const optionsHeading = comparing ? "Compare teams side by side" : "Your team option";
  const hasProfileFacts = plans.some(plan => plan.comparison);
  const comparisonIntro = hasProfileFacts
    ? "Sorted by estimated price. Compare availability, experience, and reviews."
    : "Sorted by estimated price. Compare timing and who will do the work.";

  const reviewEquipment = () => {
    const target = orderDetails.current?.querySelector<HTMLElement>("#order-team-resource-review");
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  };

  useEffect(() => {
    if (focusTarget.current === "equipment") reviewEquipment();
    if (focusTarget.current === "profile") profileTitle.current?.focus();
    if (focusTarget.current === "team") {
      heading.current?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    focusTarget.current = null;
  }, [view]);

  const open = (next: TeamView | null, target: "team" | "profile" | "equipment" = next?.memberName ? "profile" : "team") => {
    focusTarget.current = target;
    setView(next);
  };

  return (
    <section className="order-team-workspace" data-view={viewingTeam ? "team" : "comparison"} aria-labelledby="order-teams-heading">
      <div className="order-team-layout">
        <aside className="order-team-sidebar" aria-label="Your order progress">
          <div className="order-team-order-title">
            <strong>Your order</strong>
            <p>{title}</p>
          </div>
          <ol>
            <li><span aria-hidden="true">✓</span> Job plan confirmed</li>
            <li aria-current="step"><span aria-hidden="true" /> {comparing ? "Compare teams" : "Team option"}</li>
            <li><span aria-hidden="true" /> Review order</li>
            <li><span aria-hidden="true" /> Track progress</li>
          </ol>
          <button type="button" className="order-team-link" onClick={onViewPlan}>View confirmed plan</button>
        </aside>
        <div className="order-team-content">
          {viewingTeam && <button type="button" className="order-team-link order-team-back" onClick={() => open(null)}>{comparing ? "← Compare all teams" : "← Back to your option"}</button>}
          <h2 tabIndex={-1} ref={heading} id="order-teams-heading">{viewingTeam ? "Meet your proposed team" : optionsHeading}</h2>
          {viewedPlan && view ? (
            <ProposedTeam plan={viewedPlan} tasks={tasks} view={view} isSelected={viewedPlan.key === chosen.key} onOpen={open} onSelect={onSelect} profileTitle={profileTitle} />
          ) : (
            <>
              <div className="order-team-comparison-intro">
                <p>{comparing ? `Every option covers your confirmed plan. ${comparisonIntro}` : "This option covers your confirmed plan."}</p>
                <span className="order-team-note">{hasProfileFacts ? "Sample profiles, availability, and estimates" : "Sample profiles and estimates"}</span>
              </div>
              <TeamComparison plans={plans} chosen={chosen} recommended={recommended} onSelect={onSelect} onOpen={open} />
              {travelAllowance && <p className="order-team-note">Travel includes a planning allowance. Exact travel time and cost are confirmed before dispatch.</p>}
              <div className="order-team-order-details" ref={orderDetails}>{children}</div>
            </>
          )}
        </div>
      </div>
      <footer className="order-team-footer">
        <div className="order-team-footer-selection"><span>Selected team</span><strong>{chosen.name}</strong></div>
        <div className="order-team-footer-estimate" aria-live="polite">
          <span>Estimated total</span><strong>${priceLabel.format(finalTotal)} <small>CAD</small></strong>
        </div>
        {canContinue ? (
          <button type="button" className="order-team-continue" onClick={onContinue}>Continue to order review</button>
        ) : (
          <button type="button" className="order-team-continue" onClick={() => {
            if (viewingTeam) open(null, "equipment");
            else reviewEquipment();
          }}>Review required equipment</button>
        )}
      </footer>
    </section>
  );
}
