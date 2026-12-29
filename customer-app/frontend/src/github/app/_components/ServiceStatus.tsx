import { ChevronDown, Info } from "lucide-react";

export function ServiceStatus() {
  return <div role="status" className="mx-auto mt-3 max-w-[850px] px-5 md:px-8">
    <details className="rounded-xl-r bg-canvas-r px-4 py-3 text-xs text-muted-r">
      <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <Info size={14} className="shrink-0" aria-hidden="true" />
        <span className="flex-1">The AI couldn’t check this step. Your answers are saved.</span>
        <ChevronDown size={14} aria-hidden="true" />
      </summary>
      <p className="mt-3 border-t border-line-r pt-3 leading-relaxed">Doneeo used its planning rules for this step. Check the tasks and addresses before confirming your plan.</p>
    </details>
  </div>;
}
