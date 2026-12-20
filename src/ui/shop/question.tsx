// A foreman's question (`atelier-team ask`), answered with one of its options. The click goes back to the foreman as the
// option's label, word for word; the worker refuses an answer to a question that was already answered or replaced.
import { useContext, useState } from "react";
import type { Question } from "../../shared/ticket";
import { t } from "../i18n";
import { call } from "../orca";
import { Reachable } from "./states";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function QuestionAnswer({ question, leadId, onDone }: { question: Question; leadId: string; onDone(): void }) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const reachable = useContext(Reachable);
  const answer = (option: number) => {
    setBusy(true);
    setFailed(null);
    call("answerQuestion", { terminalId: leadId, questionId: question.id, option })
      .then((result) => {
        if (!result.ok) {
          setFailed(result.error ?? t("shop.reason.not-sent"));
          // Answered from another counter or the phone, or replaced: reading again shows what is open now.
          onDone();
          return;
        }
        setSent(question.options[option]!.label);
        onDone();
      }, (error: unknown) => setFailed(errorText(error)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="s-question">
      <p className="s-question-q">{question.text}</p>
      <ol className="s-options">
        {/* Keyed by position: masked labels can read the same. */}
        {question.options.map((option, index) => (
          <li key={index}>
            {/* The recommended option is the answer the card asks for: brass, like every other answer that waits on you. */}
            <button type="button" className={`s-option${index === question.recommended ? " go" : ""}`} disabled={busy || sent !== null || !reachable} onClick={() => answer(index)}>
              <span className="s-option-l">{option.label}{index === question.recommended ? <span className="s-option-rec">{t("ticket.recommended")}</span> : null}</span>
              {option.detail ? <span className="s-option-d">{option.detail}</span> : null}
            </button>
          </li>
        ))}
      </ol>
      {sent !== null ? <p className="s-note">{t("ticket.answered", { label: sent })}</p> : null}
      {failed ? <p className="s-failed" role="alert">{failed}</p> : null}
    </div>
  );
}
