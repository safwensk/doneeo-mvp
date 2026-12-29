import { useEffect, useRef, useState, type FormEvent } from "react";
import type { PlannerAnalysis, PlannerQuestion } from "../../lib/planner";
import { normalizeCustomerParticipationAnswer } from "@doneeo/customer-participation";
import { Button } from "./ui/Button";
import { Check, Send } from "lucide-react";
import { PhotoGallery, PhotoPicker, type JobPhotoPreview, type PhotoPickerProps } from "./PhotoPicker";

export type DiscussionMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
};

type Props = {
  request: string;
  setRequest: (request: string) => void;
  analysis: PlannerAnalysis | null;
  messages: DiscussionMessage[];
  question?: PlannerQuestion;
  busy: boolean;
  restoring: boolean;
  ready: boolean;
  blocked: boolean;
  error: string;
  photoPicker?: PhotoPickerProps;
  suggestedPhotoReply?: string;
  photos?: readonly JobPhotoPreview[];
  onRequest: () => Promise<boolean>;
  onAnswer: (question: PlannerQuestion, value: string | boolean) => Promise<boolean>;
  onReviewPlan: () => void;
  onNewRequest: () => void;
  onRecheck: () => Promise<void>;
};

// A separate pickup can change the travel order. Refer to the answer for the
// exact stop in this question, never to an inferred position in routeNodes.
function questionContext(analysis: PlannerAnalysis, question: PlannerQuestion) {
  const stop = /^(stop_\d+|route_handoff_\d+|second_pickup|pickup|delivery)_(.+)$/.exec(question.id);
  if (stop) {
    if (stop[2] === "address" || stop[2] === "location") return;
    const address = analysis.extractedAnswers[stop[1] + "_address"];
    return typeof address === "string" && address.trim() && !question.label.includes(address.trim()) && !question.help?.includes(address.trim())
      ? address.trim() : undefined;
  }
  if (/^(schedule|arrival_window|preferred_visits|frequency|deadline|access_service_date|scope_details|route_review|service_address)$/.test(question.id)) return;
  const tasks = analysis.taskBlocks ?? [];
  const task = tasks.find(block => block.id === question.taskBlockId);
  if (task && tasks.length > 1 && !question.label.includes(task.title)) return `Task ${task.sequence} · ${task.title}`;
}

export function ConversationScreen({
  request, setRequest, analysis, messages, question: activeQuestion, busy, restoring, ready,
  blocked, error, photoPicker, suggestedPhotoReply, photos, onRequest, onAnswer, onReviewPlan, onNewRequest, onRecheck,
}: Props) {
  const [answer, setAnswer] = useState("");
  const [pending, setPending] = useState("");
  const [inputError, setInputError] = useState("");
  const [clarifyingScope, setClarifyingScope] = useState(false);
  const inFlight = useRef(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const hasPlan = analysis !== null;
  const blockingIssues = analysis?.rulesGate?.issues.filter(issue => issue.severity === "block") ?? [];
  const canRecheckScope = blocked && blockingIssues.length === 1 && blockingIssues[0].code === "scope.unplanned_outcome";
  const scopeQuestion = canRecheckScope ? analysis?.questions.find(item => item.id === "scope_details") : undefined;
  const question = activeQuestion ?? (clarifyingScope ? scopeQuestion : undefined);
  const savedScopeDetails = question?.id === "scope_details" ? analysis?.extractedAnswers.scope_details : undefined;
  const taskBlocks = analysis?.taskBlocks ?? [];
  const participation = question?.id === "customer_help" || question?.id.startsWith("customer_help__");
  const booleanChoices = participation ? ["I can help", "Doneeo can handle it"] : ["Yes", "No"];
  const context = question && analysis ? questionContext(analysis, question) : undefined;
  const canType = !busy && !restoring && (!hasPlan || Boolean(question));
  const showPicker = canType && photoPicker;
  const savingPhotos = Boolean(photoPicker?.busy);
  const draft = hasPlan ? answer : request;
  const photoReply = suggestedPhotoReply?.trim();
  const canUsePhotoReply = Boolean(photoReply && question && (question.type === "choice"
    ? question.options?.includes(photoReply)
    : question.type === "boolean" ? /^(yes|no)$/i.test(photoReply) : photoReply.length >= 2 && photoReply.length <= 300));
  const busyMessage = !hasPlan ? "Reviewing your request…"
    : !question ? "Checking if your job plan is ready…"
      : "Checking your answer…";

  useEffect(() => {
    if (hasPlan || pending) bottom.current?.scrollIntoView({ block: "nearest" });
  }, [hasPlan, messages.length, question?.id, pending, ready]);

  useEffect(() => {
    setAnswer(typeof savedScopeDetails === "string" ? savedScopeDetails : "");
    setInputError("");
  }, [question?.id, savedScopeDetails]);

  useEffect(() => {
    if (canType && (!hasPlan || question?.type === "text")) {
      composer.current?.focus({ preventScroll: true });
    }
  }, [canType, hasPlan, question?.id, question?.type]);

  async function send(value?: string | boolean) {
    if (busy || restoring || savingPhotos || inFlight.current) return;
    setInputError("");
    let reply: string | boolean = value ?? draft.trim();
    if (!hasPlan && String(reply).length < 10) {
      setInputError("Tell Doneeo a little more about what you need — at least 10 characters.");
      return;
    }
    if (hasPlan) {
      if (!question) return;
      if (question.type === "boolean" && typeof reply !== "boolean") {
        const choice = participation ? normalizeCustomerParticipationAnswer(reply)
          : /^(yes|y)$/i.test(reply) ? true : /^(no|n)$/i.test(reply) ? false : undefined;
        if (choice === undefined) {
          setInputError(participation ? "Choose ‘I can help’ or ‘Doneeo can handle it.’" : "Choose Yes or No for this question.");
          return;
        }
        reply = choice;
      }
      if (typeof reply === "string" && (reply.length < 2 || reply.length > 300)) {
        setInputError("Add an answer between 2 and 300 characters.");
        return;
      }
    }
    inFlight.current = true;
    setPending(typeof reply === "boolean" ? booleanChoices[reply ? 0 : 1] : reply);
    try {
      const accepted = hasPlan && question
        ? await onAnswer(question, reply)
        : await onRequest();
      if (accepted) {
        setAnswer("");
        setClarifyingScope(false);
      }
    } finally {
      setPending("");
      inFlight.current = false;
      composer.current?.focus();
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void send();
  }

  const assistantClass = "max-w-[92%] rounded-2xl-r border border-line-r bg-canvas-r px-5 py-4 text-sm leading-relaxed text-ink-r";
  const userClass = "ml-auto max-w-[86%] rounded-2xl-r bg-brand-500-r px-5 py-4 text-sm leading-relaxed text-white";

  return <section className="mx-auto max-w-[850px] px-5 pb-8 pt-6 md:px-8">
    <div className="mb-6 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 style={{ fontSize: "clamp(24px, 4vw, 32px)", lineHeight: 1.2 }}>{hasPlan ? "Your conversation" : "What can we get done?"}</h1>
        {!hasPlan && <p className="mt-2 text-sm text-muted-r">Describe your need. We’ll work out the next steps.</p>}
      </div>
      {hasPlan && <button type="button" disabled={busy} onClick={onNewRequest}
        className="shrink-0 rounded-full border border-line-r px-3 py-2 text-xs font-semibold text-muted-r disabled:opacity-40">New request</button>}
    </div>

    {taskBlocks.length > 1 && <section className="mb-5 rounded-xl-r border border-line-r p-4 text-sm text-ink-r" aria-label="Requested work">
      <p className="font-semibold">Requested work</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        {taskBlocks.map(block => <li key={block.id}>
          {block.title}
          {block.workstreamIds.length === 0 && <span className="ml-2 text-xs text-muted-r">Needs planning</span>}
        </li>)}
      </ol>
    </section>}

    <div role="log" aria-label="Conversation with Doneeo" aria-live="polite" aria-relevant="additions text" className="space-y-4">
      <div className={assistantClass}>
        <strong className="mb-2 block text-xs text-brand-600-r">Doneeo</strong>
        Hi, I’m Doneeo. What do you need help with?
      </div>
      {restoring && <p role="status" className="px-2 text-sm text-muted-r">Opening your saved conversation…</p>}
      {messages.map(message => <div key={message.id} className={message.role === "user" ? userClass : assistantClass}>
        <strong className="sr-only">{message.role === "user" ? "You" : "Doneeo"}</strong>
        <p className="whitespace-pre-wrap">{message.text}</p>
      </div>)}
      {!hasPlan && busy && !restoring && !pending && request && <div className={userClass}><strong className="sr-only">You</strong><p className="whitespace-pre-wrap">{request}</p></div>}
      {hasPlan && question && <div className={assistantClass}>
        <strong className="mb-2 block text-xs text-brand-600-r">Doneeo</strong>
        {context && <p className="mb-2 text-xs font-semibold text-muted-r">{context}</p>}
        <p className="font-semibold">{question.label}</p>
        {question.help && <p className="mt-2 text-xs text-muted-r">{question.help}</p>}
        {question.type !== "text" && <div className="mt-4 flex flex-wrap gap-2">
          {(question.type === "boolean" ? booleanChoices : question.options || []).map((option, index) =>
            <button key={option} type="button" disabled={busy || savingPhotos} onClick={() => void send(question.type === "boolean" ? index === 0 : option)}
              className={`border border-brand-200-r bg-surface-r px-4 py-2 text-sm font-semibold text-brand-600-r hover:bg-brand-50-r disabled:opacity-40 ${question.id === "route_review" ? "w-full rounded-xl text-left whitespace-normal break-words" : "rounded-full"}`}>{option}</button>)}
        </div>}
      </div>}
      {pending && <div className={userClass}><strong className="sr-only">You</strong><p className="whitespace-pre-wrap">{pending}</p></div>}
      {busy && <p role="status" className="px-2 text-sm text-muted-r">{busyMessage}</p>}
      {hasPlan && !question && !busy && <div className={assistantClass}>
        <strong className="mb-2 block text-xs text-brand-600-r">Doneeo</strong>
        <p>{blocked
          ? analysis.rulesGate?.summary || analysis.safetyNote || "This request needs review before I can offer an execution plan."
          : ready ? "Your plan is ready to review."
          : "Your answers are saved. The job plan is still in draft."}</p>
      </div>}
    </div>

    {(error || inputError) && <p role="alert" className="mt-4 rounded-xl-r border border-[#edb7ae] bg-[#fff5f2] p-4 text-sm text-[#9c382b]">{inputError || error}</p>}

    {!showPicker && Boolean(photos?.length) && <div className="mt-4 rounded-xl-r border border-line-r p-4">
      <p className="mb-2 text-sm font-semibold text-ink-r">Saved photos</p>
      <PhotoGallery photos={photos ?? []} label="Saved request photos" />
    </div>}

    {canType && <form onSubmit={submit} className="mt-6 rounded-2xl-r border border-brand-200-r bg-surface-r p-4 shadow-card-r">
      {showPicker && photoPicker.request && <div className="mb-4 border-b border-line-r pb-3">
        <PhotoPicker {...photoPicker} request={{ ...photoPicker.request, onSkip: () => {
          photoPicker.request?.onSkip();
          composer.current?.focus();
        } }} />
      </div>}
      {canUsePhotoReply && <div className="mb-3 rounded-xl-r border border-brand-200-r bg-brand-50-r p-3 text-sm text-ink-r">
        <p><strong>Suggested from your photo</strong></p>
        <p className="mt-1">{photoReply}</p>
        <button type="button" className="mt-2 rounded-full border border-brand-200-r bg-surface-r px-3 py-2 text-xs font-semibold text-brand-600-r"
          onClick={() => { setAnswer(photoReply || ""); composer.current?.focus(); }}>Use as my reply</button>
      </div>}
      <label htmlFor="doneeo-message" className="sr-only">{hasPlan ? "Your reply" : "Your message to Doneeo"}</label>
      <textarea id="doneeo-message" ref={composer} value={draft} rows={2}
        maxLength={hasPlan ? 300 : 2000}
        onChange={event => hasPlan ? setAnswer(event.target.value) : setRequest(event.target.value)}
        placeholder={participation ? "Tell us whether you can take part…" : hasPlan ? question?.type === "boolean" ? "Reply Yes or No, or choose a button above…" : "Write your answer…" : "Tell me what you need help with…"}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send();
          }
        }}
        className="block w-full resize-none border-0 bg-transparent text-base leading-relaxed text-ink-r outline-none" />
      {showPicker && !photoPicker.request && <div className="mt-3 border-t border-line-r pt-3">
        <PhotoPicker {...photoPicker} />
      </div>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
        {question?.id === "scope_details"
          ? <Button type="button" variant="secondary" disabled={savingPhotos} onClick={() => void send("No more details")}>No more details</Button>
          : <small className="text-xs text-muted-r">Enter to send</small>}
        <Button type="submit" disabled={!draft.trim() || savingPhotos}>Send <Send size={15} aria-hidden="true" /></Button>
      </div>
    </form>}
    {ready && !question && !blocked && !busy && <Button className="mt-6" size="lg" onClick={onReviewPlan}>Review plan</Button>}
    {hasPlan && !busy && <details className="mt-4 rounded-xl-r border border-line-r p-4 text-sm text-muted-r">
      <summary className="cursor-pointer font-semibold text-ink-r">Request summary</summary>
      <p className="mt-3 leading-relaxed">{analysis.summary}</p>
      {taskBlocks.length <= 1 && <ol className="mt-3 list-decimal space-y-2 pl-5">{analysis.tasks.map((task, index) => <li key={`${index}-${task}`}>{task}</li>)}</ol>}
    </details>}
    {hasPlan && !question && !ready && (!blocked || canRecheckScope) && !busy && (
      <div className="mt-6 flex flex-wrap gap-3">
        <Button variant="secondary" onClick={() => void onRecheck()}>
          {canRecheckScope ? "Recheck request" : "Try preparing the plan again"}
        </Button>
        {scopeQuestion && <Button variant="secondary" onClick={() => setClarifyingScope(true)}>
          {analysis.extractedAnswers.scope_details ? "Edit scope clarification" : "Clarify the requested work"}
        </Button>}
      </div>
    )}
    {hasPlan && !busy && <p className="mt-4 flex items-center justify-center gap-1 text-xs text-muted-r"><Check size={13} aria-hidden="true" />Saved to your account</p>}
    <div ref={bottom} />
  </section>;
}
