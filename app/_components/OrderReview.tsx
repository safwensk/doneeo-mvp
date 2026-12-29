import { useEffect, useRef } from "react";
import type { PlanOption } from "../_domain/plan-types";
import { formatPlanDuration } from "../_domain/schedule-format";
import type { PlannerAnalysis } from "../../lib/planner";

type OrderReviewProps = {
  analysis: Pick<PlannerAnalysis, "tasks" | "taskBlocks">;
  team: Pick<PlanOption, "name" | "price" | "duration" | "teamFormation" | "breakdown" | "customerParticipation" | "equipmentRows" | "timing">;
  stops: ReadonlyArray<{ location: string }>;
  requestedSchedule: string;
  completionDeadline: string;
  protectionCost: number;
  finalTotal: number;
  processing: boolean;
  notification: string;
  error: string;
  onBack: () => void;
  onPay: () => void | Promise<void>;
  quoteRequesting: boolean;
  quoteValidUntil?: string;
  catalogueCheck?: { status: string; optionCount: number; requiresApproval?: boolean };
  refreshQuote: () => void;
  onRestart: () => void;
};

const dollars = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", minimumFractionDigits: 0, maximumFractionDigits: 2 });

function availabilitySummary(check: NonNullable<OrderReviewProps["catalogueCheck"]>) {
  if (check.optionCount > 0) {
    return check.optionCount + (check.optionCount === 1 ? " possible team" : " possible teams")
      + " for this plan in the Montréal test database."
      + (check.requiresApproval ? " Equipment approval is needed." : "") + " No reservation has been made.";
  }
  switch (check.status) {
    case "schedule_needs_review": return "A future date and exact time for each visit are needed to check calendars.";
    case "unresolved_location": return "A stop could not be located in the Montréal test area.";
    case "no_complete_roster": return "No complete team with the required availability and equipment was found.";
    case "travel_time_needs_review": return "Confirm the travel time before checking team availability.";
    case "unclassified_skill_or_trade": return "The required qualifications need review before matching.";
    default: return "Team and equipment availability could not be verified for this preview.";
  }
}

export function OrderReview({
  analysis, team, stops, requestedSchedule, completionDeadline, protectionCost, finalTotal,
  processing, notification, error, onBack, onPay, onRestart, quoteRequesting, quoteValidUntil, catalogueCheck, refreshQuote,
}: OrderReviewProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const tasks = analysis.taskBlocks?.length ? analysis.taskBlocks.map(block => block.title) : analysis.tasks;
  const suppliedEquipment = team.equipmentRows.filter(row => row.source === "Customer");
  const rentedOrPurchased = team.equipmentRows.filter(row => row.source === "Rental" || row.source === "Purchase");

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);
  return (
    <section className="order-review" aria-labelledby="order-review-title">
      <header className="order-review-header">
        <button type="button" className="order-review-back" onClick={onBack} disabled={processing}>
          <span aria-hidden="true">←</span> Back to team options
        </button>
        <h2 id="order-review-title" tabIndex={-1} ref={heading}>Review your order</h2>
        <p>Check your team, schedule, and total before continuing.</p>
      </header>

      <div className="order-review-layout">
        <section className="order-review-card order-review-overview" aria-label="Job and schedule">
          <div className="order-review-selected">
            <div>
              <span className="order-review-label">Selected team</span>
              <h3>{team.name}</h3>
            </div>
            {team.teamFormation.length > 0 && (
              <span className="order-review-team-size">{team.teamFormation.length} {team.teamFormation.length === 1 ? "person" : "people"}</span>
            )}
          </div>

          {tasks.length > 0 && (
            <div className="order-review-section">
              <h3>What’s included</h3>
              <ol className="order-review-tasks">
                {tasks.map((task, index) => <li key={`${index}-${task}`}>{task}</li>)}
              </ol>
            </div>
          )}
          {team.customerParticipation && (
            <div className="order-review-section">
              <h3>Your part in the job</h3>
              <p className="mt-2 text-sm text-muted-r">{team.customerParticipation}</p>
            </div>
          )}
          {suppliedEquipment.length > 0 && (
            <div className="order-review-section">
              <h3>Equipment and supplies you’ll provide</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-r">
                {suppliedEquipment.map(row => <li key={row.id}>{row.name}</li>)}
              </ul>
            </div>
          )}
          {rentedOrPurchased.length > 0 && (
            <div className="order-review-section">
              <h3>Equipment and purchases included</h3>
              <p>Approving this order covers the listed amounts. Doneeo handles sourcing, pickup, and returns.</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-r">
                {rentedOrPurchased.map(row => <li key={row.id}>{row.name} · {row.source === "Purchase" ? "up to " : ""}{dollars.format(row.cost)}</li>)}
              </ul>
            </div>
          )}

          <div className="order-review-section">
            <h3>Schedule</h3>
            <dl className="order-review-rows">
              <div><dt>Requested schedule</dt><dd>{requestedSchedule}</dd></div>
              <div><dt>Completion deadline</dt><dd>{completionDeadline}</dd></div>
              <div><dt>Estimated duration</dt><dd>{formatPlanDuration(team.duration)}</dd></div>
              {team.timing?.preparationMinutes ? <div><dt>Preparation before service</dt><dd>{team.timing.preparationMinutes} min{team.timing.preparationStart ? " · estimated start " + team.timing.preparationStart : ""}</dd></div> : null}
              {team.timing?.rentalReturnMinutes ? <div><dt>Rental return after service</dt><dd>{team.timing.rentalReturnMinutes} min</dd></div> : null}
            </dl>
            {team.timing && <p>Provider availability{team.timing.equipmentNeedsConfirmation ? " and equipment availability" : ""} still need confirmation.</p>}
          </div>
        </section>

        <aside className="order-review-card order-review-summary" aria-label="Order estimate">
          <h3>Order estimate</h3>
          <dl className="order-review-rows">
            <div><dt>Selected service</dt><dd>{dollars.format(team.price)}</dd></div>
            <div><dt>Service protection</dt><dd>{dollars.format(protectionCost)}</dd></div>
          </dl>
          {team.breakdown.length > 0 && (
            <details className="order-review-costs">
              <summary>Price breakdown</summary>
              <ul>{team.breakdown.map(line => <li key={line}>{line}</li>)}</ul>
            </details>
          )}
          <div className="order-review-total">
            <span>Estimated total</span>
            <strong>{dollars.format(finalTotal)} <small>CAD</small></strong>
          </div>
          {catalogueCheck && <p role="status" className="order-review-status">
            <strong>Simulated availability</strong><br />{availabilitySummary(catalogueCheck)}
          </p>}
          {notification && <p role="status" className="order-review-status">{notification}</p>}
          {error && <p role="alert" className="order-review-error">{error}</p>}
          {quoteValidUntil && <p className="order-review-demo">Estimate valid until {new Date(quoteValidUntil).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" })}.</p>}
          <button type="button" className="order-review-pay" onClick={quoteValidUntil ? onPay : refreshQuote} disabled={processing || quoteRequesting}>
            {processing ? "Approving preview order…" : quoteRequesting ? "Checking estimate…" : quoteValidUntil ? "Approve preview order" : "Refresh estimate"}
            <span aria-hidden="true">→</span>
          </button>
          <p className="order-review-demo">Payment and dispatch are simulated in this demo.</p>
        </aside>

        {(team.teamFormation.length > 0 || stops.length > 0) && (
          <details className="order-review-card order-review-details">
            <summary>Team and route details</summary>
            <div className="order-review-details-content">
              {team.teamFormation.length > 0 && (
                <div>
                  <h3>Team members</h3>
                  <ul className="order-review-people">
                    {team.teamFormation.map((member, index) => (
                      <li key={`${index}-${member.name}`}><strong>{member.name}</strong><span>{member.role}</span></li>
                    ))}
                  </ul>
                </div>
              )}
              {stops.length > 0 && (
                <div>
                  <h3>{stops.length === 1 ? "Service location" : "Route stops"}</h3>
                  <ol className="order-review-tasks">
                    {stops.map((stop, index) => <li key={`${index}-${stop.location}`}>{stop.location}</li>)}
                  </ol>
                </div>
              )}
            </div>
          </details>
        )}

      </div>
      <button type="button" className="order-review-restart" onClick={onRestart} disabled={processing}>Plan another job</button>
    </section>
  );
}
